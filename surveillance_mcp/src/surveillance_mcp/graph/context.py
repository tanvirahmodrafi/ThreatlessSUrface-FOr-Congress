"""A CVE's neighbourhood in the graph, as structured context.

Walks up to two hops: CVE -> CWE (weakness) -> CAPEC (attack pattern) ->
ATT&CK technique, plus the CVE's exploits/PoCs, KEV and EPSS, the products it
affects, related emerging issues, and the caller's own affected assets.

CVE -> product, product -> asset, CVE -> exploit and CVE -> KEV are read from
their own indexed tables (intel_cve_affected, intel_match, intel_reference,
intel_kev) rather than copied into intel_edge, so they are never stale.

``llm_view`` strips customer data: the LLM sees how many of the org's
services are affected and their products/versions, never hostnames or IPs
(guardrail "Customer data never goes into LLM prompts").
"""

from __future__ import annotations

from typing import Any

from surveillance_mcp import db
from surveillance_mcp.exposure import _row

MAX_PATTERNS_PER_WEAKNESS = 4


def _cwe_url(cwe_id: str) -> str:
    return f"https://cwe.mitre.org/data/definitions/{cwe_id.split('-')[1]}.html"


def _capec_url(capec_id: str) -> str:
    return f"https://capec.mitre.org/data/definitions/{capec_id.split('-')[1]}.html"


def _attack_url(technique_id: str) -> str:
    return "https://attack.mitre.org/techniques/" + technique_id.replace(".", "/") + "/"


async def cve_context(cve_id: str, org: str | None) -> dict[str, Any] | None:
    """Everything known about one CVE; ``org`` scopes the asset list (None =
    every org, super_admin only)."""
    pool = await db.get_pool()
    cve = await pool.fetchrow(
        """
        SELECT cve_id, title, description, state, published_at, cvss_version, cvss_score,
               cvss_vector, severity, cna
        FROM intel_cve WHERE cve_id = $1
        """,
        cve_id,
    )
    if cve is None:
        return None
    sources: list[dict[str, str]] = []

    def cite(label: str, url: str) -> int:
        for i, s in enumerate(sources, 1):
            if s["url"] == url:
                return i
        sources.append({"n": str(len(sources) + 1), "label": label, "url": url})
        return len(sources)

    record_ref = cite(f"NVD {cve_id}", f"https://nvd.nist.gov/vuln/detail/{cve_id}")
    cna_ref = cite(f"CVE record {cve_id}", f"https://www.cve.org/CVERecord?id={cve_id}")

    epss = await pool.fetchrow(
        "SELECT score, percentile, score_date FROM intel_epss WHERE cve_id = $1", cve_id
    )
    kev = await pool.fetchrow(
        "SELECT date_added, due_date, ransomware_use, required_action FROM intel_kev"
        " WHERE cve_id = $1",
        cve_id,
    )

    weaknesses = []
    for w in await pool.fetch(
        """
        SELECT DISTINCT e.to_id AS cwe_id, coalesce(c.name, e.to_id) AS name
        FROM intel_edge e LEFT JOIN intel_cwe c ON c.cwe_id = e.to_id
        WHERE e.from_type = 'cve' AND e.from_id = $1 AND e.rel = 'has_weakness'
        ORDER BY 1
        """,
        cve_id,
    ):
        patterns = []
        for p in await pool.fetch(
            """
            SELECT p.capec_id, p.name, p.likelihood, p.severity
            FROM intel_edge e JOIN intel_capec p ON p.capec_id = e.to_id
            WHERE e.from_type = 'cwe' AND e.from_id = $1 AND e.rel = 'exploited_by'
            ORDER BY array_position(ARRAY['Very High','High','Medium','Low','Very Low'],
                                    p.severity) NULLS LAST, p.capec_id
            LIMIT $2
            """,
            w["cwe_id"],
            MAX_PATTERNS_PER_WEAKNESS,
        ):
            techniques = [
                {
                    **_row(t),
                    "ref": cite(f"ATT&CK {t['technique_id']}", _attack_url(t["technique_id"])),
                }
                for t in await pool.fetch(
                    """
                    SELECT t.technique_id, t.name, t.tactic
                    FROM intel_edge e JOIN intel_attack_technique t ON t.technique_id = e.to_id
                    WHERE e.from_type = 'capec' AND e.from_id = $1 AND e.rel = 'maps_to'
                    ORDER BY t.technique_id
                    """,
                    p["capec_id"],
                )
            ]
            patterns.append(
                {
                    **_row(p),
                    "ref": cite(p["capec_id"], _capec_url(p["capec_id"])),
                    "techniques": techniques,
                }
            )
        weaknesses.append(
            {
                "cwe_id": w["cwe_id"],
                "name": w["name"],
                "ref": cite(w["cwe_id"], _cwe_url(w["cwe_id"])),
                "attack_patterns": patterns,
            }
        )

    exploits = [
        {"kind": r["kind"], "url": r["url"], "ref": cite(f"{r['kind']} reference", r["url"])}
        for r in await pool.fetch(
            "SELECT url, kind FROM intel_reference WHERE cve_id = $1 AND kind IN ('exploit', 'poc')"
            " ORDER BY kind, url LIMIT 8",
            cve_id,
        )
    ]
    products = [
        _row(r)
        for r in await pool.fetch(
            """
            SELECT vendor, product, ecosystem, platform,
                   string_agg(DISTINCT
                       concat_ws(' ', CASE WHEN version_start IS NULL THEN NULL
                                           ELSE (CASE WHEN start_inclusive THEN '>=' ELSE '>' END)
                                                || version_start END,
                                      CASE WHEN version_end IS NULL THEN NULL
                                           ELSE (CASE WHEN end_inclusive THEN '<=' ELSE '<' END)
                                                || version_end END), '; ') AS ranges
            FROM intel_cve_affected WHERE cve_id = $1
            GROUP BY vendor, product, ecosystem, platform ORDER BY vendor, product LIMIT 12
            """,
            cve_id,
        )
    ]
    assets = [
        _row(r)
        for r in await pool.fetch(
            """
            SELECT s.asset_id, s.workspace, s.host, s.port, s.product, s.version,
                   s.internet_facing, m.confidence, m.org_uuid, m.vulnerability_id
            FROM intel_match m JOIN asset_services s ON s.id = m.service_id
            WHERE m.cve_id = $1 AND ($2::text IS NULL OR m.org_uuid = $2)
            ORDER BY s.internet_facing DESC NULLS LAST, s.host, s.port
            """,
            cve_id,
            org,
        )
    ]
    issues = [
        _row(r)
        for r in await pool.fetch(
            """
            SELECT id AS issue_id, title, status, signal_score, first_seen_at
            FROM intel_issue WHERE cve_id = $1 OR $1 = ANY(cve_hints) ORDER BY first_seen_at
            """,
            cve_id,
        )
    ]
    if kev:
        cite(
            "CISA Known Exploited Vulnerabilities",
            "https://www.cisa.gov/known-exploited-vulnerabilities-catalog",
        )
    if epss:
        cite("FIRST EPSS", "https://www.first.org/epss/")

    return {
        "cve": {**_row(cve), "ref": record_ref, "cna_ref": cna_ref},
        "epss": _row(epss) if epss else None,
        "kev": _row(kev) if kev else None,
        "weaknesses": weaknesses,
        "exploits": exploits,
        "affected_products": products,
        "your_assets": assets,
        "emerging_issues": issues,
        "sources": sources,
    }


