"""The MCP server: tool registrations only.

Each tool is a few lines: resolve the caller (``auth``), resolve the org it may
see, then call into ``exposure``, ``tango.ingest``, ``matching`` or
``early_warning``. Tools that return asset data never run without an org
decision: a scoped caller always gets their own org; only a super_admin may
pass ``org`` or omit it to span every org.

Imports are absolute so ``mcp dev src/surveillance_mcp/server.py`` can load this
file directly.
"""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any, Literal

from mcp.server.mcpserver import Context, MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp.types import ToolAnnotations
from pydantic import Field

from surveillance_mcp import __version__, auth, cves, db, exposure, pipeline
from surveillance_mcp.auth import AuthError, Caller
from surveillance_mcp.graph import answer as kg_answer
from surveillance_mcp.matching import cpe as cpe_mod
from surveillance_mcp.models import IssueStatus, ServiceRecord
from surveillance_mcp.tango import ingest

mcp = MCPServer(
    name="surveillance-mcp",
    version=__version__,
    instructions=(
        "Threat intelligence for Tango assets: known CVEs matched to each "
        "service and version, and early warnings about issues that have no CVE yet. "
        "Authenticate with a Tango API key (X-API-Key) or a Tango login token "
        "(Authorization: Bearer). Results are limited to your organization."
    ),
)

READ_ONLY = ToolAnnotations(readOnlyHint=True, openWorldHint=False)

Org = Annotated[
    str | None,
    Field(
        description=(
            "super_admin only: org name or UUID to query; omit to span every org. "
            "Everyone else is always limited to their own org."
        )
    ),
]
Limit = Annotated[int, Field(ge=1, le=500)]


async def _caller(ctx: Context) -> Caller:
    try:
        return await auth.caller_from_headers(ctx.headers)
    except AuthError as exc:
        raise ToolError(str(exc)) from exc


async def _org(ctx: Context, org: str | None) -> str | None:
    caller = await _caller(ctx)
    try:
        return await auth.resolve_org(caller, org)
    except AuthError as exc:
        raise ToolError(str(exc)) from exc


# --- Service ----------------------------------------------------------------


@mcp.tool(annotations=READ_ONLY)
async def health() -> dict[str, Any]:
    """Service health: database status, schema version, and the last sync time
    and last error of each feed."""
    return await db.health()


# --- Global intel (no org data) ----------------------------------------------


@mcp.tool(annotations=READ_ONLY)
async def match_service(
    ctx: Context,
    product: str,
    version: str,
    cpe: str | None = None,
    banner: str | None = None,
) -> list[dict[str, Any]]:
    """CVEs affecting a product at a version, with confidence (certain / firm /
    tentative), CVSS, EPSS, KEV flag, priority and the reason for each match.
    ``product`` is the name a scanner reports (e.g. "Apache HTTP Server",
    "PHP") or give ``cpe``; a banner helps spot distro builds and the host OS."""
    await _caller(ctx)
    service = ServiceRecord(port=0, product=product, version=version, cpe=cpe, banner=banner)
    if not cpe_mod.resolve(product, None, cpe):
        raise ToolError(f"unknown product: {product!r}; pass a CPE instead")
    return [m.model_dump() for m in await pipeline.match_one(service)]


@mcp.tool(annotations=READ_ONLY)
async def get_cve(ctx: Context, cve_id: str) -> dict[str, Any]:
    """Full CVE record: description, CVSS, affected version ranges (with any
    platform condition), EPSS, KEV, references and CWEs. A CVE not stored yet
    is fetched from NVD and the CVE List first."""
    await _caller(ctx)
    try:
        record = await cves.get_cve(cve_id)
    except ValueError as exc:
        raise ToolError(str(exc)) from exc
    if record is None:
        raise ToolError(f"{cve_id} not found in NVD or the CVE List")
    return record


# --- Knowledge graph (org-scoped: answers include your affected assets) -------


@mcp.tool(annotations=READ_ONLY)
async def explain_cve(
    ctx: Context,
    cve_id: str,
    audience: Literal["analyst", "exec"] = "analyst",
    deep: Annotated[bool, Field(description="use the DEEP model for a deep dive")] = False,
    org: Org = None,
) -> dict[str, Any]:
    """What a CVE does and how bad it is, written only from the knowledge graph
    with cited sources: the weakness -> attack pattern -> ATT&CK technique
    path, exploit status (KEV, PoCs, EPSS), and which of your assets have it."""
    scope = await _org(ctx, org)
    try:
        result = await kg_answer.explain_cve(cve_id, scope, audience, deep)
    except ValueError as exc:
        raise ToolError(str(exc)) from exc
    if result is None:
        raise ToolError(f"{cve_id} not found in NVD or the CVE List")
    return result


