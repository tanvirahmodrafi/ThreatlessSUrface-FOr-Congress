"""Signals -> issues, and storing signals.

A relevant signal joins an open issue when
1. its first CVE id is already one of the issue's ``cve_hints``, or
2. it names no CVE and the issue is about the same product and bug class,
   with a signal in the last 14 days;
otherwise it opens a new issue. Only a signal's first CVE id is used, so a
page that lists several fixes (a release announcement) never merges issues.
"""

from __future__ import annotations

import hashlib
from datetime import datetime, timedelta
from urllib.parse import urlsplit, urlunsplit

from surveillance_mcp import db
from surveillance_mcp.early_warning import trust
from surveillance_mcp.early_warning.extract import ExtractedSignal
from surveillance_mcp.sources.records import norm_name

OPEN = ("watch", "advisory", "urgent")
JOIN_WINDOW = timedelta(days=14)


def url_hash(url: str) -> str:
    parts = urlsplit(url.strip())
    canonical = urlunsplit(
        (
            parts.scheme.lower(),
            (parts.hostname or "").lower(),
            parts.path.rstrip("/"),
            parts.query,
            "",
        )
    )
    return hashlib.sha256(canonical.encode()).hexdigest()


async def known(url: str) -> bool:
    pool = await db.get_pool()
    return bool(
        await pool.fetchval("SELECT 1 FROM intel_signal WHERE content_hash = $1", url_hash(url))
    )


async def _source_id(url: str, watched: str) -> int:
    domain = trust.domain_of(url) or "unknown"
    pool = await db.get_pool()
    return await pool.fetchval(
        """
        INSERT INTO intel_source (name, kind, url, tier) VALUES ($1, 'search', $2, $3)
        ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING id
        """,
        domain,
        f"https://{domain}",
        trust.tier_for(url, watched),
    )


async def store_signal(
    watched: str,
    url: str,
    published_at: datetime | None,
    text: str,
    extracted: ExtractedSignal | None,
    fetched_at: datetime,
    model: str | None = None,
) -> int | None:
    """Store a fetched page; None if it was already stored."""
    pool = await db.get_pool()
    return await pool.fetchval(
        """
        INSERT INTO intel_signal (source_id, url, fetched_at, published_at, content_hash,
                                  raw_excerpt, extracted, extract_model)
        VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)
        ON CONFLICT (content_hash) DO NOTHING RETURNING id
        """,
        await _source_id(url, watched),
        url,
        fetched_at,
        published_at,
        url_hash(url),
        text[:2000],
        extracted.model_dump_json() if extracted else None,
        model,
    )


async def assign(signal_id: int, sig: ExtractedSignal, watched: str, at: datetime) -> int:
    """Attach a relevant signal to an existing issue or open a new one."""
    pool = await db.get_pool()
    product = norm_name(sig.product or watched)
    vendor = norm_name(sig.vendor)
    cve = next((c.upper() for c in sig.cve_ids if c.upper().startswith("CVE-")), None)
    issue_id = None
    similarity = 1.0
    if cve:
        issue_id = await pool.fetchval(
            "SELECT id FROM intel_issue WHERE $1 = ANY(cve_hints) AND status = ANY($2)"
            " ORDER BY id LIMIT 1",
            cve,
            list(OPEN),
        )
    elif sig.bug_class:
        similarity = 0.6
        issue_id = await pool.fetchval(
            """
            SELECT id FROM intel_issue
            WHERE product = $1 AND bug_class = $2 AND status = ANY($3)
              AND last_signal_at >= $4 AND cardinality(cve_hints) = 0
            ORDER BY last_signal_at DESC LIMIT 1
            """,
            product,
            sig.bug_class,
            list(OPEN),
            at - JOIN_WINDOW,
        )
    if issue_id is None:
        issue_id = await pool.fetchval(
            """
            INSERT INTO intel_issue (vendor, product, title, status, first_seen_at,
                                     last_signal_at, cve_hints, bug_class, platform)
            VALUES ($1, $2, $3, 'watch', $4, $4, $5, $6, $7) RETURNING id
            """,
            vendor,
            product,
            sig.headline[:300],
            at,
            [cve] if cve else [],
            sig.bug_class,
            (sig.platform or "").lower() or None,
        )
    else:
        await pool.execute(
            """
            UPDATE intel_issue SET last_signal_at = greatest(last_signal_at, $2),
                platform = coalesce(platform, $3), bug_class = coalesce(bug_class, $4)
            WHERE id = $1
            """,
            issue_id,
            at,
            (sig.platform or "").lower() or None,
            sig.bug_class,
        )
    await pool.execute(
        "INSERT INTO intel_issue_signal (issue_id, signal_id, similarity) VALUES ($1, $2, $3)"
        " ON CONFLICT DO NOTHING",
        issue_id,
        signal_id,
        similarity,
    )
    return issue_id
