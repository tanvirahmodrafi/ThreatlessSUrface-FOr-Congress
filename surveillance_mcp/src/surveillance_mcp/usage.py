"""Daily caps on spend: web-search calls and LLM dollars (guardrail "Spending").

A call checks the cap before it goes out and records itself after; once a
day's cap is reached, further calls raise CapReached until UTC midnight.
"""

from __future__ import annotations

from datetime import UTC, datetime

from surveillance_mcp import db


class CapReached(RuntimeError):
    pass


def _today():
    return datetime.now(UTC).date()


async def used(kind: str) -> float:
    pool = await db.get_pool()
    value = await pool.fetchval(
        "SELECT amount FROM intel_usage_counter WHERE day = $1 AND kind = $2", _today(), kind
    )
    return float(value or 0)


async def check(kind: str, cap: float) -> None:
    if cap > 0 and await used(kind) >= cap:
        raise CapReached(f"daily cap reached for {kind} ({cap:g})")


async def add(kind: str, amount: float) -> None:
    pool = await db.get_pool()
    await pool.execute(
        """
        INSERT INTO intel_usage_counter (day, kind, amount) VALUES ($1, $2, $3)
        ON CONFLICT (day, kind) DO UPDATE SET amount = intel_usage_counter.amount + $3
        """,
        _today(),
        kind,
        amount,
    )
