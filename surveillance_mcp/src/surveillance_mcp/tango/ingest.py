"""Upserts the services seen on a Tango asset into intel.asset_services.

The asset's org and workspace come from Tango's own ``assets`` row, never from
the caller, so a push cannot file services under another org.
"""

from __future__ import annotations

from typing import Any

from surveillance_mcp import db
from surveillance_mcp.auth import AuthError, Caller
from surveillance_mcp.models import ServiceRecord


def _norm(value: str | None) -> str:
    return (value or "").strip().lower()


def _clean(value: str | None) -> str | None:
    value = (value or "").strip()
    return value or None


async def ingest_services(
    caller: Caller, asset_id: int, services: list[ServiceRecord]
) -> dict[str, Any]:
    caller.require_role("analyst")
    pool = await db.get_pool()
    asset = await pool.fetchrow(
        "SELECT id, workspace, org_uuid, asset_value FROM public.assets WHERE id = $1",
        asset_id,
    )
    # Same answer for "missing" and "another org's": existence is not leaked.
    if asset is None or (not caller.is_super_admin and asset["org_uuid"] != caller.org_uuid):
        raise AuthError(f"asset {asset_id} not found")

    ids: list[int] = []
    async with pool.acquire() as conn, conn.transaction():
        for svc in services:
            service_id = await conn.fetchval(
                """
                INSERT INTO asset_services (
                    asset_id, workspace, org_uuid, host, port, protocol, service_name,
                    vendor, product, version, cpe, banner, cpe_origin
                ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
                ON CONFLICT (org_uuid, asset_id, port, protocol, vendor, product) DO UPDATE SET
                    workspace = EXCLUDED.workspace,
                    host = EXCLUDED.host,
                    service_name = EXCLUDED.service_name,
                    version = EXCLUDED.version,
                    cpe = coalesce(EXCLUDED.cpe, asset_services.cpe),
                    cpe_origin = coalesce(EXCLUDED.cpe_origin, asset_services.cpe_origin),
                    banner = EXCLUDED.banner,
                    last_seen_at = now()
                RETURNING id
                """,
                asset_id,
                asset["workspace"],
                asset["org_uuid"],
                asset["asset_value"],
                svc.port,
                svc.protocol,
                _clean(svc.service_name),
                _norm(svc.vendor),
                _norm(svc.product),
                _clean(svc.version),
                _clean(svc.cpe),
                _clean(svc.banner),
                "nmap" if _clean(svc.cpe) else None,
            )
            ids.append(service_id)

    from surveillance_mcp import pipeline  # late import: pipeline imports this package

    matches = await pipeline.match_services(ids) if ids else 0

    return {
        "asset_id": asset_id,
        "org_uuid": asset["org_uuid"],
        "workspace": asset["workspace"],
        "services_upserted": len(ids),
        "cve_matches": matches,
    }
