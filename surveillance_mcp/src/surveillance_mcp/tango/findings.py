"""CVE matches -> rows in Tango's ``vulnerabilities`` table (its Findings and triage).

Each certain/firm match (FINDINGS_MIN_CONFIDENCE) becomes one finding: the
CVE id is ``vuln_info``, the match confidence is Tango's ``confidence``, and
``finding_hash`` is ``intel:<hash of org, service, CVE>`` so this service can
find its own rows again. The row id is kept in ``intel_match.vulnerability_id``.

When a match disappears (version upgraded, CVE data corrected), its finding
is deleted, unless a person has triaged it: then it stays, tagged
``no-longer-matched``, so a human decision is never thrown away.

Org attribution: ``org_uuid`` and ``workspace`` come from the matched service,
which got them from Tango's asset row, so findings land in the asset's org.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Iterable
from typing import Any

import structlog

from surveillance_mcp import db
from surveillance_mcp.config import settings

log = structlog.get_logger(__name__)

HASH_PREFIX = "intel:"
SOURCE_TAG = "surveillance-mcp"
STALE_TAG = "no-longer-matched"
_CONFIDENCES = {
    "certain": ["certain"],
    "firm": ["certain", "firm"],
    "tentative": ["certain", "firm", "tentative"],
}


def finding_hash(org_uuid: str, service_id: int, cve_id: str) -> str:
    digest = hashlib.sha256(f"{org_uuid}|{service_id}|{cve_id}".encode()).hexdigest()
    return HASH_PREFIX + digest[:40]


def _severity(cvss: float | None, severity: str | None) -> str:
    if severity:
        return severity.lower()
    if cvss is None:
        return "unknown"
    return "critical" if cvss >= 9 else "high" if cvss >= 7 else "medium" if cvss >= 4 else "low"


def _headline(description: str | None, limit: int = 110) -> str | None:
    """First sentence of a CVE description, for CVEs without a CNA title."""
    if not description:
        return None
    first = description.strip().split(". ")[0].rstrip(".")
    return first if len(first) <= limit else first[: limit - 1].rsplit(" ", 1)[0] + "…"


def build_row(m: Any, refs: list[Any]) -> dict[str, Any]:
    """The vulnerabilities row for one match (pure; tested directly)."""
    cvss = float(m["cvss_score"]) if m["cvss_score"] is not None else None
    epss = float(m["epss_percentile"]) if m["epss_percentile"] is not None else None
    product = m["product"] or m["cve_product"] or "service"
    title = m["title"] or _headline(m["description"]) or f"vulnerability in {product}"
    desc_parts = [m["description"] or "", f"Matched: {m['reason']}."]
    if m["kev"]:
        desc_parts.append("Listed in CISA KEV: known to be exploited in the wild.")
    if epss is not None:
        desc_parts.append(f"EPSS percentile {epss:.2f}.")
    tags = ["cve", SOURCE_TAG, product]
    if m["kev"]:
        tags.append("kev")
    return {
        "workspace": m["workspace"],
        "org_uuid": m["org_uuid"],
        "vuln_info": m["cve_id"],
        "vuln_title": f"{m['cve_id']}: {title}"[:500],
        "vuln_desc": "\n\n".join(p for p in desc_parts if p),
        "vuln_poc": "\n".join(f"{r['kind']}: {r['url']}" for r in refs),
        "severity": _severity(cvss, m["severity"]),
        "confidence": m["confidence"],
        "finding_hash": finding_hash(m["org_uuid"], m["service_id"], m["cve_id"]),
        "asset_type": m["asset_type"] or "http",
        "asset_value": m["host"],
        "tags": json.dumps(tags),
        "raw_vuln_json": json.dumps(
            {
                "source": SOURCE_TAG,
                "service_id": m["service_id"],
                "match_id": m["match_id"],
                "cve_id": m["cve_id"],
                "port": m["port"],
                "product": m["product"],
                "version": m["version"],
                "cvss": cvss,
                "epss_percentile": epss,
                "kev": bool(m["kev"]),
                "priority": float(m["priority"]) if m["priority"] is not None else None,
                "reason": m["reason"],
            }
        ),
    }


async def sync_findings(service_ids: Iterable[int] | None = None) -> dict[str, int]:
    """Bring Tango's findings in line with intel_match for some or all services."""
    pool = await db.get_pool()
    ids = list(service_ids) if service_ids is not None else None
    allowed = _CONFIDENCES[settings.findings_min_confidence]
    matches = await pool.fetch(
        """
        SELECT m.id AS match_id, m.org_uuid, m.cve_id, m.confidence, m.reason, m.priority,
               s.id AS service_id, s.workspace, s.host, s.port, s.product, s.version,
               c.title, c.description, c.cvss_score, c.severity,
               e.percentile AS epss_percentile, (k.cve_id IS NOT NULL) AS kev,
               a.asset_type,
               (SELECT product FROM intel_cve_affected f WHERE f.cve_id = m.cve_id LIMIT 1)
                   AS cve_product
        FROM intel_match m
        JOIN asset_services s ON s.id = m.service_id
        JOIN intel_cve c ON c.cve_id = m.cve_id
        LEFT JOIN intel_epss e ON e.cve_id = m.cve_id
        LEFT JOIN intel_kev k ON k.cve_id = m.cve_id
        LEFT JOIN public.assets a ON a.id = s.asset_id
        WHERE m.confidence = ANY($1) AND ($2::bigint[] IS NULL OR s.id = ANY($2))
        """,
        allowed,
        ids,
    )
    refs_by_cve: dict[str, list[Any]] = {}
    if matches:
        for r in await pool.fetch(
            """
            SELECT cve_id, url, kind FROM (
                SELECT cve_id, url, kind, row_number() OVER (
                    PARTITION BY cve_id ORDER BY array_position(
                        ARRAY['exploit','poc','advisory','patch','writeup','other'], kind), url
                ) AS n
                FROM intel_reference WHERE cve_id = ANY($1)
            ) x WHERE n <= 5
            """,
            sorted({m["cve_id"] for m in matches}),
        ):
            refs_by_cve.setdefault(r["cve_id"], []).append(r)

    rows = [build_row(m, refs_by_cve.get(m["cve_id"], [])) for m in matches]
    created = updated = 0
    async with pool.acquire() as conn, conn.transaction():
        existing = {
            r["finding_hash"]: r["id"]
            for r in await conn.fetch(
                "SELECT id, finding_hash FROM public.vulnerabilities WHERE finding_hash = ANY($1)",
                [r["finding_hash"] for r in rows],
            )
        }
        for row, m in zip(rows, matches, strict=True):
            if row["finding_hash"] in existing:
                vuln_id = existing[row["finding_hash"]]
                await conn.execute(
                    """
                    UPDATE public.vulnerabilities SET vuln_title = $2, vuln_desc = $3,
                        vuln_poc = $4, severity = $5, confidence = $6, tags = $7::json,
                        raw_vuln_json = $8, updated_at = now(), last_seen_at = now()
                    WHERE id = $1
                    """,
                    vuln_id,
                    row["vuln_title"],
                    row["vuln_desc"],
                    row["vuln_poc"],
                    row["severity"],
                    row["confidence"],
                    row["tags"],
                    row["raw_vuln_json"],
                )
                updated += 1
            else:
                vuln_id = await conn.fetchval(
                    """
                    INSERT INTO public.vulnerabilities (workspace, org_uuid, vuln_info,
                        vuln_title, vuln_desc, vuln_poc, severity, confidence, finding_hash,
                        asset_type, asset_value, tags, raw_vuln_json, created_at, updated_at,
                        last_seen_at)
                    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::json, $13,
                            now(), now(), now())
                    RETURNING id
                    """,
                    row["workspace"],
                    row["org_uuid"],
                    row["vuln_info"],
                    row["vuln_title"],
                    row["vuln_desc"],
                    row["vuln_poc"],
                    row["severity"],
                    row["confidence"],
                    row["finding_hash"],
                    row["asset_type"],
                    row["asset_value"],
                    row["tags"],
                    row["raw_vuln_json"],
                )
                created += 1
            await conn.execute(
                "UPDATE intel_match SET vulnerability_id = $2 WHERE id = $1",
                m["match_id"],
                vuln_id,
            )

        # Findings this service wrote earlier that no longer have a match.
        keep = [r["finding_hash"] for r in rows]
        stale = await conn.fetch(
            """
            SELECT id, coalesce(triage_status, '') AS triage_status, tags::text AS tags
            FROM public.vulnerabilities
            WHERE finding_hash LIKE 'intel:%' AND NOT (finding_hash = ANY($1))
              AND ($2::bigint[] IS NULL
                   OR (raw_vuln_json::jsonb ->> 'service_id')::bigint = ANY($2))
            """,
            keep,
            ids,
        )
        removed = kept = 0
        for r in stale:
            if r["triage_status"]:
                tags = json.loads(r["tags"] or "[]")
                if STALE_TAG not in tags:
                    await conn.execute(
                        "UPDATE public.vulnerabilities SET tags = $2::json, updated_at = now()"
                        " WHERE id = $1",
                        r["id"],
                        json.dumps([*tags, STALE_TAG]),
                    )
                kept += 1
            else:
                await conn.execute("DELETE FROM public.vulnerabilities WHERE id = $1", r["id"])
                removed += 1
    result = {"created": created, "updated": updated, "removed": removed, "kept_triaged": kept}
    log.info("findings_synced", **result)
    return result


async def raise_match_alerts(service_ids: Iterable[int] | None = None) -> int:
    """Open one alert per new serious match: KEV-listed or CVSS >= 9, certain or
    firm. KEV on an internet-facing service is urgent, the rest advisory.
    Everything else is visible in Findings without a notification."""
    pool = await db.get_pool()
    ids = list(service_ids) if service_ids is not None else None
    rows = await pool.fetch(
        """
        INSERT INTO intel_alert (org_uuid, match_id, level)
        SELECT m.org_uuid, m.id,
               CASE WHEN k.cve_id IS NOT NULL AND s.internet_facing THEN 'urgent'
                    ELSE 'advisory' END
        FROM intel_match m
        JOIN asset_services s ON s.id = m.service_id
        JOIN intel_cve c ON c.cve_id = m.cve_id
        LEFT JOIN intel_kev k ON k.cve_id = m.cve_id
        WHERE m.confidence IN ('certain', 'firm')
          AND (k.cve_id IS NOT NULL OR c.cvss_score >= 9)
          AND ($1::bigint[] IS NULL OR s.id = ANY($1))
        ON CONFLICT (org_uuid, match_id) WHERE match_id IS NOT NULL DO NOTHING
        RETURNING id
        """,
        ids,
    )
    return len(rows)
