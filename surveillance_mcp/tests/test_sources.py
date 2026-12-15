"""Feed parsers against saved real responses, and the batched store."""

import json
from pathlib import Path

import pytest
from conftest import TEST_DATABASE_URL

from surveillance_mcp import cves, db
from surveillance_mcp.sources import cvelist, epss, github, kev, nvd, osv, store

FIXTURES = Path(__file__).parent / "fixtures"


def load(name: str):
    return json.loads((FIXTURES / name).read_text())


# --- NVD --------------------------------------------------------------------


def nvd_record():
    return nvd.parse(load("nvd_CVE-2024-4577.json")["vulnerabilities"][0])


def test_nvd_core_fields():
    r = nvd_record()
    assert r.cve_id == "CVE-2024-4577" and r.state == "published"
    assert r.cvss.score == 9.8 and r.cvss.version == "3.1" and r.cvss.severity == "critical"
    assert r.cwes == ["CWE-78"]
    assert r.published_at.year == 2024


def test_nvd_php_ranges_carry_the_windows_condition():
    php = [a for a in nvd_record().affected if a.product == "php"]
    assert {(a.version_start, a.version_end) for a in php} == {
        ("8.1.0", "8.1.29"),
        ("8.2.0", "8.2.20"),
        ("8.3.0", "8.3.8"),
    }
    assert all(a.start_inclusive and not a.end_inclusive for a in php)
    assert all(a.platform == "microsoft:windows" for a in php)
    assert all(a.cpe_prefix == "cpe:2.3:a:php:php" for a in php)


def test_nvd_exact_versions_and_no_platform_for_or_configs():
    fedora = [a for a in nvd_record().affected if a.product == "fedora"]
    assert {a.version_start for a in fedora} == {"39", "40"}
    assert all(a.version_start == a.version_end and a.end_inclusive for a in fedora)
    assert all(a.platform is None for a in fedora)


def test_nvd_reference_kinds():
    kinds = dict(nvd_record().references)
    assert (
        kinds[
            "https://arstechnica.com/security/2024/06/"
            "php-vulnerability-allows-attackers-to-run-malicious-code-on-windows-servers/"
        ]
        == "exploit"
    )


def test_split_cpe():
    assert nvd.split_cpe("cpe:2.3:a:php:php:8.1.2:*:*:*:*:*:*:*") == ("a", "php", "php", "8.1.2")
    assert nvd.split_cpe("cpe:/a:php:php:8.1.2") is None


# --- CVE List ----------------------------------------------------------------


def test_cvelist_cna_and_vulnrichment_ranges():
    r = cvelist.parse(load("cve5_CVE-2024-4577.json"))
    assert r.title == "Argument Injection in PHP-CGI" and r.cna == "php"
    cna = [a for a in r.affected if a.origin == "cna"]
    assert {(a.vendor, a.product) for a in cna} == {("php_group", "php")}
    # '8.1.*' lessThan '8.1.29' -> start 8.1 (inclusive), end 8.1.29 (exclusive)
    assert ("8.1", "8.1.29") in {(a.version_start, a.version_end) for a in cna}
    assert all(a.platform == "windows" and a.version_scheme == "semver" for a in cna)
    vr = [a for a in r.affected if a.origin == "vulnrichment"]
    assert {a.cpe_prefix for a in vr} == {"cpe:2.3:a:php_group:php"}
    assert r.cwes == ["CWE-78"] and r.cvss.score == 9.8


def test_cvelist_rejected_record_has_no_ranges():
    record = load("cve5_CVE-2024-4577.json")
    record["cveMetadata"]["state"] = "REJECTED"
    r = cvelist.parse(record)
    assert r.state == "rejected"
    assert all(a.origin != "cna" for a in r.affected)


def test_cvelist_version_start_normalization():
    assert cvelist._start("8.1.*") == "8.1"
    assert cvelist._start("0") is None
    assert cvelist._start("unspecified") is None


# --- KEV / EPSS / GitHub / OSV ----------------------------------------------


def test_kev_parse():
    rows = {r[0]: r for r in kev.parse(load("kev_sample.json"))}
    row = rows["CVE-2024-4577"]
    assert str(row[3]) == "2024-06-12" and row[5] is True  # ransomware: Known


def test_epss_parse():
    score_date, rows = epss.parse((FIXTURES / "epss_sample.csv").read_text())
    assert str(score_date) == "2026-12-03"
    by_id = {r[0]: r for r in rows}
    assert 0 <= by_id["CVE-2024-4577"][2] <= 1


