"""Org-scoped reads behind the MCP tools.

Every function takes ``org``: the org to filter by, already resolved by
``auth.resolve_org``. ``None`` means every org and only ever reaches here for a
super_admin. Each query filters with ``($n::text IS NULL OR <table>.org_uuid = $n)``.

Emerging issues are global rows, but which issues exist reveals which products
some customer runs. So a scoped caller sees only issues that touch their own
org's assets, and never Watch-level ones (internal only, per the design doc).
"""

from __future__ import annotations

from datetime import date, datetime
from typing import Any

from surveillance_mcp import db

OPEN_ISSUE_STATUSES = ("watch", "advisory", "urgent")
USER_VISIBLE_STATUSES = ("advisory", "urgent", "confirmed", "not_affected", "expired", "debunked")
ALL_ISSUE_STATUSES = ("watch", *USER_VISIBLE_STATUSES)
CONFIDENCE_AT_LEAST = {
    "certain": ("certain",),
    "firm": ("certain", "firm"),
    "tentative": ("certain", "firm", "tentative"),
}

# Priority order from the design doc: KEV first, then EPSS percentile, then CVSS.
_PRIORITY_ORDER = "kev DESC, epss_percentile DESC NULLS LAST, cvss_score DESC NULLS LAST, m.cve_id"

_MATCH_COLUMNS = """
    m.cve_id, m.confidence, m.reason, m.priority, m.matched_at, m.org_uuid,
    s.id AS service_id, s.asset_id, s.workspace, s.host, s.port, s.protocol,
    s.vendor, s.product, s.version, s.internet_facing,
    c.cvss_score, c.severity, e.percentile AS epss_percentile,
    (k.cve_id IS NOT NULL) AS kev
"""
_MATCH_FROM = """
    FROM intel_match m
    JOIN asset_services s ON s.id = m.service_id
    LEFT JOIN intel_cve c ON c.cve_id = m.cve_id
    LEFT JOIN intel_epss e ON e.cve_id = m.cve_id
    LEFT JOIN intel_kev k ON k.cve_id = m.cve_id
"""


def _row(record: Any) -> dict[str, Any]:
    out = {}
    for key, value in dict(record).items():
        if isinstance(value, (datetime, date)):
            value = value.isoformat()
        elif value is not None and type(value).__name__ == "Decimal":
            value = float(value)
        out[key] = value
    return out


def visible_statuses(scoped: bool) -> tuple[str, ...]:
    return USER_VISIBLE_STATUSES if scoped else ALL_ISSUE_STATUSES


async def asset_exposure(asset_id: int, org: str | None) -> dict[str, Any]:
    pool = await db.get_pool()
    matches = await pool.fetch(
        f"""
        SELECT {_MATCH_COLUMNS} {_MATCH_FROM}
        WHERE s.asset_id = $1 AND ($2::text IS NULL OR m.org_uuid = $2)
        ORDER BY {_PRIORITY_ORDER}
        """,
        asset_id,
        org,
    )
    statuses = [s for s in visible_statuses(org is not None) if s in OPEN_ISSUE_STATUSES]
    issues = await pool.fetch(
        """
        SELECT i.id AS issue_id, i.vendor, i.product, i.title, i.status, i.signal_score,
               i.cve_id, x.service_id, x.match_basis, x.internet_facing
        FROM intel_issue_exposure x
        JOIN intel_issue i ON i.id = x.issue_id
        WHERE x.asset_id = $1 AND ($2::text IS NULL OR x.org_uuid = $2)
          AND i.status = ANY($3::text[])
        ORDER BY i.signal_score DESC, i.id
        """,
        asset_id,
        org,
        statuses,
    )
    return {
        "asset_id": asset_id,
        "cve_matches": [_row(r) for r in matches],
        "emerging_issues": [_row(r) for r in issues],
    }


async def query_exposure(
    org: str | None,
    *,
    kev: bool | None = None,
    min_epss: float | None = None,
    min_cvss: float | None = None,
    internet_facing: bool | None = None,
    product: str | None = None,
    workspace: str | None = None,
    min_confidence: str = "firm",
    limit: int = 100,
) -> list[dict[str, Any]]:
    allowed = CONFIDENCE_AT_LEAST[min_confidence]
    pool = await db.get_pool()
    rows = await pool.fetch(
        f"""
        SELECT * FROM (
            SELECT {_MATCH_COLUMNS} {_MATCH_FROM}
            WHERE ($1::text IS NULL OR m.org_uuid = $1)
              AND ($2::text IS NULL OR s.product = lower($2))
              AND ($3::text IS NULL OR s.workspace = $3)
              AND ($4::boolean IS NULL OR s.internet_facing = $4)
              AND ($5::numeric IS NULL OR c.cvss_score >= $5)
              AND ($6::numeric IS NULL OR e.percentile >= $6)
              AND m.confidence = ANY($9::text[])
        ) m
        WHERE ($7::boolean IS NULL OR m.kev = $7)
        ORDER BY {_PRIORITY_ORDER}
        LIMIT $8
        """,
        org,
        product,
        workspace,
        internet_facing,
        min_cvss,
        min_epss,
        kev,
        limit,
        list(allowed),
    )
    return [_row(r) for r in rows]


