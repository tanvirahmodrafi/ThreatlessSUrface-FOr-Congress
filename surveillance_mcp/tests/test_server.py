import pytest
from mcp import Client

from surveillance_mcp import db
from surveillance_mcp.server import mcp

EXPECTED_TOOLS = {
    "health",
    "match_service",
    "get_cve",
    "explain_cve",
    "assets_affected_by",
    "asset_exposure",
    "query_exposure",
    "list_emerging_issues",
    "get_emerging_issue",
    "ingest_services",
    "search_knowledge",
}


async def test_lists_all_tools():
    async with Client(mcp) as client:
        tools = (await client.list_tools()).tools
    assert {t.name for t in tools} == EXPECTED_TOOLS


async def test_tools_refuse_callers_without_credentials():
    # In-process calls carry no headers; outside stdio mode that is refused.
    async with Client(mcp) as client:
        result = await client.call_tool("query_exposure", {})
    assert result.is_error
    assert "missing credentials" in result.content[0].text


async def test_health_reports_down_without_database(monkeypatch):
    monkeypatch.setattr(db, "_pool", None)
    monkeypatch.setattr(
        db.settings, "database_url", type(db.settings.database_url)("postgresql://x@127.0.0.1:1/x")
    )
    async with Client(mcp) as client:
        result = await client.call_tool("health", {})
    assert not result.is_error
    assert result.structured_content["status"] == "down"
    assert result.structured_content["database"]["ok"] is False


@pytest.mark.parametrize("name", sorted(EXPECTED_TOOLS - {"ingest_services"}))
async def test_read_tools_are_marked_read_only(name):
    async with Client(mcp) as client:
        tools = {t.name: t for t in (await client.list_tools()).tools}
    assert tools[name].annotations.read_only_hint is True
