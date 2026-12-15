"""Closes issues: Confirmed (CVE published), Not affected, Expired or Debunked.

Confirmed hands the issue over to layer 1: once a CVE it hinted at is
published, CVE matching tracks it as a finding. Expired: no new signal for 14
days. Not affected and Debunked are decisions a person makes (``close``).
"""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Literal

from surveillance_mcp import db
from surveillance_mcp.sources import store

OPEN = ["watch", "advisory", "urgent"]
EXPIRE_AFTER = timedelta(days=14)


async def close(
    issue_id: int,
    status: Literal["confirmed", "not_affected", "expired", "debunked"],
    reason: str,
    now: datetime | None = None,
    cve_id: str | None = None,
) -> None:
    now = now or store.utcnow()
    pool = await db.get_pool()
    async with pool.acquire() as conn, conn.transaction():
        await conn.execute(
            """
            UPDATE intel_issue SET status = $2, closed_at = $3, closed_reason = $4,
                cve_id = coalesce($5, cve_id)
            WHERE id = $1 AND status = ANY($6)
            """,
            issue_id,
            status,
            now,
            reason,
            cve_id,
            OPEN,
        )
        await conn.execute(
            """
            UPDATE intel_alert SET status = 'closed', closed_at = $2, closed_reason = $3
            WHERE issue_id = $1 AND status <> 'closed'
            """,
            issue_id,
            now,
            f"issue {status}: {reason}",
        )


async def sweep(now: datetime | None = None) -> int:
    """Confirm issues whose CVE is now published; expire stale ones."""
    now = now or store.utcnow()
    pool = await db.get_pool()
    changed = 0
    confirmed = await pool.fetch(
        """
        SELECT DISTINCT ON (i.id) i.id, c.cve_id
        FROM intel_issue i JOIN intel_cve c ON c.cve_id = ANY(i.cve_hints)
        WHERE i.status = ANY($1) AND c.state = 'published' AND c.published_at <= $2
        ORDER BY i.id, c.published_at
        """,
        OPEN,
        now,
    )
    for r in confirmed:
        await close(r["id"], "confirmed", f"{r['cve_id']} published", now, r["cve_id"])
        changed += 1
    stale = await pool.fetch(
        "SELECT id FROM intel_issue WHERE status = ANY($1) AND last_signal_at < $2",
        OPEN,
        now - EXPIRE_AFTER,
    )
    for r in stale:
        await close(r["id"], "expired", "no new signal for 14 days", now)
        changed += 1
    return changed
