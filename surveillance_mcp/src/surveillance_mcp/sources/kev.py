"""CISA Known Exploited Vulnerabilities catalog, full replace per sync."""

from __future__ import annotations

from datetime import date
from typing import Any

from surveillance_mcp import db, http
from surveillance_mcp.sources import store

SOURCE = "kev"
FEED_URL = "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json"


def _date(value: str | None) -> date | None:
    return date.fromisoformat(value) if value else None


def parse(feed: dict[str, Any]) -> list[tuple]:
    rows = {}
    for v in feed.get("vulnerabilities", []):
        ransomware = (v.get("knownRansomwareCampaignUse") or "").strip().lower()
        rows[v["cveID"]] = (
            v["cveID"],
            v.get("vendorProject"),
            v.get("product"),
            _date(v.get("dateAdded")),
            _date(v.get("dueDate")),
            {"known": True, "unknown": False}.get(ransomware),
            v.get("requiredAction"),
        )
    return list(rows.values())


async def sync() -> int:
    """Replace intel_kev with the current catalog; return the row count."""
    try:
        feed = (await http.request("GET", FEED_URL)).json()
        rows = parse(feed)
        if not rows:
            raise ValueError("KEV feed returned no vulnerabilities; keeping the old copy")
        pool = await db.get_pool()
        async with pool.acquire() as conn, conn.transaction():
            await conn.execute("DELETE FROM intel_kev")
            await conn.copy_records_to_table(
                "intel_kev",
                schema_name=db.SCHEMA,
                records=rows,
                columns=[
                    "cve_id",
                    "vendor",
                    "product",
                    "date_added",
                    "due_date",
                    "ransomware_use",
                    "required_action",
                ],
            )
        await store.mark_success(SOURCE, feed.get("catalogVersion"))
        return len(rows)
    except Exception as exc:
        await store.mark_error(SOURCE, exc)
        raise
