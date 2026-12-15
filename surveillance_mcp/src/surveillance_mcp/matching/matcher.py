"""Service -> CVEs with a confidence: Certain, Firm or Tentative.

For each CVE, NVD's CPE ranges decide when NVD has any for the product;
otherwise the CNA, Vulnrichment, GitHub or OSV ranges do (the NVD backlog).
Confidence (design doc, "Layer 1: CVE match confidence"):

- certain:   product identified from a CPE, the alias table or its exact
             name, version inside a range, no distro build marker;
- firm:      in range, but the version looks like a distro build that may
             carry a backported fix, or the range only applies on a platform
             (e.g. Windows) the service's OS is not known to be;
- tentative: product guessed by an LLM, or the service's version is unknown
             and the CVE affects every version.

A service with no version only matches CVEs that affect every version; a
service with a version never matches an unbounded range. A
range whose platform the service's known OS contradicts is not a match.
Pure database logic: never calls the network.
"""

from __future__ import annotations

import re
from collections import defaultdict
from collections.abc import Iterable
from typing import Any

import structlog

from surveillance_mcp import db
from surveillance_mcp.matching import cpe as cpe_mod
from surveillance_mcp.matching import scoring, versions
from surveillance_mcp.matching.cpe import Candidate
from surveillance_mcp.models import CveMatch, ServiceRecord

log = structlog.get_logger(__name__)

_RANK = {"certain": 3, "firm": 2, "tentative": 1}
_WINDOWS = re.compile(r"\bwin(dows|32|64)?\b|microsoft-iis|\biis\b", re.IGNORECASE)
_LINUX = re.compile(
    r"\b(linux|ubuntu|debian|centos|rhel|red hat|fedora|alpine|suse|amzn)\b", re.IGNORECASE
)


def infer_os(*texts: str | None) -> str | None:
    blob = " ".join(t for t in texts if t)
    if _WINDOWS.search(blob):
        return "windows"
    if _LINUX.search(blob):
        return "linux"
    return None


def _vendor_ok(row_vendor: str, cand: Candidate) -> bool:
    if not cand.vendor or not row_vendor:
        return False
    if row_vendor == cand.vendor:
        return True
    # CNAs spell vendors loosely: 'php_group' for NVD's 'php'.
    return row_vendor.startswith(cand.vendor + "_") or cand.vendor.startswith(row_vendor + "_")


def _row_fits(row: Any, candidates: list[Candidate]) -> bool:
    for cand in candidates:
        if row["product"] != cand.product:
            continue
        if cand.ecosystem:
            if row["ecosystem"] == cand.ecosystem:
                return True
        elif row["ecosystem"] is None and _vendor_ok(row["vendor"], cand):
            return True
    return False


def _bounds(row: Any) -> str:
    lo = f"{'[' if row['start_inclusive'] else '('}{row['version_start'] or '-inf'}"
    hi = f"{row['version_end'] or '+inf'}{']' if row['end_inclusive'] else ')'}"
    return f"{lo}, {hi}"


def _evaluate(
    row: Any,
    version: str | None,
    distro: bool,
    service_os: str | None,
    via: str,
) -> tuple[str, str] | None:
    """(confidence, reason) if this range matches the service, else None."""
    all_versions = row["version_start"] is None and row["version_end"] is None
    if all_versions and version is not None:
        # An unbounded range on a service whose version we know is almost always
        # an old NVD entry with no range recorded (e.g. 'wordpress:*' for a 2013
        # bug), not a bug in every release: the design's "affects every version"
        # rule is for services whose version is missing.
        return None
    if not all_versions:
        if version is None:
            return None
        try:
            if not versions.in_range(
                version,
                row["version_start"],
                row["start_inclusive"],
                row["version_end"],
                row["end_inclusive"],
            ):
                return None
        except (TypeError, ValueError):
            return None

    notes: list[str] = []
    confidence = "tentative" if via == "llm" else "certain"
    platform = row["platform"]
    if platform:
        if service_os and service_os not in platform:
            return None
        if not service_os:
            confidence = min(confidence, "firm", key=_RANK.get)
            notes.append(f"only on {platform}; host OS unknown")
    if distro and confidence == "certain":
        confidence = "firm"
        notes.append("distro build may carry a backported fix")
    if all_versions:
        confidence = "tentative"
        notes.append("affects every version")

    shown = version or "unknown version"
    reason = f"{row['product']} {shown} in {_bounds(row)} ({row['origin']})"
    if notes:
        reason += "; " + "; ".join(notes)
    return confidence, reason


async def _affected_rows(products: list[str], cache: dict | None = None) -> list[Any]:
    key = tuple(sorted(products))
    if cache is not None and key in cache:
        return cache[key]
    pool = await db.get_pool()
    rows = await pool.fetch(
        """
        SELECT a.cve_id, a.vendor, a.product, a.ecosystem, a.version_start, a.start_inclusive,
               a.version_end, a.end_inclusive, a.platform, a.origin
        FROM intel_cve_affected a JOIN intel_cve c ON c.cve_id = a.cve_id
        WHERE a.product = ANY($1) AND c.state = 'published'
        """,
        list(key),
    )
    if cache is not None:
        cache[key] = rows
    return rows


