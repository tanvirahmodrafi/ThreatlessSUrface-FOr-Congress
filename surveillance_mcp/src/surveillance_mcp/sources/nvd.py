"""NVD API 2.0: CVSS and CPE match configurations.

services.nvd.nist.gov/rest/json/cves/2.0, header ``apiKey``. With no bookmark
the first run backfills every CVE 2,000 at a time via ``startIndex``, saving
progress after each page so a restart resumes. Afterwards each run pulls
``lastModStartDate``/``lastModEndDate`` windows of at most 120 days.

The backfill is large (all ~330k CVEs and their CPE ranges), so it only runs
when NVD_BACKFILL is true; otherwise the first run starts from "now".
"""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

import structlog

from surveillance_mcp import http
from surveillance_mcp.config import settings
from surveillance_mcp.sources import store
from surveillance_mcp.sources.records import (
    Affected,
    CveRecord,
    Cvss,
    parse_time,
    reference_kind,
)

log = structlog.get_logger(__name__)

SOURCE = "nvd"
BASE_URL = "https://services.nvd.nist.gov/rest/json/cves/2.0"
PAGE_SIZE = 2000
MAX_WINDOW = timedelta(days=120)
# Re-read a little overlap so a change published during the last run is not missed.
OVERLAP = timedelta(minutes=15)
BACKFILL_PREFIX = "backfill:"

# Preferred CVSS: 3.1 and 3.0 are what triage and EPSS users read; 4.0 then 2.0.
_METRIC_ORDER = ("cvssMetricV31", "cvssMetricV30", "cvssMetricV40", "cvssMetricV2")


# --- Parsing (pure) ---------------------------------------------------------


def _pick_cvss(metrics: dict[str, Any]) -> Cvss | None:
    for key in _METRIC_ORDER:
        entries = metrics.get(key) or []
        if not entries:
            continue
        entries = sorted(entries, key=lambda m: m.get("type") != "Primary")
        m = entries[0]
        data = m.get("cvssData", {})
        if data.get("baseScore") is None:
            continue
        severity = data.get("baseSeverity") or m.get("baseSeverity")
        return Cvss(
            version=str(data.get("version", key[-2:])),
            score=float(data["baseScore"]),
            vector=data.get("vectorString"),
            severity=severity.lower() if severity else None,
        )
    return None


def split_cpe(criteria: str) -> tuple[str, str, str, str] | None:
    """cpe:2.3:part:vendor:product:version:... -> (part, vendor, product, version)."""
    parts = criteria.split(":")
    if len(parts) < 6 or parts[0] != "cpe" or parts[1] != "2.3":
        return None
    return parts[2], parts[3], parts[4], parts[5]


def _update(criteria: str) -> str | None:
    parts = criteria.split(":")
    update = parts[6] if len(parts) > 6 else "*"
    return None if update in ("*", "-", "") else update


def _platforms(nodes: list[dict]) -> str | None:
    names = set()
    for node in nodes:
        for m in node.get("cpeMatch", []):
            if not m.get("vulnerable"):
                cpe = split_cpe(m.get("criteria", ""))
                if cpe:
                    names.add(f"{cpe[1]}:{cpe[2]}")
    return "|".join(sorted(names)) or None


def _affected(configurations: list[dict]) -> list[Affected]:
    out: list[Affected] = []
    for config in configurations:
        nodes = config.get("nodes", [])
        # In an AND configuration, non-vulnerable CPEs are the platform the
        # vulnerable ones must run on.
        platform = _platforms(nodes) if config.get("operator") == "AND" else None
        for node in nodes:
            if node.get("negate"):
                continue
            for m in node.get("cpeMatch", []):
                if not m.get("vulnerable"):
                    continue
                cpe = split_cpe(m.get("criteria", ""))
                if cpe is None:
                    continue
                part, vendor, product, version = cpe
                ranged = any(
                    k in m
                    for k in (
                        "versionStartIncluding",
                        "versionStartExcluding",
                        "versionEndIncluding",
                        "versionEndExcluding",
                    )
                )
                a = Affected(
                    vendor=vendor,
                    product=product,
                    origin="nvd",
                    cpe_prefix=f"cpe:2.3:{part}:{vendor}:{product}",
                    platform=platform,
                )
                if ranged:
                    if "versionStartIncluding" in m:
                        a.version_start = m["versionStartIncluding"]
                    elif "versionStartExcluding" in m:
                        a.version_start, a.start_inclusive = m["versionStartExcluding"], False
                    if "versionEndExcluding" in m:
                        a.version_end = m["versionEndExcluding"]
                    elif "versionEndIncluding" in m:
                        a.version_end, a.end_inclusive = m["versionEndIncluding"], True
                elif version not in ("*", "-", ""):
                    # cpe:...:openssh:9.3:p1 means 9.3p1: fold the update field in.
                    update = _update(m.get("criteria", ""))
                    exact = f"{version}{update}" if update else version
                    a.version_start = a.version_end = exact
                    a.start_inclusive = a.end_inclusive = True
                # version '*' with no range: every version (both bounds open).
                out.append(a)
    return out