def attack_path(ctx: dict[str, Any]) -> list[dict[str, Any]]:
    """Flattened CVE -> CWE -> CAPEC -> ATT&CK chains for display."""
    paths = []
    for w in ctx["weaknesses"]:
        if not w["attack_patterns"]:
            paths.append({"cwe": f"{w['cwe_id']} {w['name']}"})
        for p in w["attack_patterns"]:
            paths.append(
                {
                    "cwe": f"{w['cwe_id']} {w['name']}",
                    "capec": f"{p['capec_id']} {p['name']}",
                    "attack": [f"{t['technique_id']} {t['name']}" for t in p["techniques"]],
                }
            )
    return paths


def exploit_status(ctx: dict[str, Any]) -> dict[str, Any]:
    kev = ctx["kev"]
    epss = ctx["epss"]
    return {
        "known_exploited": bool(kev),
        "kev_date_added": kev["date_added"] if kev else None,
        "ransomware_use": kev["ransomware_use"] if kev else None,
        "public_exploit_or_poc": bool(ctx["exploits"]),
        "epss_score": epss["score"] if epss else None,
        "epss_percentile": epss["percentile"] if epss else None,
    }


def llm_view(ctx: dict[str, Any]) -> dict[str, Any]:
    """The context with customer data reduced to counts and product/versions."""
    assets = ctx["your_assets"]
    view = {k: v for k, v in ctx.items() if k not in ("your_assets", "sources")}
    view["your_exposure"] = {
        "affected_services": len(assets),
        "internet_facing": sum(1 for a in assets if a.get("internet_facing")),
        "products": sorted({f"{a['product']} {a['version'] or ''}".strip() for a in assets}),
        "confidence": sorted({a["confidence"] for a in assets}),
    }
    view["sources"] = [{"n": s["n"], "label": s["label"]} for s in ctx["sources"]]
    return view
