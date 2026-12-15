"""Signal score (0-100) per issue, exposure, and the alert level per org.

Score (design doc): +30 per independent tier-1 source, +15 per tier-2, +5 per
tier-3 (at most 20 in total), +20 once a public PoC or exploit is seen, +30
once exploitation in the wild is reported by a tier-1/2 source or the hinted
CVE is in CISA KEV, -10 per day after 72 h without a new signal. Sources are
independent when their registrable domains differ.

Levels: Watch >= 20 (internal); Advisory >= 50 with a tier-1 source or three
tier-2 sources, plus an exposed asset in the org; Urgent = Advisory plus
exploitation in the wild plus an internet-facing exposed asset, after the
DEEP model agrees.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Literal

from surveillance_mcp import db
from surveillance_mcp.early_warning import trust
from surveillance_mcp.matching import cpe, matcher

Level = Literal["none", "watch", "advisory", "urgent"]
STALE_AFTER = timedelta(hours=72)


@dataclass
class Score:
    value: int
    tiers: dict[str, int] = field(default_factory=dict)  # domain -> best tier
    poc: bool = False
    exploited: bool = False
    last_signal_at: datetime | None = None

    @property
    def tier1(self) -> int:
        return sum(1 for t in self.tiers.values() if t == 1)

    @property
    def tier2(self) -> int:
        return sum(1 for t in self.tiers.values() if t == 2)


async def compute(issue_id: int, now: datetime) -> Score:
    """Score an issue from the signals known at ``now`` (replays pass a past time)."""
    pool = await db.get_pool()
    issue = await pool.fetchrow(
        "SELECT vendor, product, cve_hints FROM intel_issue WHERE id = $1", issue_id
    )
    rows = await pool.fetch(
        """
        SELECT sg.url, coalesce(sg.published_at, sg.fetched_at) AS at, sg.extracted
        FROM intel_issue_signal isg JOIN intel_signal sg ON sg.id = isg.signal_id
        WHERE isg.issue_id = $1 AND coalesce(sg.published_at, sg.fetched_at) <= $2
        """,
        issue_id,
        now,
    )
    score = Score(value=0)
    for r in rows:
        tier = trust.tier_for(r["url"], issue["product"], issue["vendor"])
        domain = trust.domain_of(r["url"])
        score.tiers[domain] = min(tier, score.tiers.get(domain, 3))
        ext = json.loads(r["extracted"]) if isinstance(r["extracted"], str) else r["extracted"]
        ext = ext or {}
        if ext.get("poc_available") or trust.is_exploit_source(r["url"]):
            score.poc = True
        if ext.get("exploited_in_wild") and tier <= 2:
            score.exploited = True
        if score.last_signal_at is None or r["at"] > score.last_signal_at:
            score.last_signal_at = r["at"]
    if issue["cve_hints"] and await pool.fetchval(
        "SELECT 1 FROM intel_kev WHERE cve_id = ANY($1) AND date_added <= $2::date",
        list(issue["cve_hints"]),
        now,
    ):
        score.exploited = True

    t3 = sum(1 for t in score.tiers.values() if t == 3)
    value = 30 * score.tier1 + 15 * score.tier2 + min(20, 5 * t3)
    value += 20 if score.poc else 0
    value += 30 if score.exploited else 0
    # Cap first, then decay: otherwise a well-covered issue scoring far above
    # 100 would sit at 100 for weeks after the news stopped.
    value = min(100, value)
    if score.last_signal_at and now - score.last_signal_at > STALE_AFTER:
        value -= 10 * ((now - score.last_signal_at - STALE_AFTER).days + 1)
    score.value = max(0, value)
    return score


async def score_issue(issue_id: int, now: datetime) -> Score:
    """Recompute and store an issue's signal score; return it."""
    score = await compute(issue_id, now)
    pool = await db.get_pool()
    await pool.execute(
        "UPDATE intel_issue SET signal_score = $2, exploited_in_wild = $3 WHERE id = $1",
        issue_id,
        score.value,
        score.exploited,
    )
    return score


async def refresh_exposure(issue_id: int) -> int:
    """Record which services (any org) run the issue's product; return the count.

    'product' when the issue's product resolves to the same NVD product as the
    service; 'technology' when the service's name is only part of the issue's
    product name (e.g. 'php' in 'php-cgi'). A service whose banner shows an OS
    the issue does not apply to is left out.
    """
    pool = await db.get_pool()
    issue = await pool.fetchrow(
        "SELECT vendor, product, platform FROM intel_issue WHERE id = $1", issue_id
    )
    issue_products = {c.product for c in cpe.resolve(issue["product"], issue["vendor"] or None)}
    issue_tokens = set(issue["product"].replace("-", "_").split("_"))
    basis_by_name: dict[str, str] = {}
    for r in await pool.fetch("SELECT DISTINCT product FROM asset_services WHERE product <> ''"):
        name = r["product"]
        if {c.product for c in cpe.resolve(name)} & issue_products:
            basis_by_name[name] = "product"
        elif name.replace(" ", "_") in issue_tokens:
            basis_by_name[name] = "technology"
    if not basis_by_name:
        return 0
    services = await pool.fetch(
        "SELECT id, org_uuid, asset_id, product, banner, internet_facing FROM asset_services"
        " WHERE product = ANY($1)",
        list(basis_by_name),
    )
    platform = issue["platform"]
    rows = [
        (
            issue_id,
            s["id"],
            s["org_uuid"],
            s["asset_id"],
            basis_by_name[s["product"]],
            s["internet_facing"],
        )
        for s in services
        if not (platform and (os := matcher.infer_os(s["banner"])) and os not in platform)
    ]
    if rows:
        await pool.executemany(
            """
            INSERT INTO intel_issue_exposure (issue_id, service_id, org_uuid, asset_id,
                                              match_basis, internet_facing)
            VALUES ($1, $2, $3, $4, $5, $6)
            ON CONFLICT (issue_id, service_id) DO UPDATE SET
                match_basis = EXCLUDED.match_basis, internet_facing = EXCLUDED.internet_facing
            """,
            rows,
        )
    return len(rows)


async def alert_level(issue_id: int, org_uuid: str, score: Score, deep_ok: bool) -> Level:
    """The level this issue earns for one org, given that org's exposure."""
    if score.value < 20:
        return "none"
    pool = await db.get_pool()
    exposure = await pool.fetchrow(
        """
        SELECT count(*) AS n, bool_or(coalesce(internet_facing, false)) AS facing
        FROM intel_issue_exposure WHERE issue_id = $1 AND org_uuid = $2
        """,
        issue_id,
        org_uuid,
    )
    advisory = score.value >= 50 and (score.tier1 >= 1 or score.tier2 >= 3) and exposure["n"] > 0
    if not advisory:
        return "watch"
    if score.exploited and exposure["facing"] and deep_ok:
        return "urgent"
    return "advisory"