@mcp.tool(annotations=READ_ONLY)
async def search_knowledge(
    ctx: Context,
    question: str,
    deep: Annotated[bool, Field(description="use the DEEP model for a deep dive")] = False,
    org: Org = None,
) -> dict[str, Any]:
    """Ask a free-text question about vulnerabilities, weaknesses, attack
    techniques or your exposure (e.g. "what can CVE-2024-4577 do and which of
    my assets have it", "OS command injection in PHP"). Answers cite sources."""
    if not question.strip():
        raise ToolError("question is empty")
    return await kg_answer.search_knowledge(question[:2000], await _org(ctx, org), deep)


# --- Org-scoped --------------------------------------------------------------


@mcp.tool(annotations=READ_ONLY)
async def assets_affected_by(
    ctx: Context,
    cve_id: str | None = None,
    issue_id: int | None = None,
    org: Org = None,
) -> list[dict[str, Any]]:
    """Your assets and services affected by a CVE or an emerging issue, with
    confidence and internet-facing flag. Give exactly one of cve_id, issue_id."""
    if (cve_id is None) == (issue_id is None):
        raise ToolError("give exactly one of cve_id, issue_id")
    scope = await _org(ctx, org)
    if cve_id is not None:
        return await exposure.assets_affected_by_cve(cve_id, scope)
    return await exposure.assets_affected_by_issue(issue_id, scope)


@mcp.tool(annotations=READ_ONLY)
async def asset_exposure(ctx: Context, asset_id: int, org: Org = None) -> dict[str, Any]:
    """Every CVE match and open emerging issue for one asset."""
    return await exposure.asset_exposure(asset_id, await _org(ctx, org))


@mcp.tool(annotations=READ_ONLY)
async def query_exposure(
    ctx: Context,
    kev: bool | None = None,
    min_epss: Annotated[float | None, Field(ge=0, le=1)] = None,
    min_cvss: Annotated[float | None, Field(ge=0, le=10)] = None,
    internet_facing: bool | None = None,
    product: str | None = None,
    workspace: str | None = None,
    min_confidence: Annotated[
        Literal["certain", "firm", "tentative"],
        Field(description="lowest confidence to include; tentative is hidden by default"),
    ] = "firm",
    limit: Limit = 100,
    org: Org = None,
) -> list[dict[str, Any]]:
    """Matched findings across your assets, filtered and sorted by priority
    (KEV first, then EPSS percentile, then CVSS)."""
    return await exposure.query_exposure(
        await _org(ctx, org),
        kev=kev,
        min_epss=min_epss,
        min_cvss=min_cvss,
        internet_facing=internet_facing,
        product=product,
        workspace=workspace,
        min_confidence=min_confidence,
        limit=limit,
    )


@mcp.tool(annotations=READ_ONLY)
async def list_emerging_issues(
    ctx: Context,
    status: IssueStatus | None = None,
    product: str | None = None,
    since: Annotated[
        str | None, Field(description="ISO-8601 time; issues with a signal since then")
    ] = None,
    limit: Limit = 100,
    org: Org = None,
) -> list[dict[str, Any]]:
    """Emerging issues (no CVE yet, or just confirmed) that touch your assets,
    with score, source count and exposure count."""
    try:
        since_at = datetime.fromisoformat(since) if since else None
    except ValueError as exc:
        raise ToolError(f"since is not an ISO-8601 time: {since}") from exc
    return await exposure.list_emerging_issues(
        await _org(ctx, org), status=status, product=product, since=since_at, limit=limit
    )


@mcp.tool(annotations=READ_ONLY)
async def get_emerging_issue(ctx: Context, issue_id: int, org: Org = None) -> dict[str, Any]:
    """One emerging issue: timeline of signals, current status, linked CVE if
    any, and which of your assets it touches."""
    issue = await exposure.get_emerging_issue(issue_id, await _org(ctx, org))
    if issue is None:
        raise ToolError(f"issue {issue_id} not found")
    return issue


@mcp.tool(annotations=ToolAnnotations(readOnlyHint=False, idempotentHint=True))
async def ingest_services(
    ctx: Context, asset_id: int, services: list[ServiceRecord]
) -> dict[str, Any]:
    """Upsert the services seen on one Tango asset (e.g. Nmap results pushed
    after a scan) and match them against known CVEs. The asset's org and
    workspace come from Tango. Needs the analyst role or higher (an API key
    with scan or full permission)."""
    caller = await _caller(ctx)
    try:
        return await ingest.ingest_services(caller, asset_id, services)
    except AuthError as exc:
        raise ToolError(str(exc)) from exc
