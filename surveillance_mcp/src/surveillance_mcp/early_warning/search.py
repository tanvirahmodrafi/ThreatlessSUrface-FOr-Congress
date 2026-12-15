"""Web search for signals: Exa (primary) and Tavily (follow-up and fallback).

Only product names go into queries, never customer hosts or IPs. Searching
costs money per call, so each cycle gets a share of SEARCH_DAILY_CAP and
searches the products searched longest ago first; across a day every watched
product comes round.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta

import structlog

from surveillance_mcp import db, http, usage
from surveillance_mcp.config import settings
from surveillance_mcp.matching import cpe
from surveillance_mcp.sources import store
from surveillance_mcp.sources.records import parse_time

log = structlog.get_logger(__name__)

EXA_URL = "https://api.exa.ai/search"
TAVILY_URL = "https://api.tavily.com/search"
QUERIES = ("{name} vulnerability", "{name} exploit", "{name} zero-day")
TEXT_CHARS = 4000


@dataclass
class Hit:
    url: str
    title: str | None
    published_at: datetime | None
    text: str
    engine: str


async def watched_products() -> list[str]:
    """Distinct product names across every org's services that resolve to a
    real product (scanner spelling, e.g. 'php', 'wordpress')."""
    pool = await db.get_pool()
    rows = await pool.fetch("SELECT DISTINCT product FROM asset_services WHERE product <> ''")
    return sorted(r["product"] for r in rows if cpe.resolve(r["product"]))


async def products_due(cycle_queries: int) -> list[str]:
    """The products to search this cycle: least recently searched first."""
    names = await watched_products()
    if not names:
        return []
    pool = await db.get_pool()
    last = {
        r["source"].removeprefix("ew:"): r["last_success_at"]
        for r in await pool.fetch(
            "SELECT source, last_success_at FROM intel_sync_state WHERE source = ANY($1)",
            [f"ew:{n}" for n in names],
        )
    }
    names.sort(key=lambda n: (last.get(n) is not None, last.get(n) or datetime.min))
    return names[: max(1, cycle_queries // len(QUERIES))]


def cycle_budget() -> int:
    cycles_per_day = max(1, (24 * 60) // settings.early_warning_interval_min)
    return max(len(QUERIES), settings.search_daily_cap // cycles_per_day)


async def _exa(query: str, since: datetime, until: datetime | None) -> list[Hit]:
    body = {
        "query": query,
        "numResults": 10,
        "type": "auto",
        "startPublishedDate": since.strftime("%Y-%m-%dT%H:%M:%S.000Z"),
        "contents": {"text": {"maxCharacters": TEXT_CHARS}},
    }
    if until:
        body["endPublishedDate"] = until.strftime("%Y-%m-%dT%H:%M:%S.000Z")
    response = await http.request(
        "POST", EXA_URL, json=body, headers={"x-api-key": settings.exa_api_key.get_secret_value()}
    )
    return parse_exa(response.json())


def parse_exa(data: dict) -> list[Hit]:
    return [
        Hit(
            url=r["url"],
            title=r.get("title"),
            published_at=parse_time(r.get("publishedDate")),
            text=(r.get("text") or "")[:TEXT_CHARS],
            engine="exa",
        )
        for r in data.get("results", [])
        if r.get("url")
    ]


async def _tavily(query: str, days: int = 2) -> list[Hit]:
    response = await http.request(
        "POST",
        TAVILY_URL,
        json={"query": query, "topic": "news", "days": days, "max_results": 8},
        headers={"Authorization": f"Bearer {settings.tavily_api_key.get_secret_value()}"},
    )
    return parse_tavily(response.json())


def parse_tavily(data: dict) -> list[Hit]:
    out = []
    for r in data.get("results", []):
        if not r.get("url"):
            continue
        published = None
        try:
            published = parse_time(r.get("published_date"))
        except ValueError:
            pass
        out.append(
            Hit(
                url=r["url"],
                title=r.get("title"),
                published_at=published,
                text=(r.get("content") or "")[:TEXT_CHARS],
                engine="tavily",
            )
        )
    return out


async def search(query: str, since: datetime) -> list[Hit]:
    """One query: Exa, falling back to Tavily when Exa fails. Counts toward the cap."""
    await usage.check("search", settings.search_daily_cap)
    try:
        if not settings.exa_api_key.get_secret_value():
            raise RuntimeError("EXA_API_KEY is not set")
        hits = await _exa(query, since, None)
        await usage.add("search", 1)
        return hits
    except usage.CapReached:
        raise
    except Exception as exc:  # noqa: BLE001 - fall back on any Exa failure
        log.warning("exa_failed_using_tavily", error=str(exc))
    if not settings.tavily_api_key.get_secret_value():
        return []
    hits = await _tavily(query)
    await usage.add("search", 1)
    return hits


async def search_product(name: str, hours: int = 48, now: datetime | None = None) -> list[Hit]:
    """Recent results for one product across the standard queries."""
    now = now or store.utcnow()
    seen: dict[str, Hit] = {}
    for template in QUERIES:
        for hit in await search(template.format(name=name), now - timedelta(hours=hours)):
            seen.setdefault(hit.url, hit)
    await store.mark_success(f"ew:{name}", now.isoformat())
    return list(seen.values())


async def follow_up(query: str) -> list[Hit]:
    """Tavily news search for an issue that looks promising (score >= Watch)."""
    if not settings.tavily_api_key.get_secret_value():
        return []
    await usage.check("search", settings.search_daily_cap)
    hits = await _tavily(query)
    await usage.add("search", 1)
    return hits
