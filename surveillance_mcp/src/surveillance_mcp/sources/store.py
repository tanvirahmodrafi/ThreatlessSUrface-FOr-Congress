"""Batched writes of CVE records, and the per-feed sync bookmark.

The database can be a WAN hop away, so a page of records is written with a few
set-based statements in one transaction, never one statement per row.

Field ownership when several sources write the same CVE:
- NVD owns description, CVSS and state; it overwrites them when it has them.
- CVE List (CNA) owns title and cna; it fills description and CVSS only while
  NVD has not supplied them (the NVD backlog).
- GitHub / OSV only fill fields that are still empty.
A rejection from any source marks the CVE rejected.
"""

from __future__ import annotations

from collections.abc import Sequence
from datetime import UTC, datetime

import asyncpg

from surveillance_mcp import db
from surveillance_mcp.sources.records import CveRecord

_UPSERT_CVE = {
    "nvd": """
        description  = coalesce(EXCLUDED.description, t.description),
        state        = EXCLUDED.state,
        published_at = coalesce(EXCLUDED.published_at, t.published_at),
        cvss_version = CASE WHEN EXCLUDED.cvss_score IS NULL
                       THEN t.cvss_version ELSE EXCLUDED.cvss_version END,
        cvss_score   = coalesce(EXCLUDED.cvss_score, t.cvss_score),
        cvss_vector  = CASE WHEN EXCLUDED.cvss_score IS NULL
                       THEN t.cvss_vector ELSE EXCLUDED.cvss_vector END,
        severity     = CASE WHEN EXCLUDED.cvss_score IS NULL
                       THEN t.severity ELSE EXCLUDED.severity END,
    """,
    "cvelist": """
        title        = coalesce(EXCLUDED.title, t.title),
        cna          = coalesce(EXCLUDED.cna, t.cna),
        description  = coalesce(t.description, EXCLUDED.description),
        state        = CASE WHEN EXCLUDED.state = 'rejected'
                       THEN 'rejected' ELSE t.state END,
        published_at = coalesce(t.published_at, EXCLUDED.published_at),
        cvss_version = CASE WHEN t.cvss_score IS NULL
                       THEN EXCLUDED.cvss_version ELSE t.cvss_version END,
        cvss_score   = coalesce(t.cvss_score, EXCLUDED.cvss_score),
        cvss_vector  = CASE WHEN t.cvss_score IS NULL
                       THEN EXCLUDED.cvss_vector ELSE t.cvss_vector END,
        severity     = CASE WHEN t.cvss_score IS NULL
                       THEN EXCLUDED.severity ELSE t.severity END,
    """,
}
# GitHub and OSV only fill gaps.
_FILL_ONLY = """
        title        = coalesce(t.title, EXCLUDED.title),
        description  = coalesce(t.description, EXCLUDED.description),
        published_at = coalesce(t.published_at, EXCLUDED.published_at),
        cvss_version = CASE WHEN t.cvss_score IS NULL
                       THEN EXCLUDED.cvss_version ELSE t.cvss_version END,
        cvss_score   = coalesce(t.cvss_score, EXCLUDED.cvss_score),
        cvss_vector  = CASE WHEN t.cvss_score IS NULL
                       THEN EXCLUDED.cvss_vector ELSE t.cvss_vector END,
        severity     = CASE WHEN t.cvss_score IS NULL
                       THEN EXCLUDED.severity ELSE t.severity END,
"""


def _upsert_sql(source: str) -> str:
    sets = _UPSERT_CVE.get(source, _FILL_ONLY)
    return f"""
        INSERT INTO intel_cve AS t (cve_id, title, description, state, published_at,
            modified_at, cvss_version, cvss_score, cvss_vector, severity, cna)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
        ON CONFLICT (cve_id) DO UPDATE SET {sets}
            modified_at = greatest(t.modified_at, EXCLUDED.modified_at),
            updated_at  = now()
    """


# Products whose CVE ranges changed since the last drain: the pipeline
# re-matches only services running them. In-process only; the nightly full
# re-match covers anything lost to a restart.
_changed_products: set[str] = set()


def drain_changed_products() -> set[str]:
    out = set(_changed_products)
    _changed_products.clear()
    return out


async def upsert_cves(records: Sequence[CveRecord]) -> int:
    """Write a page of records; return how many were new or changed."""
    if not records:
        return 0
    source = records[0].source
    if any(r.source != source for r in records):
        raise ValueError("a batch must come from one source")
    # The last record wins when a page repeats a CVE.
    by_id = {r.cve_id: r for r in records}
    pool = await db.get_pool()

    hashes = {cid: r.content_hash() for cid, r in by_id.items()}
    known = await pool.fetch(
        "SELECT cve_id, source_hash FROM intel_cve_source WHERE origin = $1 AND cve_id = ANY($2)",
        source,
        list(by_id),
    )
    unchanged = {r["cve_id"] for r in known if hashes.get(r["cve_id"]) == r["source_hash"]}
    changed = [r for cid, r in by_id.items() if cid not in unchanged]
    if not changed:
        return 0
    ids = [r.cve_id for r in changed]

    async with pool.acquire() as conn, conn.transaction():
        await conn.executemany(
            _upsert_sql(source),
            [
                (
                    r.cve_id,
                    r.title,
                    r.description,
                    r.state,
                    r.published_at,
                    r.modified_at,
                    r.cvss.version if r.cvss else None,
                    r.cvss.score if r.cvss else None,
                    r.cvss.vector if r.cvss else None,
                    r.cvss.severity if r.cvss else None,
                    r.cna,
                )
                for r in changed
            ],
        )
        await _replace_affected(conn, changed, ids)
        await _add_references(conn, changed)
        await _add_cwe_edges(conn, changed, source)
        await conn.executemany(
            """
            INSERT INTO intel_cve_source (cve_id, origin, source_hash, modified_at)
            VALUES ($1, $2, $3, $4)
            ON CONFLICT (cve_id, origin) DO UPDATE SET source_hash = EXCLUDED.source_hash,
                modified_at = EXCLUDED.modified_at, synced_at = now()
            """,
            [(r.cve_id, source, hashes[r.cve_id], r.modified_at) for r in changed],
        )
    _changed_products.update(a.product for r in changed for a in r.affected)
    return len(changed)


