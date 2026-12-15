"""Finding entry nodes for a question: exact ids first, then text search.

Text search always uses PostgreSQL full-text search (generated tsvector
columns, migration 008). Where pgvector is installed it also runs semantic
search over embeddings and merges both rankings (reciprocal rank fusion), so
the service behaves the same on a PostgreSQL without pgvector, only with
keyword rather than meaning-based recall.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

import structlog

from surveillance_mcp import db
from surveillance_mcp.config import settings
from surveillance_mcp.llm import openrouter

log = structlog.get_logger(__name__)

ID_PATTERNS = {
    "cve": re.compile(r"\bCVE-\d{4}-\d{4,}\b", re.IGNORECASE),
    "cwe": re.compile(r"\bCWE-\d+\b", re.IGNORECASE),
    "capec": re.compile(r"\bCAPEC-\d+\b", re.IGNORECASE),
    "attack": re.compile(r"\bT\d{4}(?:\.\d{3})?\b"),
}
# node type -> (table, id column, text expression to embed)
NODE_TABLES = {
    "cve": ("intel_cve", "cve_id", "coalesce(title, '') || ' ' || coalesce(description, '')"),
    "cwe": ("intel_cwe", "cwe_id", "name || ' ' || coalesce(description, '')"),
    "capec": ("intel_capec", "capec_id", "name || ' ' || coalesce(description, '')"),
    "attack": ("intel_attack_technique", "technique_id", "name || ' ' || coalesce(tactic, '')"),
}
EMBED_BATCH = 64


@dataclass(frozen=True)
class Node:
    type: str
    id: str
    label: str
    score: float = 1.0


def ids_in(text: str) -> list[tuple[str, str]]:
    found = []
    for node_type, pattern in ID_PATTERNS.items():
        for m in pattern.findall(text):
            found.append((node_type, m.upper()))
    return list(dict.fromkeys(found))


async def vector_enabled() -> bool:
    pool = await db.get_pool()
    return bool(await pool.fetchval("SELECT to_regclass('intel.intel_embedding') IS NOT NULL"))


async def _exact(ids: list[tuple[str, str]]) -> list[Node]:
    pool = await db.get_pool()
    out = []
    for node_type, node_id in ids:
        table, col, _ = NODE_TABLES[node_type]
        label_col = "coalesce(title, cve_id)" if node_type == "cve" else "name"
        label = await pool.fetchval(f"SELECT {label_col} FROM {table} WHERE {col} = $1", node_id)
        out.append(Node(node_type, node_id, label or node_id, 10.0))
    return out


async def _fulltext(question: str, limit: int) -> list[Node]:
    pool = await db.get_pool()
    parts = []
    for node_type, (table, col, _) in NODE_TABLES.items():
        label = "coalesce(title, cve_id)" if node_type == "cve" else "name"
        extra = "AND state = 'published'" if node_type == "cve" else ""
        parts.append(
            f"""(SELECT '{node_type}' AS type, {col} AS id, {label} AS label,
                       ts_rank(search_tsv, q) AS rank
                FROM {table}, websearch_to_tsquery('english', $1) q
                WHERE search_tsv @@ q {extra}
                ORDER BY rank DESC LIMIT $2)"""
        )
    rows = await pool.fetch(
        " UNION ALL ".join(parts) + " ORDER BY rank DESC LIMIT $2", question, limit
    )
    return [Node(r["type"], r["id"], r["label"], float(r["rank"])) for r in rows]


def _vector_literal(v: list[float]) -> str:
    return "[" + ",".join(f"{x:.6f}" for x in v) + "]"


async def _semantic(question: str, limit: int) -> list[Node]:
    (vector,) = await openrouter.embed([question], purpose="kg_query")
    pool = await db.get_pool()
    rows = await pool.fetch(
        """
        SELECT node_type, node_id, 1 - (embedding <=> $1::vector) AS similarity
        FROM intel_embedding ORDER BY embedding <=> $1::vector LIMIT $2
        """,
        _vector_literal(vector),
        limit,
    )
    return [Node(r["node_type"], r["node_id"], r["node_id"], float(r["similarity"])) for r in rows]


def fuse(*rankings: list[Node], k: int = 60) -> list[Node]:
    """Reciprocal rank fusion: robust to the two scores being on different scales."""
    scores: dict[tuple[str, str], float] = {}
    labels: dict[tuple[str, str], str] = {}
    for ranking in rankings:
        for rank, node in enumerate(ranking):
            key = (node.type, node.id)
            scores[key] = scores.get(key, 0) + 1 / (k + rank + 1)
            if node.label != node.id or key not in labels:
                labels[key] = node.label
    ordered = sorted(scores, key=scores.get, reverse=True)
    return [Node(t, i, labels[(t, i)], scores[(t, i)]) for t, i in ordered]


async def find_entries(question: str, limit: int = 8) -> list[Node]:
    """Entry nodes for a question: named ids, else full text (+ semantic)."""
    named = ids_in(question)
    if named:
        return await _exact(named)
    rankings = [await _fulltext(question, limit)]
    if await vector_enabled():
        try:
            rankings.append(await _semantic(question, limit))
        except Exception as exc:  # noqa: BLE001 - keyword results still answer
            log.warning("semantic_search_failed", error=str(exc))
    return fuse(*rankings)[:limit]


async def refresh_embeddings(limit: int = 2000) -> int:
    """Embed nodes that are new or whose text changed; no-op without pgvector."""
    if not await vector_enabled():
        return 0
    pool = await db.get_pool()
    pending: list[tuple[str, str, str, str]] = []
    for node_type, (table, col, text_expr) in NODE_TABLES.items():
        rows = await pool.fetch(
            f"""
            SELECT t.{col} AS id, {text_expr} AS text, md5({text_expr}) AS hash
            FROM {table} t
            LEFT JOIN intel_embedding e ON e.node_type = $1 AND e.node_id = t.{col}
            WHERE e.content_hash IS DISTINCT FROM md5({text_expr})
              AND length({text_expr}) > 20
            LIMIT $2
            """,
            node_type,
            limit - len(pending),
        )
        pending += [(node_type, r["id"], r["text"][:2000], r["hash"]) for r in rows]
        if len(pending) >= limit:
            break
    done = 0
    for i in range(0, len(pending), EMBED_BATCH):
        batch = pending[i : i + EMBED_BATCH]
        vectors = await openrouter.embed([b[2] for b in batch], purpose="kg_index")
        await pool.executemany(
            """
            INSERT INTO intel_embedding (node_type, node_id, model, content_hash, embedding)
            VALUES ($1, $2, $3, $4, $5::vector)
            ON CONFLICT (node_type, node_id) DO UPDATE SET model = EXCLUDED.model,
                content_hash = EXCLUDED.content_hash, embedding = EXCLUDED.embedding,
                updated_at = now()
            """,
            [
                (b[0], b[1], settings.intel_embedding_model, b[3], _vector_literal(v))
                for b, v in zip(batch, vectors, strict=True)
            ],
        )
        done += len(batch)
    return done
