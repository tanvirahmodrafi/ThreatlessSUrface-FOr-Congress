"""PostgreSQL access: one asyncpg pool, the migration runner, and health checks.

All of the service's tables live in the ``intel`` schema. Pool connections set
``search_path = intel``, so an unqualified table name can never resolve to one
of Tango's tables in ``public``.
"""

from __future__ import annotations

import asyncio
import hashlib
import re
from pathlib import Path
from typing import Any

import asyncpg
import structlog

from surveillance_mcp.config import settings

log = structlog.get_logger(__name__)

SCHEMA = "intel"
MIGRATIONS_DIR = Path(__file__).resolve().parents[2] / "migrations"
# Arbitrary constant: serializes migration runs across replicas.
_MIGRATION_LOCK_KEY = 0x1A7E1_0001

_pool: asyncpg.Pool | None = None
_pool_lock = asyncio.Lock()


async def get_pool() -> asyncpg.Pool:
    """Return the shared pool, creating it on first use."""
    global _pool
    if _pool is None:
        async with _pool_lock:
            if _pool is None:
                _pool = await asyncpg.create_pool(
                    dsn=settings.database_url.get_secret_value(),
                    min_size=1,
                    max_size=10,
                    command_timeout=60,
                    server_settings={
                        "search_path": SCHEMA,
                        "application_name": "surveillance-mcp",
                    },
                )
    return _pool


async def close() -> None:
    global _pool
    if _pool is not None:
        await _pool.close()
        _pool = None


# --- Migrations -------------------------------------------------------------

_MIGRATION_NAME = re.compile(r"^(\d+)_[\w-]+\.sql$")


def _migration_files(directory: Path) -> list[tuple[int, str, str]]:
    """(version, file name, sql) for every migration, ordered by version."""
    found: dict[int, tuple[int, str, str]] = {}
    for path in directory.glob("*.sql"):
        m = _MIGRATION_NAME.match(path.name)
        if not m:
            raise RuntimeError(f"migration file name must be NNN_name.sql: {path.name}")
        version = int(m.group(1))
        if version in found:
            raise RuntimeError(f"two migrations share version {version}: {path.name}")
        found[version] = (version, path.name, path.read_text(encoding="utf-8"))
    return [found[v] for v in sorted(found)]


def _checksum(sql: str) -> str:
    return hashlib.sha256(sql.encode("utf-8")).hexdigest()


async def migrate(directory: Path = MIGRATIONS_DIR) -> list[str]:
    """Apply pending migrations in order; return the names of those applied.

    Each file runs in its own transaction together with its row in
    ``intel_schema_version``, so a failing file leaves nothing half-applied.
    An already-applied file whose contents changed is an error: write a new
    migration instead of editing an old one.
    """
    pool = await get_pool()
    applied_now: list[str] = []
    async with pool.acquire() as conn:
        await conn.execute("SELECT pg_advisory_lock($1)", _MIGRATION_LOCK_KEY)
        try:
            # CREATE SCHEMA IF NOT EXISTS checks the database-level CREATE
            # privilege even when the schema exists, which a least-privilege
            # role (deploy/intel_role.sql) does not have: only create it when
            # it is missing.
            exists = await conn.fetchval("SELECT 1 FROM pg_namespace WHERE nspname = $1", SCHEMA)
            if not exists:
                await conn.execute(f"CREATE SCHEMA {SCHEMA}")
            await conn.execute(
                f"""
                CREATE TABLE IF NOT EXISTS {SCHEMA}.intel_schema_version (
                    version     integer PRIMARY KEY,
                    name        text NOT NULL,
                    checksum    text NOT NULL,
                    applied_at  timestamptz NOT NULL DEFAULT now()
                )
                """
            )
            done = {
                r["version"]: r
                for r in await conn.fetch(
                    f"SELECT version, name, checksum FROM {SCHEMA}.intel_schema_version"
                )
            }
            for version, name, sql in _migration_files(directory):
                checksum = _checksum(sql)
                if version in done:
                    if done[version]["checksum"] != checksum:
                        raise RuntimeError(
                            f"migration {name} changed after it was applied; "
                            "add a new migration instead"
                        )
                    continue
                async with conn.transaction():
                    await conn.execute(sql)
                    await conn.execute(
                        f"INSERT INTO {SCHEMA}.intel_schema_version (version, name, checksum)"
                        " VALUES ($1, $2, $3)",
                        version,
                        name,
                        checksum,
                    )
                log.info("migration_applied", migration=name)
                applied_now.append(name)
        finally:
            await conn.execute("SELECT pg_advisory_unlock($1)", _MIGRATION_LOCK_KEY)
    return applied_now


# --- Health -----------------------------------------------------------------


async def health() -> dict[str, Any]:
    """Database reachability, schema version, and the last sync of each feed."""
    try:
        pool = await get_pool()
        async with pool.acquire() as conn:
            version = await conn.fetchval(f"SELECT max(version) FROM {SCHEMA}.intel_schema_version")
            rows = await conn.fetch(
                f"""
                SELECT source, last_cursor, last_success_at, last_error, last_error_at
                FROM {SCHEMA}.intel_sync_state ORDER BY source
                """
            )
    except Exception as exc:  # noqa: BLE001 - health reports any failure
        return {
            "status": "down",
            "database": {"ok": False, "error": f"{type(exc).__name__}: {exc}"},
            "sources": [],
        }

    return {
        "status": "ok",
        "database": {"ok": True, "schema_version": version},
        "sources": [
            {
                "source": r["source"],
                "last_cursor": r["last_cursor"],
                "last_success_at": _iso(r["last_success_at"]),
                "last_error": r["last_error"],
                "last_error_at": _iso(r["last_error_at"]),
            }
            for r in rows
        ],
    }


def _iso(value: Any) -> str | None:
    return value.isoformat() if value is not None else None