async def _replace_affected(
    conn: asyncpg.Connection, records: Sequence[CveRecord], ids: list[str]
) -> None:
    origins = sorted({o for r in records for o in r.replaces_origins})
    if origins:
        await conn.execute(
            "DELETE FROM intel_cve_affected WHERE cve_id = ANY($1) AND origin = ANY($2)",
            ids,
            origins,
        )
    rows = [
        (
            r.cve_id,
            a.vendor,
            a.product,
            a.cpe_prefix,
            a.version_start,
            a.start_inclusive,
            a.version_end,
            a.end_inclusive,
            a.version_scheme,
            a.origin,
            a.platform,
            a.ecosystem,
        )
        for r in records
        for a in r.affected
    ]
    if rows:
        await conn.copy_records_to_table(
            "intel_cve_affected",
            schema_name=db.SCHEMA,
            records=rows,
            columns=[
                "cve_id",
                "vendor",
                "product",
                "cpe_prefix",
                "version_start",
                "start_inclusive",
                "version_end",
                "end_inclusive",
                "version_scheme",
                "origin",
                "platform",
                "ecosystem",
            ],
        )


async def _add_references(conn: asyncpg.Connection, records: Sequence[CveRecord]) -> None:
    rows = {
        (r.cve_id, url): (r.cve_id, url, kind, r.source)
        for r in records
        for url, kind in r.references
        if url
    }
    if rows:
        await conn.executemany(
            """
            INSERT INTO intel_reference (cve_id, url, kind, source) VALUES ($1, $2, $3, $4)
            ON CONFLICT (cve_id, url) DO UPDATE SET kind = CASE
                WHEN EXCLUDED.kind IN ('exploit', 'poc') THEN EXCLUDED.kind
                WHEN intel_reference.kind = 'other' THEN EXCLUDED.kind
                ELSE intel_reference.kind END
            """,
            list(rows.values()),
        )


async def _add_cwe_edges(
    conn: asyncpg.Connection, records: Sequence[CveRecord], source: str
) -> None:
    rows = {
        (r.cve_id, cwe): ("cve", r.cve_id, "has_weakness", "cwe", cwe, source)
        for r in records
        for cwe in r.cwes
        if cwe.startswith("CWE-")
    }
    if rows:
        await conn.executemany(
            """
            INSERT INTO intel_edge (from_type, from_id, rel, to_type, to_id, origin)
            VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING
            """,
            list(rows.values()),
        )


# --- Sync bookmarks ---------------------------------------------------------


async def get_cursor(source: str) -> str | None:
    pool = await db.get_pool()
    return await pool.fetchval("SELECT last_cursor FROM intel_sync_state WHERE source = $1", source)


async def mark_success(source: str, cursor: str | None) -> None:
    pool = await db.get_pool()
    await pool.execute(
        """
        INSERT INTO intel_sync_state (source, last_cursor, last_success_at, updated_at)
        VALUES ($1, $2, now(), now())
        ON CONFLICT (source) DO UPDATE SET last_cursor = EXCLUDED.last_cursor,
            last_success_at = now(), last_error = NULL, last_error_at = NULL, updated_at = now()
        """,
        source,
        cursor,
    )


async def save_progress(source: str, cursor: str) -> None:
    """Move the bookmark mid-run (resumable backfills) without claiming success."""
    pool = await db.get_pool()
    await pool.execute(
        """
        INSERT INTO intel_sync_state (source, last_cursor, updated_at) VALUES ($1, $2, now())
        ON CONFLICT (source) DO UPDATE SET last_cursor = EXCLUDED.last_cursor, updated_at = now()
        """,
        source,
        cursor,
    )


async def mark_error(source: str, error: BaseException) -> None:
    pool = await db.get_pool()
    # Error text only: never request details, which could carry API keys.
    message = f"{type(error).__name__}: {error}"[:1000]
    await pool.execute(
        """
        INSERT INTO intel_sync_state (source, last_error, last_error_at, updated_at)
        VALUES ($1, $2, now(), now())
        ON CONFLICT (source) DO UPDATE SET last_error = EXCLUDED.last_error,
            last_error_at = now(), updated_at = now()
        """,
        source,
        message,
    )


def utcnow() -> datetime:
    return datetime.now(UTC)