async def assets_affected_by_cve(cve_id: str, org: str | None) -> list[dict[str, Any]]:
    pool = await db.get_pool()
    rows = await pool.fetch(
        f"""
        SELECT {_MATCH_COLUMNS} {_MATCH_FROM}
        WHERE m.cve_id = upper($1) AND ($2::text IS NULL OR m.org_uuid = $2)
        ORDER BY s.internet_facing DESC NULLS LAST, s.asset_id, s.port
        """,
        cve_id,
        org,
    )
    return [_row(r) for r in rows]


async def assets_affected_by_issue(issue_id: int, org: str | None) -> list[dict[str, Any]]:
    pool = await db.get_pool()
    rows = await pool.fetch(
        """
        SELECT x.issue_id, x.org_uuid, x.match_basis, x.internet_facing,
               s.id AS service_id, s.asset_id, s.workspace, s.host, s.port, s.protocol,
               s.vendor, s.product, s.version
        FROM intel_issue_exposure x
        JOIN intel_issue i ON i.id = x.issue_id
        JOIN asset_services s ON s.id = x.service_id
        WHERE x.issue_id = $1 AND ($2::text IS NULL OR x.org_uuid = $2)
          AND i.status = ANY($3::text[])
        ORDER BY x.internet_facing DESC NULLS LAST, s.asset_id, s.port
        """,
        issue_id,
        org,
        list(visible_statuses(org is not None)),
    )
    return [_row(r) for r in rows]


async def list_emerging_issues(
    org: str | None,
    *,
    status: str | None = None,
    product: str | None = None,
    since: datetime | None = None,
    issue_id: int | None = None,
    limit: int = 100,
) -> list[dict[str, Any]]:
    pool = await db.get_pool()
    rows = await pool.fetch(
        """
        SELECT i.id AS issue_id, i.vendor, i.product, i.title, i.summary, i.status,
               i.signal_score, i.exploited_in_wild, i.first_seen_at, i.last_signal_at,
               i.cve_id,
               (SELECT count(DISTINCT sg.source_id)
                  FROM intel_issue_signal isg JOIN intel_signal sg ON sg.id = isg.signal_id
                 WHERE isg.issue_id = i.id) AS source_count,
               (SELECT count(*) FROM intel_issue_exposure x
                 WHERE x.issue_id = i.id AND ($1::text IS NULL OR x.org_uuid = $1))
                 AS exposure_count
        FROM intel_issue i
        WHERE i.status = ANY($2::text[])
          AND ($3::text IS NULL OR i.status = $3)
          AND ($4::text IS NULL OR i.product = lower($4))
          AND ($5::timestamptz IS NULL OR i.last_signal_at >= $5)
          AND ($7::bigint IS NULL OR i.id = $7)
          AND ($1::text IS NULL OR EXISTS (
                SELECT 1 FROM intel_issue_exposure x
                 WHERE x.issue_id = i.id AND x.org_uuid = $1))
        ORDER BY i.signal_score DESC, i.last_signal_at DESC
        LIMIT $6
        """,
        org,
        list(visible_statuses(org is not None)),
        status,
        product,
        since,
        limit,
        issue_id,
    )
    return [_row(r) for r in rows]


async def get_emerging_issue(issue_id: int, org: str | None) -> dict[str, Any] | None:
    """The issue, its signal timeline and the org's exposure; None if not visible."""
    found = await list_emerging_issues(org, issue_id=issue_id, limit=1)
    if not found:
        return None
    issue = found[0]
    pool = await db.get_pool()
    signals = await pool.fetch(
        """
        SELECT sg.url, sg.published_at, sg.fetched_at, src.name AS source, src.tier,
               sg.extracted
        FROM intel_issue_signal isg
        JOIN intel_signal sg ON sg.id = isg.signal_id
        JOIN intel_source src ON src.id = sg.source_id
        WHERE isg.issue_id = $1
        ORDER BY coalesce(sg.published_at, sg.fetched_at)
        """,
        issue_id,
    )
    # raw_excerpt is deliberately not returned: it is untrusted page text.
    issue["signals"] = [_row(r) for r in signals]
    issue["exposure"] = await assets_affected_by_issue(issue_id, org)
    return issue
