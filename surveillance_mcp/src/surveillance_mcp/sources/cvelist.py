"""CVE List (CVEProject/cvelistV5): CVE records and CNA affected data.

Hourly GitHub releases carry a delta zip of the records changed since the last
one; ``sync_delta`` applies every release newer than the bookmark (the first
run starts at the latest release). ``sync_baseline`` loads the full daily
archive and is run by hand. ``fetch_record`` reads one record from the CVE
Services API.

From each record: the CNA container gives title, description, CVSS and
``affected`` ranges (origin ``cna``); CISA's ADP container (Vulnrichment) adds
CPE-based ranges for CVEs NVD has not analyzed yet (origin ``vulnrichment``).
"""

from __future__ import annotations

import io
import json
import tempfile
import zipfile
from collections.abc import Iterator
from typing import Any

import structlog

from surveillance_mcp import http
from surveillance_mcp.config import settings
from surveillance_mcp.sources import store
from surveillance_mcp.sources.nvd import split_cpe
from surveillance_mcp.sources.records import (
    Affected,
    CveRecord,
    Cvss,
    norm_name,
    parse_time,
    reference_kind,
    version_scheme,
)

log = structlog.get_logger(__name__)

SOURCE = "cvelist"
RELEASES_URL = "https://api.github.com/repos/CVEProject/cvelistV5/releases"
RECORD_URL = "https://cveawg.mitre.org/api/cve/{cve_id}"
BATCH = 500
VULNRICHMENT = "CISA-ADP"


# --- Parsing (pure) ---------------------------------------------------------


def _cvss(metrics: list[dict] | None) -> Cvss | None:
    for key in ("cvssV3_1", "cvssV3_0", "cvssV4_0", "cvssV2_0"):
        for m in metrics or []:
            data = m.get(key)
            if data and data.get("baseScore") is not None:
                sev = data.get("baseSeverity")
                return Cvss(
                    version=str(data.get("version", "")),
                    score=float(data["baseScore"]),
                    vector=data.get("vectorString"),
                    severity=sev.lower() if sev else None,
                )
    return None


def _start(version: str | None) -> str | None:
    """'8.1.*' -> '8.1'; '0', '*', 'n/a' and empty mean no lower bound."""
    v = (version or "").strip()
    if v.endswith(".*"):
        v = v[:-2]
    return None if v.lower() in ("", "0", "*", "-", "n/a", "unspecified") else v


def _ranges(entry: dict, origin: str, vendor: str, product: str, cpe: str | None) -> list:
    out: list[Affected] = []
    platform = "|".join(sorted(norm_name(p) for p in entry.get("platforms") or [])) or None
    versions = entry.get("versions") or []
    if not versions:
        if entry.get("defaultStatus") == "affected":
            out.append(Affected(vendor, product, origin, cpe_prefix=cpe, platform=platform))
        return out
    for v in versions:
        if v.get("status") != "affected" or v.get("versionType") == "git":
            continue
        a = Affected(
            vendor,
            product,
            origin,
            version_scheme=version_scheme(v.get("versionType")),
            cpe_prefix=cpe,
            platform=platform,
        )
        if v.get("lessThan") or v.get("lessThanOrEqual"):
            a.version_start = _start(v.get("version"))
            if v.get("lessThan"):
                a.version_end = None if v["lessThan"] == "*" else v["lessThan"]
            else:
                a.version_end = None if v["lessThanOrEqual"] == "*" else v["lessThanOrEqual"]
                a.end_inclusive = True
        else:
            exact = _start(v.get("version"))
            if exact is None:
                continue
            a.version_start = a.version_end = exact
            a.start_inclusive = a.end_inclusive = True
        out.append(a)
    return out


def _affected_from(container: dict, origin: str) -> list[Affected]:
    out: list[Affected] = []
    for entry in container.get("affected") or []:
        cpes = entry.get("cpes") or []
        parsed = split_cpe(cpes[0]) if cpes else None
        if parsed:
            part, vendor, product, _ = parsed
            cpe = f"cpe:2.3:{part}:{vendor}:{product}"
        else:
            vendor, product, cpe = (
                norm_name(entry.get("vendor")),
                norm_name(entry.get("product")),
                None,
            )
        if not product or product in ("n/a", "n_a"):
            continue
        out.extend(_ranges(entry, origin, vendor, product, cpe))
    return out