def test_github_range_parse():
    assert github.parse_range(">= 2.13.0, < 2.15.0") == ("2.13.0", True, "2.15.0", False)
    assert github.parse_range("<= 1.2") == (None, True, "1.2", True)
    assert github.parse_range("= 1.0") == ("1.0", True, "1.0", True)
    assert github.parse_range("garbage") is None


def test_github_advisory_parse():
    r = github.parse(load("ghsa_CVE-2021-44228.json")[0])
    log4j = [a for a in r.affected if a.product == "org.apache.logging.log4j:log4j-core"]
    assert ("2.13.0", "2.15.0") in {(a.version_start, a.version_end) for a in log4j}
    assert all(a.ecosystem == "maven" and a.origin == "ghsa" for a in log4j)
    assert "CWE-502" in r.cwes


def test_osv_parse():
    vuln = load("osv_laravel_8.0.0.json")["vulns"][0]
    r = osv.parse(vuln)
    assert r.cve_id == "CVE-2021-21263"
    assert ("8.0.0", "8.22.1") in {(a.version_start, a.version_end) for a in r.affected}
    assert all(a.ecosystem == "packagist" for a in r.affected)


def test_osv_ranges_events():
    entry = {
        "ranges": [
            {
                "type": "ECOSYSTEM",
                "events": [
                    {"introduced": "0"},
                    {"fixed": "1.0"},
                    {"introduced": "2.0"},
                    {"last_affected": "2.5"},
                    {"introduced": "3.0"},
                ],
            }
        ]
    }
    assert osv._ranges(entry) == [(None, "1.0", False), ("2.0", "2.5", True), ("3.0", None, False)]


# --- Store (database) --------------------------------------------------------

needs_db = pytest.mark.skipif(
    not TEST_DATABASE_URL, reason="set TEST_DATABASE_URL to a throwaway database"
)


@pytest.fixture
async def fresh():
    await db.close()
    pool = await db.get_pool()
    await pool.execute("DROP SCHEMA IF EXISTS intel CASCADE")
    await db.migrate()
    yield pool
    await db.close()


@needs_db
async def test_store_merges_nvd_and_cvelist(fresh):
    cna = cvelist.parse(load("cve5_CVE-2024-4577.json"))
    cna.cvss.score = 7.0  # pretend the CNA scored it differently
    assert await store.upsert_cves([cna]) == 1
    assert await store.upsert_cves([nvd_record()]) == 1

    row = await fresh.fetchrow("SELECT * FROM intel_cve WHERE cve_id = 'CVE-2024-4577'")
    assert row["title"] == "Argument Injection in PHP-CGI"  # CNA owns the title
    assert float(row["cvss_score"]) == 9.8  # NVD owns CVSS
    origins = {
        r["origin"]
        for r in await fresh.fetch(
            "SELECT DISTINCT origin FROM intel_cve_affected WHERE cve_id = 'CVE-2024-4577'"
        )
    }
    assert origins == {"nvd", "cna", "vulnrichment"}

    # Same content again: skipped by hash. NVD re-sync replaces only NVD ranges.
    assert await store.upsert_cves([nvd_record()]) == 0
    changed = nvd_record()
    changed.affected = changed.affected[:1]
    assert await store.upsert_cves([changed]) == 1
    count = await fresh.fetchval(
        "SELECT count(*) FROM intel_cve_affected WHERE cve_id = 'CVE-2024-4577' AND origin='nvd'"
    )
    assert count == 1
    assert await fresh.fetchval(
        "SELECT count(*) FROM intel_cve_affected WHERE cve_id='CVE-2024-4577' AND origin='cna'"
    )


@needs_db
async def test_get_cve_read_shape(fresh):
    await store.upsert_cves([nvd_record()])
    await fresh.execute(
        "INSERT INTO intel_kev (cve_id, date_added) VALUES ('CVE-2024-4577', '2024-06-12')"
    )
    out = await cves.get_cve("cve-2024-4577", load_missing=False)
    assert out["cvss_score"] == 9.8 and out["kev"]["date_added"].startswith("2024-06-12")
    assert out["cwes"][0]["cwe_id"] == "CWE-78"
    assert out["references"][0]["kind"] == "exploit"
    assert await cves.get_cve("CVE-1999-0001", load_missing=False) is None
