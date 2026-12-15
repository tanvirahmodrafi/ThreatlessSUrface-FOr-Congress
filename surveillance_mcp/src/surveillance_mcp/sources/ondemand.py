"""Load the CVEs of a product the first time a service runs it.

Without the full NVD backfill, the database only holds CVEs that changed since
tracking began. Before matching, call ``ensure_products`` with the products
seen: each NVD vendor/product is pulled once (``virtualMatchString``), after
which the incremental NVD sync keeps it current; each package is queried in
OSV and refreshed weekly. Loaded products are recorded in intel_sync_state as
``nvd:product:<vendor>:<product>`` / ``osv:<ecosystem>:<name>``.
"""

from __future__ import annotations

from collections.abc import Iterable
from datetime import timedelta

import structlog

from surveillance_mcp import db
from surveillance_mcp.config import settings
from surveillance_mcp.sources import nvd, osv, store

log = structlog.get_logger(__name__)

OSV_REFRESH = timedelta(days=7)
OSV_ECOSYSTEM = {"npm": "npm", "packagist": "Packagist", "pypi": "PyPI", "maven": "Maven"}


async def _loaded(keys: list[str]) -> dict[str, object]:
    pool = await db.get_pool()
    rows = await pool.fetch(
        "SELECT source, last_success_at FROM intel_sync_state WHERE source = ANY($1)", keys
    )
    return {r["source"]: r["last_success_at"] for r in rows}


async def ensure_products(candidates: Iterable) -> int:
    """Fetch CVEs for products not loaded yet; return records written.

    ``candidates`` are objects with ``vendor``, ``product`` and ``ecosystem``
    (matching.cpe.Candidate); taken by shape so sources stay independent of
    matching.
    """
    if not settings.ondemand_loading:
        return 0
    wanted: dict[str, tuple] = {}
    for c in candidates:
        if c.ecosystem:
            wanted[f"osv:{c.ecosystem}:{c.product}"] = ("osv", c.ecosystem, c.product)
        elif c.vendor and not settings.nvd_backfill:
            # With the backfill on, NVD's own sync covers every product.
            wanted[f"nvd:product:{c.vendor}:{c.product}"] = ("nvd", c.vendor, c.product)
    if not wanted:
        return 0
    loaded = await _loaded(list(wanted))
    now = store.utcnow()
    written = 0
    for key, (kind, a, b) in wanted.items():
        last = loaded.get(key)
        if last is not None and (kind == "nvd" or now - last < OSV_REFRESH):
            continue
        try:
            if kind == "nvd":
                written += await nvd.fetch_product(a, b)
            elif a in OSV_ECOSYSTEM:
                await osv.query_package(OSV_ECOSYSTEM[a], b)
            await store.mark_success(key, now.isoformat())
        except Exception as exc:  # noqa: BLE001 - one product failing must not stop the rest
            log.warning("product_load_failed", key=key, error=str(exc))
            await store.mark_error(key, exc)
    return written
