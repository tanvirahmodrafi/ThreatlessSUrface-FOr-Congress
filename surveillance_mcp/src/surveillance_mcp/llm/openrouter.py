"""One entry point for LLM calls via OpenRouter's HTTP API.

The tier picks the model (INTEL_MODEL_FAST / DEFAULT / DEEP), so model choice,
token counting and the spending log live in one place. With a pydantic
``schema`` the call requests strict JSON output, validates it, and retries
once with the validation error. Every call is logged to ``intel_llm_call``
with OpenRouter's reported cost, and LLM_DAILY_BUDGET_USD caps the day's spend.

Never put secrets or customer data (hosts, IPs) in ``messages``: only product
names, versions and public page text belong in a prompt.
"""

from __future__ import annotations

import json
from typing import Any, Literal

import httpx
import structlog
from pydantic import BaseModel, ValidationError

from surveillance_mcp import db, http, usage
from surveillance_mcp.config import settings

log = structlog.get_logger(__name__)

API_URL = "https://openrouter.ai/api/v1/chat/completions"
MODELS_URL = "https://openrouter.ai/api/v1/models"

Tier = Literal["fast", "default", "deep"]


class LLMError(RuntimeError):
    pass


def model_for(tier: Tier) -> str:
    return {
        "fast": settings.intel_model_fast,
        "default": settings.intel_model_default,
        "deep": settings.intel_model_deep,
    }[tier]


def strict_schema(model: type[BaseModel]) -> dict[str, Any]:
    """Pydantic JSON schema made strict: every object closed, every field
    required (optional fields stay nullable), refs inlined."""
    schema = model.model_json_schema()
    defs = schema.pop("$defs", {})

    def fix(node: Any) -> Any:
        if isinstance(node, dict):
            if "$ref" in node:
                return fix(defs[node["$ref"].rsplit("/", 1)[-1]])
            node = {k: fix(v) for k, v in node.items() if k not in ("default", "title")}
            if node.get("type") == "object" and "properties" in node:
                node["additionalProperties"] = False
                node["required"] = list(node["properties"])
            return node
        if isinstance(node, list):
            return [fix(v) for v in node]
        return node

    return fix(schema)


async def _log(tier: str, model: str, purpose: str, usage_info: dict, ok: bool, error=None):
    cost = usage_info.get("cost")
    pool = await db.get_pool()
    await pool.execute(
        """
        INSERT INTO intel_llm_call (tier, model, purpose, prompt_tokens, completion_tokens,
                                    cost_usd, ok, error)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        """,
        tier,
        model,
        purpose,
        usage_info.get("prompt_tokens"),
        usage_info.get("completion_tokens"),
        cost,
        ok,
        (str(error)[:500] if error else None),
    )
    if cost:
        await usage.add("llm_usd", float(cost))


async def _complete(tier: Tier, messages: list[dict], body_extra: dict, purpose: str):
    key = settings.openrouter_api_key.get_secret_value()
    if not key:
        raise LLMError("OPENROUTER_API_KEY is not set")
    await usage.check("llm_usd", settings.llm_daily_budget_usd)
    model = model_for(tier)
    body = {
        "model": model,
        "messages": messages,
        "temperature": 0,
        "max_tokens": settings.llm_max_output_tokens,
        "usage": {"include": True},
        **body_extra,
    }
    try:
        response = await http.request(
            "POST",
            API_URL,
            json=body,
            headers={"Authorization": f"Bearer {key}", "X-Title": "surveillance-mcp"},
            timeout=120,
        )
    except httpx.HTTPStatusError as exc:
        # The response body says why (unknown model, no credit), never the key.
        detail = exc.response.text[:300]
        await _log(tier, model, purpose, {}, False, f"{exc.response.status_code}: {detail}")
        raise LLMError(f"OpenRouter {exc.response.status_code}: {detail}") from exc
    data = response.json()
    usage_info = data.get("usage") or {}
    if "error" in data or not data.get("choices"):
        await _log(tier, model, purpose, usage_info, False, data.get("error"))
        raise LLMError(f"OpenRouter error: {data.get('error')}")
    content = data["choices"][0]["message"].get("content") or ""
    return content, usage_info, model


async def call[T: BaseModel](
    tier: Tier,
    messages: list[dict[str, str]],
    schema: type[T] | None = None,
    *,
    purpose: str = "unspecified",
) -> str | T:
    """Send ``messages`` to the tier's model. With ``schema``, request JSON,
    validate it, retry once on invalid output, and return the parsed model."""
    if schema is None:
        content, usage_info, model = await _complete(tier, messages, {}, purpose)
        await _log(tier, model, purpose, usage_info, True)
        return content

    fmt = {
        "response_format": {
            "type": "json_schema",
            "json_schema": {
                "name": schema.__name__,
                "strict": True,
                "schema": strict_schema(schema),
            },
        }
    }
    attempt_messages = list(messages)
    for attempt in (1, 2):
        content, usage_info, model = await _complete(tier, attempt_messages, fmt, purpose)
        try:
            parsed = schema.model_validate_json(_strip_fences(content))
        except (ValidationError, ValueError) as exc:
            await _log(tier, model, purpose, usage_info, False, f"invalid output: {exc}")
            if attempt == 2:
                raise LLMError(f"invalid {schema.__name__} after retry") from exc
            attempt_messages = [
                *messages,
                {"role": "assistant", "content": content},
                {
                    "role": "user",
                    "content": "That was not valid JSON for the schema: "
                    f"{str(exc)[:400]}. Reply with only the corrected JSON.",
                },
            ]
            continue
        await _log(tier, model, purpose, usage_info, True)
        return parsed
    raise AssertionError("unreachable")  # pragma: no cover


def _strip_fences(text: str) -> str:
    text = text.strip()
    if text.startswith("```"):
        text = text.split("\n", 1)[1] if "\n" in text else ""
        text = text.rsplit("```", 1)[0]
    return text.strip()


async def check_models() -> dict[str, bool]:
    """Whether each tier's configured model exists on OpenRouter (startup check)."""
    response = await http.request("GET", MODELS_URL)
    known = {m["id"] for m in response.json().get("data", [])}
    result = {tier: model_for(tier) in known for tier in ("fast", "default", "deep")}
    for tier, ok in result.items():
        if not ok:
            log.warning("llm_model_unknown", tier=tier, model=model_for(tier))
    return result


EMBED_URL = "https://openrouter.ai/api/v1/embeddings"
EMBED_DIMS = 1024


async def embed(texts: list[str], *, purpose: str = "embed") -> list[list[float]]:
    """Embeddings for ``texts`` (INTEL_EMBEDDING_MODEL, 1024 dims), logged and
    budgeted like every other call."""
    key = settings.openrouter_api_key.get_secret_value()
    if not key:
        raise LLMError("OPENROUTER_API_KEY is not set")
    await usage.check("llm_usd", settings.llm_daily_budget_usd)
    model = settings.intel_embedding_model
    response = await http.request(
        "POST",
        EMBED_URL,
        json={"model": model, "input": texts},
        headers={"Authorization": f"Bearer {key}", "X-Title": "surveillance-mcp"},
        timeout=120,
    )
    data = response.json()
    await _log("embed", model, purpose, data.get("usage") or {}, True)
    vectors = [d["embedding"] for d in sorted(data["data"], key=lambda d: d["index"])]
    if any(len(v) != EMBED_DIMS for v in vectors):
        raise LLMError(f"{model} returned vectors that are not {EMBED_DIMS}-dimensional")
    return vectors


def as_json(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, default=str)
