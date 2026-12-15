"""Early warning: credible problems in watched products before a CVE exists.

One cycle (``run_cycle``, every EARLY_WARNING_INTERVAL_MIN):
search the products due -> extract new pages (FAST model) -> store signals and
cluster them into issues -> Tavily follow-up for issues that just reached
Watch -> score, exposure and alerts for every open issue -> lifecycle sweep ->
deliver pending alerts to Tango.
"""

from __future__ import annotations

from datetime import datetime

import structlog

from surveillance_mcp import db
from surveillance_mcp.config import settings
from surveillance_mcp.early_warning import alerts, cluster, extract, lifecycle, search
from surveillance_mcp.early_warning.extract import ExtractedSignal
from surveillance_mcp.sources import store

log = structlog.get_logger(__name__)


def _mentions(watched: str, hit: search.Hit) -> bool:
    blob = f"{hit.title or ''} {hit.text}".lower()
    return watched.lower() in blob


async def ingest_hit(
    watched: str,
    hit: search.Hit,
    now: datetime,
    extracted: ExtractedSignal | None = None,
) -> int | None:
    """Store one search hit as a signal and cluster it; return its issue id.

    ``extracted`` lets a replay supply saved extractions instead of the LLM.
    """
    if await cluster.known(hit.url):
        return None
    if extracted is None:
        if not _mentions(watched, hit):
            # No LLM call for pages that never name the product; remembered
            # so they are not fetched again.
            await cluster.store_signal(watched, hit.url, hit.published_at, hit.text, None, now)
            return None
        extracted = await extract.extract(watched, hit.url, hit.title, hit.text)
        model = settings.intel_model_fast
    else:
        model = "replay"
    signal_id = await cluster.store_signal(
        watched, hit.url, hit.published_at, hit.text, extracted, now, model
    )
    if signal_id is None or not extracted.relevant:
        return None
    return await cluster.assign(signal_id, extracted, watched, hit.published_at or now)


async def evaluate_open(now: datetime, reviewer: alerts.Reviewer = alerts.deep_review) -> int:
    pool = await db.get_pool()
    ids = [
        r["id"]
        for r in await pool.fetch(
            "SELECT id FROM intel_issue WHERE status = ANY($1)", ["watch", "advisory", "urgent"]
        )
    ]
    for issue_id in ids:
        await alerts.evaluate(issue_id, now, reviewer)
    return len(ids)


async def run_cycle(now: datetime | None = None) -> int:
    """One early-warning pass; returns the number of new relevant signals."""
    now = now or store.utcnow()
    new_issues: set[int] = set()
    signals = 0
    for watched in await search.products_due(search.cycle_budget()):
        try:
            hits = await search.search_product(watched, now=now)
        except Exception as exc:  # noqa: BLE001 - the cap or one product failing ends that product
            log.warning("ew_search_failed", product=watched, error=str(exc))
            continue
        for hit in hits:
            try:
                issue_id = await ingest_hit(watched, hit, now)
            except Exception as exc:  # noqa: BLE001 - one page failing must not stop the cycle
                log.warning("ew_ingest_failed", url=hit.url, error=str(exc))
                continue
            if issue_id is not None:
                signals += 1
                new_issues.add(issue_id)

    # Tavily follow-up, once, for issues that just became worth watching.
    pool = await db.get_pool()
    for issue_id in new_issues:
        row = await pool.fetchrow(
            "SELECT product, bug_class, cve_hints, signal_score FROM intel_issue WHERE id = $1",
            issue_id,
        )
        score = await alerts.scoring.compute(issue_id, now)
        if score.value >= 20 and row["signal_score"] < 20:
            query = " ".join(
                filter(None, [row["product"], row["bug_class"], *row["cve_hints"][:1]])
            )
            try:
                for hit in await search.follow_up(f"{query} vulnerability"):
                    await ingest_hit(row["product"], hit, now)
            except Exception as exc:  # noqa: BLE001
                log.warning("ew_follow_up_failed", issue_id=issue_id, error=str(exc))

    await evaluate_open(now)
    await lifecycle.sweep(now)
    await alerts.deliver_pending()
    log.info("ew_cycle_done", new_signals=signals, issues_touched=len(new_issues))
    return signals
