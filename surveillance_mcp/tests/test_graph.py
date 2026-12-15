"""Knowledge graph: MITRE parsing on real file slices, search, context, and the
plan's Phase 3 "Done when" (attack path, impact, exploit status and the
org's own assets, with sources, never another org's assets)."""

import json
from pathlib import Path

import httpx
import pytest
import respx
from conftest import TEST_DATABASE_URL
from pydantic import SecretStr

from surveillance_mcp import db
from surveillance_mcp.config import settings
from surveillance_mcp.graph import answer, context, mitre, search
from surveillance_mcp.llm import openrouter
from surveillance_mcp.sources import nvd, store

FIX = Path(__file__).parent / "fixtures"
MITRE = FIX / "mitre"


# --- Parsing ----------------------------------------------------------------------


def test_parse_cwe_real_slice():
    rows = {r[0]: r for r in mitre.parse_cwe((MITRE / "cwe_sample.xml").read_bytes())}
    assert rows["CWE-78"][1].startswith("Improper Neutralization of Special Elements")
    assert rows["CWE-78"][2]  # description


def test_parse_capec_real_slice():
    nodes, weak, attack = mitre.parse_capec((MITRE / "capec_sample.xml").read_bytes())
    assert ("CAPEC-88", "OS Command Injection") in {n[:2] for n in nodes}
    assert ("CWE-78", "CAPEC-88") in weak
    assert ("CAPEC-1", "T1574.010") in attack


def test_parse_attack_real_slice():
    rows = {
        r[0]: r for r in mitre.parse_attack(json.loads((MITRE / "attack_sample.json").read_text()))
    }
    assert rows["T1190"][1] == "Exploit Public-Facing Application"
    assert rows["T1059.004"][2] == "execution"


def test_ids_in_question():
    assert search.ids_in("what can cve-2024-4577 do, see CWE-78 and T1059.004") == [
        ("cve", "CVE-2024-4577"),
        ("cwe", "CWE-78"),
        ("attack", "T1059.004"),
    ]


def test_rank_fusion_prefers_agreement():
    a = [search.Node("cve", "X", "x"), search.Node("cve", "Y", "y")]
    b = [search.Node("cve", "Y", "y"), search.Node("cwe", "Z", "z")]
    assert [n.id for n in search.fuse(a, b)][0] == "Y"


# --- Database ---------------------------------------------------------------------

needs_db = pytest.mark.skipif(
    not TEST_DATABASE_URL, reason="set TEST_DATABASE_URL to a throwaway database"
)


async def _load_mitre(pool):
    await pool.copy_records_to_table(
        "intel_cwe",
        schema_name="intel",
        records=mitre.parse_cwe((MITRE / "cwe_sample.xml").read_bytes()),
        columns=["cwe_id", "name", "description"],
    )
    nodes, weak, attack = mitre.parse_capec((MITRE / "capec_sample.xml").read_bytes())
    await pool.copy_records_to_table(
        "intel_capec",
        schema_name="intel",
        records=nodes,
        columns=["capec_id", "name", "description", "likelihood", "severity"],
    )
    await mitre._replace_edges("exploited_by", "cwe", "capec", weak)
    await mitre._replace_edges("maps_to", "capec", "attack", attack)
    await pool.copy_records_to_table(
        "intel_attack_technique",
        schema_name="intel",
        records=mitre.parse_attack(json.loads((MITRE / "attack_sample.json").read_text())),
        columns=["technique_id", "name", "tactic"],
    )


@pytest.fixture
async def graph_db(monkeypatch):
    monkeypatch.setattr(settings, "openrouter_api_key", SecretStr("test-key"))
    await db.close()
    pool = await db.get_pool()
    await pool.execute("DROP SCHEMA IF EXISTS intel CASCADE")
    await db.migrate()
    raw = json.loads((FIX / "nvd_CVE-2024-4577.json").read_text())
    await store.upsert_cves([nvd.parse(raw["vulnerabilities"][0])])
    await pool.execute(
        """
        INSERT INTO intel_kev (cve_id, date_added, ransomware_use)
        VALUES ('CVE-2024-4577', '2024-06-12', true);
        INSERT INTO intel_epss (cve_id, score, percentile, score_date)
        VALUES ('CVE-2024-4577', 0.94, 0.999, '2026-12-03');
        INSERT INTO intel_reference (cve_id, url, kind)
        VALUES ('CVE-2024-4577', 'https://github.com/watchtowrlabs/CVE-2024-4577', 'poc')
        ON CONFLICT (cve_id, url) DO UPDATE SET kind = 'poc';
        INSERT INTO asset_services (asset_id, workspace, org_uuid, host, port, product,
                                    version, internet_facing)
        VALUES (1, 'a.com', 'org-a', 'win.a.com', 443, 'php', '8.1.2', true),
               (2, 'b.com', 'org-b', 'secret.b.com', 443, 'php', '8.3.6', true);
        INSERT INTO intel_match (org_uuid, service_id, cve_id, confidence)
        SELECT org_uuid, id, 'CVE-2024-4577', 'certain' FROM asset_services;
        """
    )
    await _load_mitre(pool)
    yield pool
    await db.close()