def parse(vulnerability: dict[str, Any]) -> CveRecord:
    """One element of the API's ``vulnerabilities`` array -> CveRecord."""
    cve = vulnerability["cve"]
    description = next(
        (d["value"] for d in cve.get("descriptions", []) if d.get("lang") == "en"), None
    )
    status = (cve.get("vulnStatus") or "").lower()
    cwes = sorted(
        {
            d["value"]
            for w in cve.get("weaknesses", [])
            for d in w.get("description", [])
            if d.get("value", "").startswith("CWE-")
        }
    )
    return CveRecord(
        cve_id=cve["id"],
        source="nvd",
        state="rejected" if status == "rejected" else "published",
        description=description,
        published_at=parse_time(cve.get("published")),
        modified_at=parse_time(cve.get("lastModified")),
        cvss=_pick_cvss(cve.get("metrics", {})),
        cna=None,
        affected=_affected(cve.get("configurations", [])),
        replaces_origins=("nvd",),
        references=[(r["url"], reference_kind(r.get("tags"))) for r in cve.get("references", [])],
        cwes=cwes,
    )


# --- Fetching ----------------------------------------------------------------


def _headers() -> dict[str, str]:
    key = settings.nvd_api_key.get_secret_value()
    return {"apiKey": key} if key else {}


def _nvd_time(value: datetime) -> str:
    return value.strftime("%Y-%m-%dT%H:%M:%S.000Z")


async def _page(params: dict[str, Any]) -> dict[str, Any]:
    response = await http.request("GET", BASE_URL, params=params, headers=_headers())
    return response.json()


async def _pull(params: dict[str, Any], start_index: int = 0, on_page=None) -> int:
    """Every page for ``params`` from ``start_index``; return records written."""
    written = 0
    while True:
        page = await _page({**params, "startIndex": start_index, "resultsPerPage": PAGE_SIZE})
        records = [parse(v) for v in page.get("vulnerabilities", [])]
        written += await store.upsert_cves(records)
        start_index += len(records)
        if on_page:
            await on_page(start_index)
        if not records or start_index >= page.get("totalResults", 0):
            return written


async def fetch_one(cve_id: str) -> int:
    """Load or refresh a single CVE."""
    return await _pull({"cveId": cve_id.upper()})


async def fetch_product(vendor: str, product: str) -> int:
    """Load every CVE whose configurations name this vendor/product (any part)."""
    return await _pull({"virtualMatchString": f"cpe:2.3:*:{vendor}:{product}"})


async def sync() -> int:
    """Backfill or pull changes since the bookmark; return records written."""
    cursor = await store.get_cursor(SOURCE)
    try:
        if cursor is None and settings.nvd_backfill:
            cursor = f"{BACKFILL_PREFIX}0:{_nvd_time(store.utcnow())}"
        if cursor is None:
            # No backfill wanted: start tracking changes from now.
            await store.mark_success(SOURCE, _nvd_time(store.utcnow()))
            log.info("nvd_tracking_started_without_backfill")
            return 0
        if cursor.startswith(BACKFILL_PREFIX):
            return await _backfill(cursor)
        return await _incremental(parse_time(cursor))
    except Exception as exc:
        await store.mark_error(SOURCE, exc)
        raise


async def _backfill(cursor: str) -> int:
    index, started = cursor[len(BACKFILL_PREFIX) :].split(":", 1)

    async def progress(next_index: int) -> None:
        await store.save_progress(SOURCE, f"{BACKFILL_PREFIX}{next_index}:{started}")
        log.info("nvd_backfill_progress", next_index=next_index)

    written = await _pull({}, start_index=int(index), on_page=progress)
    # Changes made while the backfill ran are picked up by the next run.
    await store.mark_success(SOURCE, started)
    return written


async def _incremental(since: datetime) -> int:
    now = store.utcnow()
    start = since - OVERLAP
    written = 0
    while start < now:
        end = min(start + MAX_WINDOW, now)
        written += await _pull(
            {"lastModStartDate": _nvd_time(start), "lastModEndDate": _nvd_time(end)}
        )
        await store.save_progress(SOURCE, _nvd_time(end))
        start = end
    await store.mark_success(SOURCE, _nvd_time(now))
    return written