async def match_service(
    service: ServiceRecord,
    *,
    cpe_origin: str | None = None,
    internet_facing: bool | None = None,
    cache: dict | None = None,
) -> list[CveMatch]:
    """Every stored CVE whose affected ranges include this service's version."""
    candidates = cpe_mod.resolve(service.product, service.vendor, service.cpe)
    if not candidates:
        return []
    via = "llm" if cpe_origin == "llm" else candidates[0].via
    raw_version = service.version
    if not raw_version and service.cpe and (parsed := cpe_mod.parse_cpe(service.cpe)):
        raw_version = parsed[3]
    version, distro = versions.upstream(raw_version, service.banner)
    service_os = infer_os(service.banner, raw_version, service.product)

    rows = [
        r
        for r in await _affected_rows(sorted({c.product for c in candidates}), cache)
        if _row_fits(r, candidates)
    ]
    by_cve: dict[str, list[Any]] = defaultdict(list)
    for r in rows:
        by_cve[r["cve_id"]].append(r)

    best: dict[str, tuple[str, str]] = {}
    for cve_id, cve_rows in by_cve.items():
        nvd_rows = [r for r in cve_rows if r["origin"] == "nvd"]
        for r in nvd_rows or cve_rows:
            hit = _evaluate(r, version, distro, service_os, via)
            if hit and (cve_id not in best or _RANK[hit[0]] > _RANK[best[cve_id][0]]):
                best[cve_id] = hit
    if not best:
        return []

    pool = await db.get_pool()
    facts = {
        r["cve_id"]: r
        for r in await pool.fetch(
            """
            SELECT c.cve_id, c.cvss_score, e.percentile, (k.cve_id IS NOT NULL) AS kev
            FROM intel_cve c
            LEFT JOIN intel_epss e ON e.cve_id = c.cve_id
            LEFT JOIN intel_kev k ON k.cve_id = c.cve_id
            WHERE c.cve_id = ANY($1)
            """,
            list(best),
        )
    }
    matches = []
    for cve_id, (confidence, reason) in best.items():
        f = facts.get(cve_id)
        cvss = float(f["cvss_score"]) if f and f["cvss_score"] is not None else None
        epss = float(f["percentile"]) if f and f["percentile"] is not None else None
        kev = bool(f and f["kev"])
        matches.append(
            CveMatch(
                cve_id=cve_id,
                confidence=confidence,
                reason=reason,
                cvss_score=cvss,
                epss_percentile=epss,
                kev=kev,
                priority=scoring.priority(cvss, epss, kev, internet_facing),
            )
        )
    matches.sort(key=lambda m: (-(m.priority or 0), m.cve_id))
    return matches


# --- Matching stored services -------------------------------------------------


async def match_and_store(
    service_ids: Iterable[int] | None = None,
    *,
    products: list[str] | None = None,
) -> int:
    """Re-match stored services (all, some ids, or those running ``products``)
    and replace their rows in intel_match. Returns the number of matches."""
    pool = await db.get_pool()
    services = await pool.fetch(
        """
        SELECT id, org_uuid, vendor, product, version, cpe, banner, cpe_origin,
               internet_facing, port, protocol, service_name
        FROM asset_services
        WHERE ($1::bigint[] IS NULL OR id = ANY($1))
          AND ($2::text[] IS NULL OR product = ANY($2))
        ORDER BY id
        """,
        list(service_ids) if service_ids is not None else None,
        products,
    )
    cache: dict = {}
    total = 0
    for s in services:
        record = ServiceRecord(
            port=s["port"],
            protocol=s["protocol"],
            service_name=s["service_name"],
            vendor=s["vendor"] or None,
            product=s["product"] or None,
            version=s["version"],
            cpe=s["cpe"],
            banner=s["banner"],
        )
        matches = await match_service(
            record,
            cpe_origin=s["cpe_origin"],
            internet_facing=s["internet_facing"],
            cache=cache,
        )
        async with pool.acquire() as conn, conn.transaction():
            await conn.execute(
                "DELETE FROM intel_match WHERE service_id = $1 AND NOT (cve_id = ANY($2))",
                s["id"],
                [m.cve_id for m in matches],
            )
            if matches:
                await conn.executemany(
                    """
                    INSERT INTO intel_match (org_uuid, service_id, cve_id, confidence, reason,
                                             priority)
                    VALUES ($1, $2, $3, $4, $5, $6)
                    ON CONFLICT (service_id, cve_id) DO UPDATE SET
                        confidence = EXCLUDED.confidence, reason = EXCLUDED.reason,
                        priority = EXCLUDED.priority, matched_at = now()
                    """,
                    [
                        (s["org_uuid"], s["id"], m.cve_id, m.confidence, m.reason, m.priority)
                        for m in matches
                    ],
                )
        total += len(matches)
    log.info("matching_done", services=len(services), matches=total)
    return total


async def rematch_all() -> int:
    """Re-match every asset service against current CVE data; return matches written."""
    return await match_and_store()


async def rematch_product(vendor: str, product: str) -> int:
    """Re-match only the services running one NVD product (after a CVE changes).

    Services store the scanner's name ('apache http server'), so each stored
    name is resolved and kept when one of its candidates is this product.
    """
    pool = await db.get_pool()
    names = await pool.fetch("SELECT DISTINCT vendor, product FROM asset_services")
    wanted = [
        r["product"]
        for r in names
        if any(
            c.product == product and (not vendor or not c.vendor or c.vendor == vendor)
            for c in cpe_mod.resolve(r["product"], r["vendor"] or None)
        )
    ]
    if not wanted:
        return 0
    return await match_and_store(products=wanted)
