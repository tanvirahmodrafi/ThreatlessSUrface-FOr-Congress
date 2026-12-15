"""The OpenRouter wrapper, with OpenRouter mocked (respx)."""

import json

import httpx
import pytest
import respx
from conftest import TEST_DATABASE_URL
from pydantic import BaseModel, SecretStr

from surveillance_mcp import db, usage
from surveillance_mcp.config import settings
from surveillance_mcp.llm import openrouter


class Verdict(BaseModel):
    product: str | None
    exploited: bool
    cves: list[str]


def test_strict_schema_closes_objects_and_requires_all():
    schema = openrouter.strict_schema(Verdict)
    assert schema["additionalProperties"] is False
    assert set(schema["required"]) == {"product", "exploited", "cves"}
    assert "default" not in json.dumps(schema)


def test_model_for_tiers(monkeypatch):
    monkeypatch.setattr(settings, "intel_model_fast", "x/fast")
    assert openrouter.model_for("fast") == "x/fast"


def reply(content: str, cost: float = 0.0001):
    return httpx.Response(
        200,
        json={
            "choices": [{"message": {"content": content}}],
            "usage": {"prompt_tokens": 100, "completion_tokens": 20, "cost": cost},
        },
    )


needs_db = pytest.mark.skipif(
    not TEST_DATABASE_URL, reason="set TEST_DATABASE_URL to a throwaway database"
)


@pytest.fixture
async def llm_db(monkeypatch):
    monkeypatch.setattr(settings, "openrouter_api_key", SecretStr("test-key"))
    monkeypatch.setattr(settings, "llm_daily_budget_usd", 1.0)
    await db.close()
    pool = await db.get_pool()
    await pool.execute("DROP SCHEMA IF EXISTS intel CASCADE")
    await db.migrate()
    yield pool
    await db.close()


@needs_db
@respx.mock
async def test_schema_call_parses_and_logs_cost(llm_db):
    route = respx.post(openrouter.API_URL).mock(
        return_value=reply('{"product": "PHP", "exploited": true, "cves": ["CVE-2024-4577"]}')
    )
    out = await openrouter.call("fast", [{"role": "user", "content": "x"}], Verdict, purpose="t")
    assert out.exploited and out.cves == ["CVE-2024-4577"]
    sent = json.loads(route.calls[0].request.content)
    assert sent["response_format"]["json_schema"]["strict"] is True
    assert route.calls[0].request.headers["authorization"] == "Bearer test-key"
    row = await llm_db.fetchrow("SELECT ok, prompt_tokens, cost_usd, purpose FROM intel_llm_call")
    assert row["ok"] and row["prompt_tokens"] == 100 and row["purpose"] == "t"
    assert await usage.used("llm_usd") == pytest.approx(0.0001)


@needs_db
@respx.mock
async def test_invalid_output_is_retried_once(llm_db):
    route = respx.post(openrouter.API_URL).mock(
        side_effect=[
            reply("not json at all"),
            reply('```json\n{"product": null, "exploited": false, "cves": []}\n```'),
        ]
    )
    out = await openrouter.call("fast", [{"role": "user", "content": "x"}], Verdict)
    assert out.product is None and route.call_count == 2
    retry_messages = json.loads(route.calls[1].request.content)["messages"]
    assert "not valid JSON" in retry_messages[-1]["content"]
    oks = [r["ok"] for r in await llm_db.fetch("SELECT ok FROM intel_llm_call ORDER BY id")]
    assert oks == [False, True]


@needs_db
@respx.mock
async def test_twice_invalid_raises(llm_db):
    respx.post(openrouter.API_URL).mock(return_value=reply('{"product": 1}'))
    with pytest.raises(openrouter.LLMError):
        await openrouter.call("fast", [{"role": "user", "content": "x"}], Verdict)


@needs_db
@respx.mock
async def test_daily_budget_blocks_calls(llm_db):
    route = respx.post(openrouter.API_URL).mock(return_value=reply("hi"))
    await usage.add("llm_usd", 1.0)
    with pytest.raises(usage.CapReached):
        await openrouter.call("fast", [{"role": "user", "content": "x"}])
    assert route.call_count == 0


@needs_db
@respx.mock
async def test_http_error_is_logged_with_reason(llm_db):
    respx.post(openrouter.API_URL).mock(
        return_value=httpx.Response(400, json={"error": {"message": "model not found"}})
    )
    with pytest.raises(openrouter.LLMError, match="model not found"):
        await openrouter.call("default", [{"role": "user", "content": "x"}])
    assert await llm_db.fetchval("SELECT ok FROM intel_llm_call") is False
