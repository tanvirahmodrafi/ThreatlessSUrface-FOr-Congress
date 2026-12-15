"""Global CVE reads (no org data): the full record behind ``get_cve``."""

from __future__ import annotations

import re
from typing import Any

import structlog

from surveillance_mcp import db
from surveillance_mcp.exposure import _row

log = structlog.get_logger(__name__)

CVE_ID = re.compile(r"^CVE-\d{4}-\d{4,}$")


def normalize_id(cve_id: str) -> str:
    cve_id = cve_id.strip().upper()
    if not CVE_ID.match(cve_id):
        raise ValueError(f"not a CVE id: {cve_id}")
    return cve_id


async def get_cve(cve_id: str, load_missing: bool = True) -> dict[str, Any] | None:
    """The stored record with ranges, EPSS, KEV, references and CWEs.

    With ``load_missing``, a CVE not stored yet is fetched from NVD and the CVE
    List first, so the tool works before (or without) a full backfill.
    """
    cve_id = normalize_id(cve_id)
    pool = await db.get_pool()
    cve = await pool.fetchrow("SELECT * FROM intel_cve WHERE cve_id = $1", cve_id)
    if cve is None and load_missing:
        await load(cve_id)
        cve = await pool.fetchrow("SELECT * FROM intel_cve WHERE cve_id = $1", cve_id)
    if cve is None:
        return None

    affected = await pool.fetch(
        """
        SELECT vendor, product, ecosystem, cpe_prefix, version_start, start_inclusive,
               version_end, end_inclusive, version_scheme, platform, origin
        FROM intel_cve_affected WHERE cve_id = $1
        ORDER BY origin, vendor, product, version_start NULLS FIRST
        """,
        cve_id,
    )
    epss = await pool.fetchrow(
        "SELECT score, percentile, score_date FROM intel_epss WHERE cve_id = $1", cve_id
    )
    kev = await pool.fetchrow(
        "SELECT date_added, due_date, ransomware_use, required_action FROM intel_kev"
        " WHERE cve_id = $1",
        cve_id,
    )
    references = await pool.fetch(
        """
        SELECT url, kind, source FROM intel_reference WHERE cve_id = $1
        ORDER BY array_position(
            ARRAY['exploit','poc','advisory','patch','writeup','other'], kind), url
        """,
        cve_id,
    )
    cwes = await pool.fetch(
        """
        SELECT e.to_id AS cwe_id, w.name FROM intel_edge e
        LEFT JOIN intel_cwe w ON w.cwe_id = e.to_id
        WHERE e.from_type = 'cve' AND e.from_id = $1 AND e.rel = 'has_weakness'
        GROUP BY e.to_id, w.name ORDER BY e.to_id
        """,
        cve_id,
    )
    sources = await pool.fetch(
        "SELECT origin, modified_at, synced_at FROM intel_cve_source WHERE cve_id = $1", cve_id
    )
    out = _row(cve)
    out.update(
        affected=[_row(r) for r in affected],
        epss=_row(epss) if epss else None,
        kev=_row(kev) if kev else None,
        references=[_row(r) for r in references],
        cwes=[_row(r) for r in cwes],
        synced_from=[_row(r) for r in sources],
    )
    return out


async def load(cve_id: str) -> int:
    """Fetch one CVE from NVD and the CVE List; return records written."""
    from surveillance_mcp.sources import cvelist, nvd

    written = 0
    for name, fetch in (("cvelist", cvelist.fetch_record), ("nvd", nvd.fetch_one)):
        try:
            written += await fetch(cve_id)
        except Exception as exc:  # noqa: BLE001 - one source failing must not block the other
            log.warning("cve_load_failed", cve_id=cve_id, source=name, error=str(exc))
    return written
