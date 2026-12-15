"""OSV: affected ranges for open-source packages (Packagist, npm, ...), on demand.

A query for one package stores, for every vulnerability with a CVE alias, its
ranges under origin ``osv``. Vulnerabilities without a CVE id are returned to
the caller but not stored (intel tables are keyed by CVE).
"""

from __future__ import annotations

from typing import Any

from surveillance_mcp import http
from surveillance_mcp.sources import store
from surveillance_mcp.sources.records import Affected, CveRecord, parse_time

QUERY_URL = "https://api.osv.dev/v1/query"


def _ranges(affected: dict) -> list[tuple[str | None, str | None, bool]]:
    """ECOSYSTEM/SEMVER range events -> (introduced, end, end_inclusive)."""
    out = []
    for rng in affected.get("ranges") or []:
        if rng.get("type") not in ("ECOSYSTEM", "SEMVER"):
            continue
        start: str | None = None
        for event in rng.get("events", []):
            if "introduced" in event:
                start = None if event["introduced"] in ("0", "") else event["introduced"]
            elif "fixed" in event:
                out.append((start, event["fixed"], False))
                start = "__closed__"
            elif "last_affected" in event:
                out.append((start, event["last_affected"], True))
                start = "__closed__"
        if start != "__closed__":
            out.append((start, None, False))
    return out


def parse(vuln: dict[str, Any]) -> CveRecord | None:
    cve_id = next((a for a in vuln.get("aliases", []) if a.startswith("CVE-")), None)
    if vuln.get("id", "").startswith("CVE-"):
        cve_id = vuln["id"]
    if not cve_id:
        return None
    affected = []
    for entry in vuln.get("affected") or []:
        pkg = entry.get("package") or {}
        if not pkg.get("name"):
            continue
        for start, end, end_inclusive in _ranges(entry):
            affected.append(
                Affected(
                    vendor="",
                    product=pkg["name"].lower(),
                    origin="osv",
                    version_start=start,
                    version_end=end,
                    end_inclusive=end_inclusive,
                    version_scheme="semver" if pkg.get("ecosystem") == "npm" else "generic",
                    ecosystem=(pkg.get("ecosystem") or "").lower() or None,
                )
            )
    return CveRecord(
        cve_id=cve_id,
        source="osv",
        title=vuln.get("summary"),
        description=vuln.get("details"),
        published_at=parse_time(vuln.get("published")),
        modified_at=parse_time(vuln.get("modified")),
        affected=affected,
        replaces_origins=("osv",),
        references=[(r["url"], "other") for r in vuln.get("references") or [] if r.get("url")],
    )


async def query_package(ecosystem: str, name: str, version: str | None = None) -> list[dict]:
    """OSV vulnerabilities for one package, optionally at one version; CVEs are stored."""
    body: dict[str, Any] = {"package": {"ecosystem": ecosystem, "name": name}}
    if version:
        body["version"] = version
    vulns: list[dict] = []
    while True:
        page = (await http.request("POST", QUERY_URL, json=body)).json()
        vulns += page.get("vulns", [])
        if not page.get("next_page_token"):
            break
        body["page_token"] = page["next_page_token"]
    await store.upsert_cves([r for r in (parse(v) for v in vulns) if r])
    return vulns
