"""Orchestration across modules: services in, product CVEs loaded, matches out.

This is the one place that combines network (sources) and matching, so the
matcher itself stays pure database logic.
"""

from __future__ import annotations

from collections.abc import Iterable

import structlog

from surveillance_mcp import db
from surveillance_mcp.matching import cpe, matcher
from surveillance_mcp.models import CveMatch, ServiceRecord
from surveillance_mcp.sources import ondemand, store
from surveillance_mcp.tango import client, findings

log = structlog.get_logger(__name__)


async def _candidates_for(service_ids: Iterable[int] | None) -> list[cpe.Candidate]:
    pool = await db.get_pool()
    rows = await pool.fetch(
        """
        SELECT DISTINCT vendor, product, cpe FROM asset_services
        WHERE ($1::bigint[] IS NULL OR id = ANY($1))
        """,
        list(service_ids) if service_ids is not None else None,
    )
    out: dict[tuple, cpe.Candidate] = {}
    for r in rows:
        for c in cpe.resolve(r["product"], r["vendor"] or None, r["cpe"]):
            out[(c.vendor, c.product, c.ecosystem)] = c
    return list(out.values())


async def publish(service_ids: list[int] | None) -> None:
    """After matching: mirror matches into Tango's Findings, open alerts for
    serious ones, and deliver pending alerts to the notification bar."""
    from surveillance_mcp.early_warning import alerts

    await findings.sync_findings(service_ids)
    await findings.raise_match_alerts(service_ids)
    await alerts.deliver_pending()


async def match_services(service_ids: list[int] | None) -> int:
    """Load any missing product CVEs, (re)match the services, publish results."""
    await ondemand.ensure_products(await _candidates_for(service_ids))
    count = await matcher.match_and_store(service_ids)
    await publish(service_ids)
    return count


async def refresh_from_tango() -> int:
    """Pull Tango's assets into asset_services and match them. Scheduled job."""
    ids = await client.sync_services()
    return await match_services(ids) if ids else 0


async def rematch_all() -> int:
    """Nightly: re-match every service against current CVE data."""
    return await match_services(None)


async def rematch_changed() -> int:
    """Re-match only services running a product whose CVEs changed. Scheduled
    after the feed syncs, so a new CVE reaches matches within the hour."""
    changed = store.drain_changed_products()
    if not changed:
        return 0
    pool = await db.get_pool()
    names = await pool.fetch("SELECT DISTINCT vendor, product FROM asset_services")
    wanted = [
        r["product"]
        for r in names
        if any(c.product in changed for c in cpe.resolve(r["product"], r["vendor"] or None))
    ]
    if not wanted:
        return 0
    count = await matcher.match_and_store(products=wanted)
    await publish(None)
    return count


async def match_one(service: ServiceRecord) -> list[CveMatch]:
    """The ``match_service`` tool: an ad-hoc product/version, nothing stored."""
    await ondemand.ensure_products(cpe.resolve(service.product, service.vendor, service.cpe))
    return await matcher.match_service(service)
