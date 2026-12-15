"""MITRE CWE, CAPEC and ATT&CK (Enterprise) into the graph tables, weekly.

Nodes go to intel_cwe / intel_capec / intel_attack_technique. Edges go to
intel_edge with origin 'mitre':

    cwe   --exploited_by-->  capec     (CAPEC Related_Weaknesses)
    capec --maps_to------->  attack    (CAPEC Taxonomy_Mappings, ATTACK)

CVE -> CWE edges come from the CVE feeds. XML is parsed with defusedxml
(no external entities, no entity expansion), whatever the source.
"""

from __future__ import annotations

import hashlib
import io
import json
import zipfile
from typing import Any

import structlog
from defusedxml import ElementTree

from surveillance_mcp import db, http
from surveillance_mcp.sources import store

log = structlog.get_logger(__name__)

CWE_URL = "https://cwe.mitre.org/data/xml/cwec_latest.xml.zip"
CAPEC_URL = "https://capec.mitre.org/data/xml/capec_latest.xml"
ATTACK_URL = (
    "https://raw.githubusercontent.com/mitre-attack/attack-stix-data/master/"
    "enterprise-attack/enterprise-attack.json"
)


def _text(el: Any) -> str:
    return " ".join("".join(el.itertext()).split()) if el is not None else ""


# --- Parsing (pure) ---------------------------------------------------------


def parse_cwe(xml_bytes: bytes) -> list[tuple[str, str, str]]:
    root = ElementTree.fromstring(xml_bytes)
    out = []
    for w in root.iterfind(".//{*}Weakness"):
        if w.get("Status") == "Deprecated":
            continue
        out.append((f"CWE-{w.get('ID')}", w.get("Name", ""), _text(w.find("{*}Description"))))
    return out


def parse_capec(xml_bytes: bytes):
    """-> (nodes, cwe->capec edges, capec->attack edges)."""
    root = ElementTree.fromstring(xml_bytes)
    nodes, weak_edges, attack_edges = [], [], []
    for ap in root.iterfind(".//{*}Attack_Pattern"):
        if ap.get("Status") == "Deprecated":
            continue
        capec_id = f"CAPEC-{ap.get('ID')}"
        nodes.append(
            (
                capec_id,
                ap.get("Name", ""),
                _text(ap.find("{*}Description")),
                _text(ap.find("{*}Likelihood_Of_Attack")) or None,
                _text(ap.find("{*}Typical_Severity")) or None,
            )
        )
        for rw in ap.iterfind(".//{*}Related_Weakness"):
            weak_edges.append((f"CWE-{rw.get('CWE_ID')}", capec_id))
        for tm in ap.iterfind(".//{*}Taxonomy_Mapping"):
            if tm.get("Taxonomy_Name") == "ATTACK":
                entry = _text(tm.find("{*}Entry_ID"))
                if entry:
                    attack_edges.append((capec_id, "T" + entry.lstrip("T")))
    return nodes, weak_edges, attack_edges


def parse_attack(bundle: dict) -> list[tuple[str, str, str]]:
    out = []
    for obj in bundle.get("objects", []):
        if (
            obj.get("type") != "attack-pattern"
            or obj.get("revoked")
            or obj.get("x_mitre_deprecated")
        ):
            continue
        ext = next(
            (
                r
                for r in obj.get("external_references", [])
                if r.get("source_name") == "mitre-attack"
            ),
            None,
        )
        if not ext or not ext.get("external_id"):
            continue
        tactics = sorted({p["phase_name"] for p in obj.get("kill_chain_phases", [])})
        out.append((ext["external_id"], obj.get("name", ""), ", ".join(tactics)))
    return out


# --- Loading ------------------------------------------------------------------


async def _changed(source: str, payload: bytes) -> tuple[bool, str]:
    digest = hashlib.sha256(payload).hexdigest()
    return await store.get_cursor(source) != digest, digest


async def _replace(table: str, columns: list[str], rows: list[tuple]) -> None:
    pool = await db.get_pool()
    async with pool.acquire() as conn, conn.transaction():
        await conn.execute(f"DELETE FROM {table}")
        await conn.copy_records_to_table(
            table, schema_name=db.SCHEMA, records=rows, columns=columns
        )


async def _replace_edges(rel: str, from_type: str, to_type: str, pairs: list[tuple]) -> None:
    pool = await db.get_pool()
    rows = sorted({(from_type, a, rel, to_type, b, "mitre") for a, b in pairs})
    async with pool.acquire() as conn, conn.transaction():
        await conn.execute("DELETE FROM intel_edge WHERE origin = 'mitre' AND rel = $1", rel)
        await conn.copy_records_to_table(
            "intel_edge",
            schema_name=db.SCHEMA,
            records=rows,
            columns=["from_type", "from_id", "rel", "to_type", "to_id", "origin"],
        )


async def sync() -> dict[str, int]:
    """Load whichever of CWE, CAPEC, ATT&CK changed since the last run."""
    counts: dict[str, int] = {}
    try:
        blob = (await http.request("GET", CWE_URL)).content
        changed, digest = await _changed("mitre_cwe", blob)
        if changed:
            with zipfile.ZipFile(io.BytesIO(blob)) as z:
                rows = parse_cwe(z.read(z.namelist()[0]))
            await _replace("intel_cwe", ["cwe_id", "name", "description"], rows)
            await store.mark_success("mitre_cwe", digest)
            counts["cwe"] = len(rows)

        blob = (await http.request("GET", CAPEC_URL)).content
        changed, digest = await _changed("mitre_capec", blob)
        if changed:
            nodes, weak_edges, attack_edges = parse_capec(blob)
            await _replace(
                "intel_capec",
                ["capec_id", "name", "description", "likelihood", "severity"],
                nodes,
            )
            await _replace_edges("exploited_by", "cwe", "capec", weak_edges)
            await _replace_edges("maps_to", "capec", "attack", attack_edges)
            await store.mark_success("mitre_capec", digest)
            counts["capec"] = len(nodes)

        blob = (await http.request("GET", ATTACK_URL)).content
        changed, digest = await _changed("mitre_attack", blob)
        if changed:
            rows = parse_attack(json.loads(blob))
            await _replace("intel_attack_technique", ["technique_id", "name", "tactic"], rows)
            await store.mark_success("mitre_attack", digest)
            counts["attack"] = len(rows)
    except Exception as exc:
        await store.mark_error("mitre", exc)
        raise
    log.info("mitre_synced", **counts)
    return counts
