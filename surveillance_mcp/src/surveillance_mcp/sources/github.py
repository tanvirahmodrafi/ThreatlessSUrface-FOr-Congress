"""GitHub: security advisories, and PoC/exploit repository search.

``sync_advisories`` pages reviewed advisories updated since the bookmark and
stores, for each one with a CVE id, its package ranges (origin ``ghsa``,
``ecosystem`` set), its advisory link and CWEs. PoC search runs only for CVEs
that match an asset (GitHub caps search at 30 requests a minute).
"""

from __future__ import annotations

import re
from typing import Any

import structlog

from surveillance_mcp import db, http
from surveillance_mcp.config import settings
from surveillance_mcp.sources import store
from surveillance_mcp.sources.records import Affected, CveRecord, Cvss, parse_time

log = structlog.get_logger(__name__)

SOURCE = "github_advisories"
ADVISORIES_URL = "https://api.github.com/advisories"
SEARCH_URL = "https://api.github.com/search/repositories"
PER_PAGE = 100

_CONSTRAINT = re.compile(r"^\s*(>=|<=|>|<|=)\s*(\S+)\s*$")


def headers() -> dict[str, str]:
    token = settings.github_token.get_secret_value()
    out = {"Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28"}
    if token:
        out["Authorization"] = f"Bearer {token}"
    return out


def parse_range(expr: str | None) -> tuple[str | None, bool, str | None, bool] | None:
    """'>= 2.13.0, < 2.15.0' -> ('2.13.0', True, '2.15.0', False). None if unparsable."""
    start, start_inc, end, end_inc = None, True, None, False
    for part in (expr or "").split(","):
        if not part.strip():
            continue
        m = _CONSTRAINT.match(part)
        if not m:
            return None
        op, version = m.groups()
        if op in (">=", ">"):
            start, start_inc = version, op == ">="
        elif op in ("<", "<="):
            end, end_inc = version, op == "<="
        else:
            start = end = version
            start_inc = end_inc = True
    return start, start_inc, end, end_inc


def parse(advisory: dict[str, Any]) -> CveRecord | None:
    cve_id = advisory.get("cve_id")
    if not cve_id:
        return None
    affected = []
    for v in advisory.get("vulnerabilities") or []:
        pkg = v.get("package") or {}
        bounds = parse_range(v.get("vulnerable_version_range"))
        if not pkg.get("name") or bounds is None:
            continue
        start, start_inc, end, end_inc = bounds
        affected.append(
            Affected(
                vendor="",
                product=pkg["name"].lower(),
                origin="ghsa",
                version_start=start,
                start_inclusive=start_inc,
                version_end=end,
                end_inclusive=end_inc,
                ecosystem=(pkg.get("ecosystem") or "").lower() or None,
            )
        )
    cvss_info = (advisory.get("cvss_severities") or {}).get("cvss_v3") or advisory.get("cvss") or {}
    score = cvss_info.get("score")
    severity = (advisory.get("severity") or "").lower() or None
    return CveRecord(
        cve_id=cve_id,
        source="ghsa",
        title=advisory.get("summary"),
        description=advisory.get("description"),
        published_at=parse_time(advisory.get("published_at")),
        modified_at=parse_time(advisory.get("updated_at")),
        cvss=Cvss("3.1", float(score), cvss_info.get("vector_string"), severity) if score else None,
        affected=affected,
        replaces_origins=("ghsa",),
        references=[(advisory["html_url"], "advisory")] if advisory.get("html_url") else [],
        cwes=[c["cwe_id"] for c in advisory.get("cwes") or [] if c.get("cwe_id")],
    )


def _next_link(link_header: str | None) -> str | None:
    for part in (link_header or "").split(","):
        url, _, rel = part.partition(";")
        if 'rel="next"' in rel:
            return url.strip().strip("<>")
    return None


async def sync_advisories() -> int:
    """Pull reviewed advisories updated since the bookmark; return records written."""
    try:
        cursor = await store.get_cursor(SOURCE)
        params: dict[str, Any] = {
            "type": "reviewed",
            "per_page": PER_PAGE,
            "sort": "updated",
            "direction": "asc",
        }
        if cursor:
            params["updated"] = f">={cursor}"
        url: str | None = ADVISORIES_URL
        written, newest = 0, cursor
        while url:
            response = await http.request(
                "GET", url, params=params if url == ADVISORIES_URL else None, headers=headers()
            )
            advisories = response.json()
            records = [r for r in (parse(a) for a in advisories) if r]
            written += await store.upsert_cves(records)
            if advisories:
                newest = advisories[-1].get("updated_at") or newest
                await store.save_progress(SOURCE, newest)
            url = _next_link(response.headers.get("link"))
        await store.mark_success(SOURCE, newest)
        return written
    except Exception as exc:
        await store.mark_error(SOURCE, exc)
        raise


async def search_poc(cve_id: str) -> list[str]:
    """Public repositories that look like a PoC for ``cve_id``; stored as references.

    Only links are kept: these repositories are untrusted and never fetched.
    """
    cve_id = cve_id.upper()
    response = await http.request(
        "GET",
        SEARCH_URL,
        params={"q": f'"{cve_id}" in:name,description', "sort": "stars", "per_page": 10},
        headers=headers(),
    )
    urls = [
        item["html_url"]
        for item in response.json().get("items", [])
        if cve_id.lower() in (item.get("name", "") + " " + (item.get("description") or "")).lower()
    ]
    if urls:
        pool = await db.get_pool()
        exists = await pool.fetchval("SELECT 1 FROM intel_cve WHERE cve_id = $1", cve_id)
        if exists:
            await pool.executemany(
                """
                INSERT INTO intel_reference (cve_id, url, kind, source)
                VALUES ($1, $2, 'poc', 'github')
                ON CONFLICT (cve_id, url) DO NOTHING
                """,
                [(cve_id, u) for u in urls],
            )
    return urls
