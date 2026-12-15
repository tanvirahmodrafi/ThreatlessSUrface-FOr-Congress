"""Answers about vulnerabilities, written only from graph context.

The DEFAULT model (DEEP when the caller asks for a deep dive) gets the
structured context as JSON and must answer from it alone, citing sources as
[n]. The structured parts (attack path, exploit status, affected assets,
sources) are returned as they are, so the caller still gets them if the
model call fails.
"""

from __future__ import annotations

import json
from typing import Any, Literal

import structlog

from surveillance_mcp import cves
from surveillance_mcp.graph import context, search
from surveillance_mcp.llm import openrouter

log = structlog.get_logger(__name__)

MAX_CVES = 3

SYSTEM = (
    "You are a vulnerability analyst. Answer ONLY from the JSON context you are "
    "given; if something is not in it, say it is unknown. Cite the context's "
    "sources as [n] after each claim. Never invent CVE ids, versions, URLs or "
    "exploitation status. Write plain Markdown, concise."
)
AUDIENCE = {
    "analyst": "Audience: security analysts. Be technical: weakness, attack path, "
    "preconditions, affected versions, detection and remediation.",
    "exec": "Audience: executives. Five sentences at most: what it is, how bad, "
    "is it exploited, are we exposed, what to do. No jargon.",
}


async def _answer(question: str, payload: Any, audience: str, deep: bool, purpose: str):
    messages = [
        {"role": "system", "content": SYSTEM + " " + AUDIENCE[audience]},
        {
            "role": "user",
            "content": f"Question: {question}\n\nContext JSON:\n"
            + json.dumps(payload, default=str, ensure_ascii=False)[:60_000],
        },
    ]
    tier = "deep" if deep else "default"
    try:
        return await openrouter.call(tier, messages, purpose=purpose), None
    except Exception as exc:  # noqa: BLE001 - structured context is still returned
        log.warning("kg_answer_failed", error=str(exc))
        return None, f"answer unavailable: {exc}"


async def _context_for(cve_id: str, org: str | None) -> dict[str, Any] | None:
    ctx = await context.cve_context(cve_id, org)
    if ctx is None:
        await cves.load(cve_id)  # not stored yet: fetch from NVD and the CVE List
        ctx = await context.cve_context(cve_id, org)
    return ctx


async def explain_cve(
    cve_id: str,
    org: str | None,
    audience: Literal["analyst", "exec"] = "analyst",
    deep: bool = False,
) -> dict[str, Any] | None:
    cve_id = cves.normalize_id(cve_id)
    ctx = await _context_for(cve_id, org)
    if ctx is None:
        return None
    answer, error = await _answer(
        f"What is {cve_id}, how bad is it, is it exploited, and are we exposed?",
        context.llm_view(ctx),
        audience,
        deep,
        "kg_explain",
    )
    return {
        "cve_id": cve_id,
        "answer": answer,
        "answer_error": error,
        "attack_path": context.attack_path(ctx),
        "exploit_status": context.exploit_status(ctx),
        "affected_assets": ctx["your_assets"],
        "emerging_issues": ctx["emerging_issues"],
        "sources": ctx["sources"],
    }


def _shift_refs(node: Any, offset: int) -> Any:
    """Renumber every citation in a context by ``offset`` (several CVEs share
    one source list)."""
    if not offset:
        return node
    if isinstance(node, dict):
        out = {}
        for k, v in node.items():
            if k in ("ref", "cna_ref") and isinstance(v, int):
                out[k] = v + offset
            elif k == "n" and isinstance(v, str) and v.isdigit():
                out[k] = str(int(v) + offset)
            else:
                out[k] = _shift_refs(v, offset)
        return out
    if isinstance(node, list):
        return [_shift_refs(v, offset) for v in node]
    return node


async def search_knowledge(question: str, org: str | None, deep: bool = False) -> dict[str, Any]:
    """Free-text question: find entry nodes, gather their context, answer."""
    entries = await search.find_entries(question)
    cve_ids = [n.id for n in entries if n.type == "cve"][:MAX_CVES]
    contexts = [c for c in [await _context_for(c, org) for c in cve_ids] if c]
    others = [{"type": n.type, "id": n.id, "label": n.label} for n in entries if n.type != "cve"][
        :6
    ]
    if not contexts and not others:
        return {
            "answer": None,
            "answer_error": "nothing in the knowledge base matches",
            "entries": [],
            "sources": [],
        }

    # One numbering across every CVE's sources.
    sources: list[dict[str, str]] = []
    views = []
    for ctx in contexts:
        offset = len(sources)
        ctx = _shift_refs(ctx, offset)
        views.append(context.llm_view(ctx))
        sources += ctx["sources"]
    answer, error = await _answer(
        question, {"cves": views, "related_nodes": others}, "analyst", deep, "kg_search"
    )
    return {
        "answer": answer,
        "answer_error": error,
        "entries": [{"type": n.type, "id": n.id, "label": n.label} for n in entries],
        "cves": [
            {
                "cve_id": ctx["cve"]["cve_id"],
                "attack_path": context.attack_path(ctx),
                "exploit_status": context.exploit_status(ctx),
                "affected_assets": ctx["your_assets"],
            }
            for ctx in contexts
        ],
        "sources": sources,
    }
