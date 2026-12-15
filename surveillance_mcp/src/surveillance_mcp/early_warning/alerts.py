"""Per-org alerts from issue levels, the DEEP review gate, and delivery to Tango.

An org gets one alert per issue per level (Advisory, then Urgent), never one
per signal or per cycle (unique index on org, issue, level). Watch is
internal and never alerts. Before any org's alert goes Urgent the DEEP model
reviews the issue once per new batch of signals; a "not credible" verdict
holds the issue at Advisory. Alerts whose delivery failed are retried on the
next cycle.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Awaitable, Callable
from datetime import datetime

import structlog
from pydantic import BaseModel, Field

from surveillance_mcp import db
from surveillance_mcp.early_warning import score as scoring
from surveillance_mcp.early_warning import trust
from surveillance_mcp.llm import openrouter

log = structlog.get_logger(__name__)

_LEVEL_RANK = {"none": 0, "watch": 1, "advisory": 2, "urgent": 3}
_NOTIFY_LEVEL = {"advisory": "warning", "urgent": "critical"}


class DeepReview(BaseModel):
    credible: bool = Field(description="the reports describe a real, serious vulnerability")
    exploitation_confirmed: bool = Field(
        description="at least one credible source reports exploitation in the wild"
    )
    rationale: str = Field(description="two sentences at most")


Reviewer = Callable[[int], Awaitable[DeepReview]]


async def deep_review(issue_id: int) -> DeepReview:
    """DEEP model verdict from the model-written headlines and source domains
    only; raw page text never reaches this model."""
    pool = await db.get_pool()
    issue = await pool.fetchrow("SELECT product, title FROM intel_issue WHERE id = $1", issue_id)
    rows = await pool.fetch(
        """
        SELECT sg.url, sg.extracted FROM intel_issue_signal isg
        JOIN intel_signal sg ON sg.id = isg.signal_id WHERE isg.issue_id = $1
        """,
        issue_id,
    )
    lines = []
    for r in rows:
        ext = json.loads(r["extracted"]) if isinstance(r["extracted"], str) else r["extracted"]
        tier = trust.tier_for(r["url"], issue["product"])
        lines.append(
            f"- [{trust.domain_of(r['url'])}, tier {tier}] {ext.get('headline', '')}"
            f" (exploited={ext.get('exploited_in_wild')}, poc={ext.get('poc_available')})"
        )
    messages = [
        {
            "role": "system",
            "content": "You review an emerging-vulnerability report before it is sent to "
            "customers as URGENT. Judge only from the listed summaries and their source "
            "tiers (1 official, 2 researchers, 3 news/chatter). Be skeptical of claims "
            "made only by tier-3 sources.",
        },
        {
            "role": "user",
            "content": f"Product: {issue['product']}\nIssue: {issue['title']}\n"
            + "\n".join(lines[:40]),
        },
    ]
    return await openrouter.call("deep", messages, DeepReview, purpose="ew_deep_review")


async def _deep_ok(issue_id: int, signal_count: int, reviewer: Reviewer) -> bool:
    pool = await db.get_pool()
    cached = await pool.fetchval("SELECT deep_review FROM intel_issue WHERE id = $1", issue_id)
    cached = json.loads(cached) if isinstance(cached, str) else cached
    if cached and cached.get("signals") == signal_count:
        return bool(cached["credible"] and cached["exploitation_confirmed"])
    verdict = await reviewer(issue_id)
    await pool.execute(
        "UPDATE intel_issue SET deep_review = $2::jsonb WHERE id = $1",
        issue_id,
        json.dumps({**verdict.model_dump(), "signals": signal_count}),
    )
    return verdict.credible and verdict.exploitation_confirmed


async def evaluate(
    issue_id: int, now: datetime, reviewer: Reviewer = deep_review
) -> dict[str, str]:
    """Score the issue, refresh exposure, set its status, and open alerts.
    Returns {org_uuid: level} for the orgs it touches."""
    score = await scoring.score_issue(issue_id, now)
    await scoring.refresh_exposure(issue_id)
    pool = await db.get_pool()
    orgs = [
        r["org_uuid"]
        for r in await pool.fetch(
            "SELECT DISTINCT org_uuid FROM intel_issue_exposure WHERE issue_id = $1", issue_id
        )
    ]
    signal_count = await pool.fetchval(
        "SELECT count(*) FROM intel_issue_signal WHERE issue_id = $1", issue_id
    )
    levels: dict[str, str] = {}
    deep: bool | None = None
    for org in orgs:
        level = await scoring.alert_level(issue_id, org, score, deep_ok=True)
        if level == "urgent":
            if deep is None:
                try:
                    deep = await _deep_ok(issue_id, signal_count, reviewer)
                except Exception as exc:  # noqa: BLE001 - no review, no Urgent
                    log.warning("deep_review_failed", issue_id=issue_id, error=str(exc))
                    deep = False
            if not deep:
                level = "advisory"
        levels[org] = level
        if level in ("advisory", "urgent"):
            await pool.execute(
                """
                INSERT INTO intel_alert (org_uuid, issue_id, level, created_at)
                VALUES ($1, $2, $3, $4)
                ON CONFLICT (org_uuid, issue_id, level) WHERE issue_id IS NOT NULL DO NOTHING
                """,
                org,
                issue_id,
                level,
                now,
            )
    top = max(levels.values(), key=_LEVEL_RANK.get, default="none")
    status = top if top in ("advisory", "urgent") else "watch"
    await pool.execute(
        "UPDATE intel_issue SET status = $2 WHERE id = $1 AND status = ANY($3)",
        issue_id,
        status,
        ["watch", "advisory", "urgent"],
    )
    return levels


async def deliver_pending() -> int:
    """Send undelivered alerts to Tango's notification bar.

    Emerging-issue alerts go one by one. CVE-match alerts are grouped: one
    notification per org and host per run ("4 known-exploited and 19 critical
    CVE matches"), so a newly scanned old server does not flood the bell. A
    failed post leaves the alerts pending for the next run.
    """
    from surveillance_mcp.tango import notify

    pool = await db.get_pool()
    issues = await pool.fetch(
        """
        SELECT a.id, a.org_uuid, a.level, a.issue_id, i.product, i.title, i.signal_score,
               i.cve_hints, i.platform
        FROM intel_alert a JOIN intel_issue i ON i.id = a.issue_id
        WHERE a.sent_at IS NULL AND a.status = 'open'
        ORDER BY a.id
        """
    )
    matches = await pool.fetch(
        """
        SELECT a.id, a.org_uuid, a.level, m.cve_id, s.host, (k.cve_id IS NOT NULL) AS kev
        FROM intel_alert a
        JOIN intel_match m ON m.id = a.match_id
        JOIN asset_services s ON s.id = m.service_id
        LEFT JOIN intel_kev k ON k.cve_id = m.cve_id
        WHERE a.sent_at IS NULL AND a.status = 'open'
        ORDER BY a.id
        """
    )

    async def send(alert_ids: list[int], **kwargs) -> bool:
        try:
            notification_id = await notify.post_notification(**kwargs)
        except Exception as exc:  # noqa: BLE001 - retried next run
            log.warning("alert_delivery_failed", alert_ids=alert_ids, error=str(exc))
            return False
        await pool.execute(
            "UPDATE intel_alert SET sent_at = now(), notification_id = $2 WHERE id = ANY($1)",
            alert_ids,
            notification_id,
        )
        return True

    sent = 0
    for a in issues:
        cves = ", ".join(a["cve_hints"]) or "no CVE yet"
        ok = await send(
            [a["id"]],
            org_uuid=a["org_uuid"],
            kind="emerging_issue",
            level=_NOTIFY_LEVEL[a["level"]],
            title=f"{a['level'].title()}: {a['product']} — {a['title']}"[:200],
            body=(
                f"Emerging {a['level']} issue in {a['product']}"
                f"{' on ' + a['platform'] if a['platform'] else ''}: {a['title']}. "
                f"Signal score {a['signal_score']}/100 ({cves}). Your assets run this product."
            ),
            source_type="intel_issue",
            source_id=str(a["issue_id"]),
            dedupe_key=f"intel_alert:{a['id']}",
        )
        sent += ok

    groups: dict[tuple[str, str], list] = {}
    for a in matches:
        groups.setdefault((a["org_uuid"], a["host"]), []).append(a)
    for (org, host), rows in groups.items():
        ids = [r["id"] for r in rows]
        kev = sorted({r["cve_id"] for r in rows if r["kev"]})
        other = sorted({r["cve_id"] for r in rows if not r["kev"]})
        level = "urgent" if any(r["level"] == "urgent" for r in rows) else "advisory"
        parts = []
        if kev:
            parts.append(f"{len(kev)} known-exploited")
        if other:
            parts.append(f"{len(other)} critical")
        examples = ", ".join((kev + other)[:5])
        ok = await send(
            ids,
            org_uuid=org,
            kind="cve_match",
            level=_NOTIFY_LEVEL[level],
            title=f"{host}: {' and '.join(parts)} CVE match{'es' if len(rows) > 1 else ''}"[:200],
            body=(
                f"New serious CVE matches on {host}: {examples}"
                f"{' and more' if len(rows) > 5 else ''}. "
                "Known-exploited ones (CISA KEV) first. See Findings for every match."
            ),
            source_type="intel_match",
            source_id=host,
            dedupe_key="intel_alerts:"
            + hashlib.sha256(",".join(map(str, sorted(ids))).encode()).hexdigest()[:32],
        )
        sent += ok
    return sent