def _reply(text: str) -> httpx.Response:
    return httpx.Response(
        200,
        json={
            "choices": [{"message": {"content": text}}],
            "usage": {"prompt_tokens": 900, "completion_tokens": 80, "cost": 0.002},
        },
    )


@needs_db
async def test_cve_context_walks_the_graph(graph_db):
    ctx = await context.cve_context("CVE-2024-4577", "org-a")
    path = context.attack_path(ctx)
    assert any(p.get("capec") == "CAPEC-88 OS Command Injection" for p in path)
    assert all(p["cwe"].startswith("CWE-78") for p in path)
    status = context.exploit_status(ctx)
    assert status["known_exploited"] and status["public_exploit_or_poc"]
    assert {a["org_uuid"] for a in ctx["your_assets"]} == {"org-a"}
    urls = {s["url"] for s in ctx["sources"]}
    assert "https://nvd.nist.gov/vuln/detail/CVE-2024-4577" in urls
    assert "https://cwe.mitre.org/data/definitions/78.html" in urls
    assert "https://capec.mitre.org/data/definitions/88.html" in urls


@needs_db
async def test_attack_technique_hop(graph_db):
    await graph_db.execute(
        "INSERT INTO intel_edge (from_type, from_id, rel, to_type, to_id, origin)"
        " VALUES ('cve', 'CVE-2024-4577', 'has_weakness', 'cwe', 'CWE-276', 'test');"
        "INSERT INTO intel_cwe (cwe_id, name) VALUES ('CWE-276', 'Incorrect Default Permissions')"
    )
    ctx = await context.cve_context("CVE-2024-4577", "org-a")
    techniques = [t for p in context.attack_path(ctx) for t in p.get("attack", [])]
    assert "T1574.010 Services File Permissions Weakness" in techniques


@needs_db
@respx.mock
async def test_done_when_question_answers_with_own_assets_only(graph_db):
    route = respx.post(openrouter.API_URL).mock(
        return_value=_reply("PHP-CGI argument injection lets attackers run commands [1].")
    )
    out = await answer.search_knowledge(
        "what can CVE-2024-4577 do and which of my assets have it", "org-a"
    )
    assert out["answer"].startswith("PHP-CGI argument injection")
    (cve,) = out["cves"]
    assert cve["cve_id"] == "CVE-2024-4577"
    assert any("CAPEC-88" in p.get("capec", "") for p in cve["attack_path"])
    assert cve["exploit_status"]["known_exploited"] is True
    assert [a["host"] for a in cve["affected_assets"]] == ["win.a.com"]
    assert out["sources"] and all(s["url"].startswith("https://") for s in out["sources"])

    sent = route.calls[0].request.content.decode()
    assert "win.a.com" not in sent and "secret.b.com" not in sent  # no hostnames to the LLM
    assert "php 8.1.2" in sent and "8.3.6" not in sent  # own org's products only


@needs_db
@respx.mock
async def test_explain_cve_survives_a_failing_model(graph_db):
    respx.post(openrouter.API_URL).mock(
        return_value=httpx.Response(400, json={"error": {"message": "model not found"}})
    )
    out = await answer.explain_cve("CVE-2024-4577", "org-b", "exec")
    assert out["answer"] is None and "model not found" in out["answer_error"]
    assert [a["host"] for a in out["affected_assets"]] == ["secret.b.com"]
    assert out["attack_path"] and out["sources"]


@needs_db
async def test_fulltext_finds_nodes_without_ids(graph_db):
    nodes = await search.find_entries("OS command injection")
    types = {(n.type, n.id) for n in nodes}
    assert ("capec", "CAPEC-88") in types or ("cwe", "CWE-78") in types


@needs_db
@respx.mock
async def test_semantic_search_when_pgvector_is_installed(graph_db):
    if not await search.vector_enabled():
        pytest.skip("pgvector is not installed in the test database")

    def fake_embeddings(request):
        texts = json.loads(request.content)["input"]
        vectors = [[1.0 if "PHP" in t else 0.0] + [0.0] * 1023 for t in texts]
        data = [{"index": i, "embedding": v} for i, v in enumerate(vectors)]
        return httpx.Response(200, json={"data": data, "usage": {"cost": 0.0}})

    respx.post(openrouter.EMBED_URL).mock(side_effect=fake_embeddings)
    assert await search.refresh_embeddings() >= 1
    assert await search.refresh_embeddings() == 0  # unchanged text is not re-embedded
    nodes = await search._semantic("PHP bug", 3)
    assert nodes[0].id == "CVE-2024-4577"
