"""Reads Tango's assets into intel.asset_services.

The service shares Tango's database, so it reads ``public.assets`` directly
(read-only) rather than through Tango's API. Two inputs per asset:

- ``technologies`` (httpx): ``"Name"`` or ``"Name:version"``, on the port of
  the asset's URL;
- ``port_json_data`` (Nmap via Tango): ``{"<port>": {protocol, state, service,
  product, version, service_info}}``, open ports only.

Tango's Nmap import keeps no CPE, so products are resolved by name
(``cpe_origin`` = 'rule').
"""

from __future__ import annotations

import ipaddress
import json
from typing import Any
from urllib.parse import urlsplit

import structlog

from surveillance_mcp import db
from surveillance_mcp.matching import cpe
from surveillance_mcp.models import ServiceRecord

log = structlog.get_logger(__name__)

PAGE = 2000


def _port_of(url: str | None) -> int:
    parts = urlsplit(url or "")
    if parts.port:
        return parts.port
    return 443 if parts.scheme == "https" else 80


def internet_facing(host_ip: str | None) -> bool | None:
    """True for a public address, False for a private one, None if unknown."""
    try:
        ip = ipaddress.ip_address((host_ip or "").strip())
    except ValueError:
        return None
    return ip.is_global


def services_from_asset(asset: Any) -> list[ServiceRecord]:
    """Nmap ports first, then httpx technologies; a technology inherits the Nmap
    banner of its port, which often names the OS (e.g. "(Win64)")."""
    out: dict[tuple, ServiceRecord] = {}
    banners: dict[int, str] = {}

    raw_ports = asset["port_json_data"]
    ports = json.loads(raw_ports) if raw_ports else {}
    for key, detail in (ports or {}).items():
        if not isinstance(detail, dict) or detail.get("state", "open") != "open":
            continue
        try:
            number = int(str(key).split("/")[0])
        except ValueError:
            continue
        protocol = "udp" if (detail.get("protocol") or "").lower() == "udp" else "tcp"
        product = (detail.get("product") or "").strip()
        banner = " ".join(
            filter(None, [product, detail.get("version"), detail.get("service_info")])
        )
        if banner:
            banners[number] = banner
        out[(number, protocol, product.lower())] = ServiceRecord(
            port=number,
            protocol=protocol,
            service_name=detail.get("service") or None,
            product=product or None,
            version=(detail.get("version") or "").strip() or None,
            banner=banner or None,
        )

    techs = asset["technologies"]
    if isinstance(techs, str):
        techs = json.loads(techs or "null")
    port = _port_of(asset["url"])
    for tech in techs or []:
        name, _, version = str(tech).partition(":")
        name = name.strip()
        # Skip tags no product resolves to (CDN, hosting, analytics): on
        # Tango's data that is >99% of all tags, and none can have a CVE match.
        if not name or not cpe.resolve(name):
            continue
        out.setdefault(
            (port, "tcp", name.lower()),
            ServiceRecord(
                port=port,
                service_name="http",
                product=name,
                version=version.strip() or None,
                banner=banners.get(port),
            ),
        )
    return list(out.values())


async def list_services(asset_id: int) -> list[ServiceRecord]:
    """Services on one Tango asset, from its httpx technologies and Nmap ports."""
    pool = await db.get_pool()
    asset = await pool.fetchrow(
        "SELECT url, technologies, port_json_data FROM public.assets WHERE id = $1", asset_id
    )
    return services_from_asset(asset) if asset else []


async def sync_services() -> list[int]:
    """Upsert every Tango asset's services into intel.asset_services.

    Returns the ids of every service upserted (new or seen again).
    """
    pool = await db.get_pool()
    last_id, changed, assets = 0, [], 0
    while True:
        batch = await pool.fetch(
            """
            SELECT id, workspace, org_uuid, asset_value, url, host_ip, technologies,
                   port_json_data
            FROM public.assets
            WHERE id > $1 AND (
                (technologies IS NOT NULL AND technologies::text NOT IN ('null', '[]'))
                OR coalesce(port_json_data, '') NOT IN ('', 'null', '{}'))
            ORDER BY id LIMIT $2
            """,
            last_id,
            PAGE,
        )
        if not batch:
            break
        last_id = batch[-1]["id"]
        rows = []
        for asset in batch:
            assets += 1
            facing = internet_facing(asset["host_ip"])
            for svc in services_from_asset(asset):
                rows.append(
                    (
                        asset["id"],
                        asset["workspace"],
                        asset["org_uuid"],
                        asset["asset_value"],
                        svc.port,
                        svc.protocol,
                        svc.service_name,
                        (svc.product or "").strip().lower(),
                        svc.version,
                        svc.banner,
                        facing,
                    )
                )
        if rows:
            changed += [
                r["id"]
                for r in await pool.fetch(
                    """
                    INSERT INTO asset_services AS s (asset_id, workspace, org_uuid, host, port,
                        protocol, service_name, product, version, banner, internet_facing)
                    SELECT * FROM unnest($1::bigint[], $2::text[], $3::text[], $4::text[],
                        $5::int[], $6::text[], $7::text[], $8::text[], $9::text[], $10::text[],
                        $11::boolean[])
                    ON CONFLICT (org_uuid, asset_id, port, protocol, vendor, product) DO UPDATE SET
                        workspace = EXCLUDED.workspace, host = EXCLUDED.host,
                        service_name = EXCLUDED.service_name, version = EXCLUDED.version,
                        banner = EXCLUDED.banner, internet_facing = EXCLUDED.internet_facing,
                        last_seen_at = now()
                    RETURNING id
                    """,
                    *[list(col) for col in zip(*rows, strict=True)],
                )
            ]
    log.info("tango_services_synced", assets=assets, services_touched=len(changed))
    return changed