def parse(record: dict[str, Any]) -> CveRecord:
    meta = record["cveMetadata"]
    containers = record.get("containers", {})
    cna = containers.get("cna", {})
    adp = [
        c
        for c in containers.get("adp", [])
        if c.get("providerMetadata", {}).get("shortName") == VULNRICHMENT
    ]
    rejected = meta.get("state") == "REJECTED"
    description = next(
        (d["value"] for d in cna.get("descriptions", []) if d.get("lang", "").startswith("en")),
        None,
    )
    if rejected and description is None:
        description = next(
            (d["value"] for d in cna.get("rejectedReasons", []) if d.get("value")), None
        )
    affected = [] if rejected else _affected_from(cna, "cna")
    for container in adp:
        affected += _affected_from(container, "vulnrichment")
    cvss = _cvss(cna.get("metrics")) or next(
        (c for c in (_cvss(a.get("metrics")) for a in adp) if c), None
    )
    cwes = sorted(
        {
            d["cweId"]
            for c in [cna, *adp]
            for p in c.get("problemTypes") or []
            for d in p.get("descriptions", [])
            if d.get("cweId", "").startswith("CWE-")
        }
    )
    references = [
        (r["url"], reference_kind(r.get("tags")))
        for c in [cna, *adp]
        for r in c.get("references") or []
        if r.get("url")
    ]
    return CveRecord(
        cve_id=meta["cveId"],
        source="cvelist",
        state="rejected" if rejected else "published",
        title=cna.get("title"),
        description=description,
        published_at=parse_time(meta.get("datePublished")),
        modified_at=parse_time(meta.get("dateUpdated")),
        cvss=cvss,
        cna=meta.get("assignerShortName"),
        affected=affected,
        replaces_origins=("cna", "vulnrichment"),
        references=references,
        cwes=cwes,
    )


def records_in_zip(data: zipfile.ZipFile) -> Iterator[dict]:
    for name in data.namelist():
        base = name.rsplit("/", 1)[-1]
        if base.startswith("CVE-") and base.endswith(".json"):
            with data.open(name) as fh:
                yield json.load(fh)


# --- Fetching ----------------------------------------------------------------


def _gh_headers() -> dict[str, str]:
    token = settings.github_token.get_secret_value()
    headers = {"Accept": "application/vnd.github+json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    return headers


async def _store_all(records: Iterator[dict]) -> int:
    written, batch = 0, []
    for raw in records:
        try:
            batch.append(parse(raw))
        except (KeyError, ValueError, TypeError) as exc:
            log.warning("cvelist_record_skipped", error=str(exc))
        if len(batch) >= BATCH:
            written += await store.upsert_cves(batch)
            batch = []
    return written + await store.upsert_cves(batch)


async def fetch_record(cve_id: str) -> int:
    """Load or refresh one CVE from the CVE Services API."""
    response = await http.request("GET", RECORD_URL.format(cve_id=cve_id.upper()))
    return await store.upsert_cves([parse(response.json())])


async def _releases_since(cursor: str | None) -> list[dict]:
    """Releases newer than ``cursor`` (a tag), oldest first. First run: latest only."""
    newer: list[dict] = []
    for page in range(1, 6):
        response = await http.request(
            "GET", RELEASES_URL, params={"per_page": 50, "page": page}, headers=_gh_headers()
        )
        releases = response.json()
        for rel in releases:
            if cursor is None:
                return [rel]
            if rel["tag_name"] <= cursor:
                return list(reversed(newer))
            newer.append(rel)
        if not releases:
            break
    return list(reversed(newer))


async def sync_delta() -> int:
    """Apply delta releases published since the bookmark; return records written."""
    try:
        cursor = await store.get_cursor(SOURCE)
        written = 0
        for rel in await _releases_since(cursor):
            asset = next((a for a in rel["assets"] if "_delta_CVEs_" in a["name"]), None)
            if asset is not None:
                blob = await http.request("GET", asset["browser_download_url"])
                with zipfile.ZipFile(io.BytesIO(blob.content)) as data:
                    written += await _store_all(records_in_zip(data))
            await store.save_progress(SOURCE, rel["tag_name"])
            cursor = rel["tag_name"]
        await store.mark_success(SOURCE, cursor)
        return written
    except Exception as exc:
        await store.mark_error(SOURCE, exc)
        raise


async def sync_baseline() -> int:
    """Load every record from the latest daily archive (large; run by hand).

    The archive is a zip inside a zip; it is spooled to a temp file, not memory.
    """
    rel = (await _releases_since(None))[0]
    asset = next(a for a in rel["assets"] if "_all_CVEs_" in a["name"])
    with tempfile.TemporaryFile() as outer_file:
        async with http.client().stream(
            "GET", asset["browser_download_url"], follow_redirects=True
        ) as response:
            response.raise_for_status()
            async for chunk in response.aiter_bytes(1 << 20):
                outer_file.write(chunk)
        outer_file.seek(0)
        with zipfile.ZipFile(outer_file) as outer:
            inner_name = outer.namelist()[0]
            with tempfile.TemporaryFile() as inner_file:
                with outer.open(inner_name) as src:
                    while chunk := src.read(1 << 20):
                        inner_file.write(chunk)
                inner_file.seek(0)
                with zipfile.ZipFile(inner_file) as inner:
                    written = await _store_all(records_in_zip(inner))
    await store.mark_success(SOURCE, rel["tag_name"])
    return written
