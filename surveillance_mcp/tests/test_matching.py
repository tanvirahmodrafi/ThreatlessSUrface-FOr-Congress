"""Matching: versions, CPE resolution, scoring, and the full service -> CVE path
against saved Nmap output (as Tango stores it) and real NVD records."""

import json
from pathlib import Path

import pytest
from conftest import TANGO_FINDINGS_DDL, TEST_DATABASE_URL

from surveillance_mcp import db
from surveillance_mcp.matching import cpe, matcher, scoring, versions
from surveillance_mcp.models import ServiceRecord
from surveillance_mcp.sources import nvd, store
from surveillance_mcp.tango import client

FIXTURES = Path(__file__).parent / "fixtures"


# --- Versions -----------------------------------------------------------------


@pytest.mark.parametrize(
    ("a", "b", "expected"),
    [
        ("8.1.2", "8.1.29", -1),
        ("8.1", "8.1.0", 0),
        ("8.9p1", "9.3", -1),
        ("9.3p1", "9.3", 1),
        ("9.3p2", "9.3p1", 1),
        ("1.1.1k", "1.1.1", 1),
        ("1.1.1k", "1.1.1w", -1),
        ("2.0.0-rc1", "2.0.0", -1),
        ("2.4.49", "2.4.62", -1),
        ("10.3.39", "10.11.2", -1),
    ],
)
def test_compare(a, b, expected):
    assert versions.compare(a, b) == expected


@pytest.mark.parametrize(
    ("raw", "banner", "expected"),
    [
        ("8.9p1 Ubuntu 3ubuntu0.6", None, ("8.9p1", True)),
        ("8.1.2-1ubuntu2.14", None, ("8.1.2", True)),
        ("7.4.33-1+deb11u5", None, ("7.4.33", True)),
        ("2.4.6-99.el7.centos.1", None, ("2.4.6", True)),
        ("5.7.44-log", None, ("5.7.44", False)),
        ("10.3.39-MariaDB-0+deb10u1", None, ("10.3.39", True)),
        ("2.4.49", "Apache httpd 2.4.49 (Debian)", ("2.4.49", True)),
        ("2.0.0-rc1", None, ("2.0.0-rc1", False)),
        (None, None, (None, False)),
    ],
)
def test_upstream(raw, banner, expected):
    assert versions.upstream(raw, banner) == expected


def test_in_range_bounds():
    assert versions.in_range("8.1.2", "8.1.0", True, "8.1.29", False)
    assert not versions.in_range("8.1.29", "8.1.0", True, "8.1.29", False)
    assert versions.in_range("8.1.29", None, True, "8.1.29", True)
    assert not versions.in_range("8.0.9", "8.1.0", True, None, False)


# --- CPE ----------------------------------------------------------------------


def test_cpe_conversion():
    assert cpe.to_cpe23("cpe:/a:php:php:8.1.2") == "cpe:2.3:a:php:php:8.1.2:*:*:*:*:*:*:*"
    assert cpe.parse_cpe("cpe:/a:openbsd:openssh:8.9p1") == ("a", "openbsd", "openssh", "8.9p1")


def test_resolve():
    assert cpe.resolve("Apache httpd") == [cpe.Candidate("apache", "http_server")]
    assert cpe.resolve("Apache HTTP Server") == [cpe.Candidate("apache", "http_server")]
    assert cpe.resolve("Cloudflare") == [] and cpe.resolve("Apache") == []
    assert cpe.Candidate("", "jquery", "npm") in cpe.resolve("jQuery")
    assert cpe.resolve("Grafana")[0].via == "alias"
    assert cpe.resolve("Some Thing") == [cpe.Candidate("some_thing", "some_thing", via="name")]
    assert cpe.resolve("x", cpe="cpe:/a:php:php:8.1.2")[0] == cpe.Candidate("php", "php", via="cpe")


def test_priority_order():
    kev_internal = scoring.priority(5.0, 0.1, True, False)
    hot_internet = scoring.priority(10.0, 0.99, False, True)
    assert kev_internal > hot_internet
    # EPSS beats CVSS: a slightly higher EPSS wins over a much higher CVSS.
    assert scoring.priority(1.0, 0.51, False, None) > scoring.priority(10.0, 0.50, False, None)


def test_infer_os():
    assert matcher.infer_os("Apache httpd 2.4.49 (Win64) PHP/8.1.2") == "windows"
    assert matcher.infer_os("OpenSSH 8.9p1 Ubuntu Linux; protocol 2.0") == "linux"
    assert matcher.infer_os("nginx 1.24.0") is None


# --- Tango assets -> services ------------------------------------------------------


def assets():
    return json.loads((FIXTURES / "tango_assets_nmap.json").read_text())


def test_services_from_nmap_and_httpx():
    by_asset = {a["id"]: client.services_from_asset(a) for a in assets()}
    web1 = {s.port: s for s in by_asset[101]}
    assert set(web1) == {22, 80}  # 8443 is filtered, not open
    assert web1[22].product == "OpenSSH" and web1[22].version == "8.9p1 Ubuntu 3ubuntu0.6"
    win = {s.product: s for s in by_asset[103]}
    assert set(win) == {"Apache httpd", "PHP"}  # Cloudflare and HTTP/3 skipped
    assert "Win64" in win["PHP"].banner  # inherited from Nmap on 443


def test_internet_facing():
    assert client.internet_facing("203.0.113.10") is False  # documentation range
    assert client.internet_facing("8.8.8.8") is True
    assert client.internet_facing("10.0.0.5") is False
    assert client.internet_facing("") is None


# --- End to end (database) ----------------------------------------------------

needs_db = pytest.mark.skipif(
    not TEST_DATABASE_URL, reason="set TEST_DATABASE_URL to a throwaway database"
)


@pytest.fixture
async def matched():
    await db.close()
    pool = await db.get_pool()
    await pool.execute("DROP SCHEMA IF EXISTS intel CASCADE")
    await pool.execute(
        "DROP TABLE IF EXISTS public.vulnerabilities, public.assets; " + TANGO_FINDINGS_DDL
    )
    await db.migrate()
    for cve in ("CVE-2024-4577", "CVE-2021-41773", "CVE-2023-38408"):
        raw = json.loads((FIXTURES / f"nvd_{cve}.json").read_text())
        await store.upsert_cves([nvd.parse(raw["vulnerabilities"][0])])
    await pool.execute(
        "INSERT INTO intel_kev (cve_id, date_added) VALUES ('CVE-2021-41773', '2021-11-03')"
    )
    for asset in assets():
        for s in client.services_from_asset(asset):
            await pool.execute(
                """
                INSERT INTO asset_services (asset_id, workspace, org_uuid, host, port, protocol,
                    service_name, product, version, banner, internet_facing)
                VALUES ($1, $2, $3, $4, $5, $6, $7, lower($8), $9, $10, $11)
                """,
                asset["id"],
                asset["workspace"],
                asset["org_uuid"],
                asset["asset_value"],
                s.port,
                s.protocol,
                s.service_name,
                s.product,
                s.version,
                s.banner,
                client.internet_facing(asset["host_ip"]),
            )
    await matcher.match_and_store()
    rows = await pool.fetch(
        """
        SELECT s.asset_id, s.port, s.product, m.cve_id, m.confidence, m.reason, m.priority
        FROM intel_match m JOIN asset_services s ON s.id = m.service_id
        """
    )
    yield {(r["asset_id"], r["product"], r["cve_id"]): r for r in rows}, pool
    await db.close()


@needs_db
async def test_in_range_exact_version_is_certain(matched):
    found, _ = matched
    hit = found[(101, "apache httpd", "CVE-2021-41773")]
    assert hit["confidence"] == "certain"
    assert "2.4.49" in hit["reason"]
    assert float(hit["priority"]) >= 1000  # KEV listed first


@needs_db
async def test_out_of_range_is_not_matched(matched):
    found, _ = matched
    assert (102, "apache httpd", "CVE-2021-41773") not in found  # 2.4.62
    assert (102, "openssh", "CVE-2023-38408") not in found  # 9.6p1 > 9.3p1


@needs_db
async def test_distro_build_is_firm(matched):
    found, _ = matched
    hit = found[(101, "openssh", "CVE-2023-38408")]  # 8.9p1 Ubuntu: Ubuntu backports
    assert hit["confidence"] == "firm"
    assert "backported" in hit["reason"]


@needs_db
async def test_platform_condition_uses_the_host_os(matched):
    found, _ = matched
    # PHP 8.1.2 on a host whose 443 banner says Win64: CVE-2024-4577 applies.
    assert found[(103, "php", "CVE-2024-4577")]["confidence"] == "certain"


@needs_db
async def test_platform_contradiction_and_unknown_os(matched):
    _, pool = matched
    linux = ServiceRecord(port=443, product="PHP", version="8.1.2", banner="Ubuntu Linux")
    assert await matcher.match_service(linux) == []
    unknown = ServiceRecord(port=443, product="PHP", version="8.1.2")
    (only,) = await matcher.match_service(unknown)
    assert only.cve_id == "CVE-2024-4577" and only.confidence == "firm"
    assert "host OS unknown" in only.reason


@needs_db
async def test_rematch_removes_stale_matches(matched):
    _, pool = matched
    await pool.execute(
        "UPDATE asset_services SET version = '2.4.62' WHERE asset_id = 101 AND port = 80"
    )
    await matcher.rematch_product("apache", "http_server")
    left = await pool.fetchval(
        """
        SELECT count(*) FROM intel_match m JOIN asset_services s ON s.id = m.service_id
        WHERE s.asset_id = 101 AND s.port = 80
        """
    )
    assert left == 0


@needs_db
async def test_unbounded_range_only_matches_unknown_versions(matched):
    _, pool = matched
    await pool.execute(
        """
        INSERT INTO intel_cve (cve_id, cvss_score) VALUES ('CVE-2007-0001', 5.0);
        INSERT INTO intel_cve_affected (cve_id, vendor, product, origin)
        VALUES ('CVE-2007-0001', 'apache', 'http_server', 'nvd');
        """
    )
    versioned = ServiceRecord(port=80, product="Apache httpd", version="2.4.62")
    assert "CVE-2007-0001" not in {m.cve_id for m in await matcher.match_service(versioned)}
    unversioned = ServiceRecord(port=80, product="Apache httpd")
    (hit,) = [m for m in await matcher.match_service(unversioned) if m.cve_id == "CVE-2007-0001"]
    assert hit.confidence == "tentative" and "every version" in hit.reason


@needs_db
async def test_query_exposure_hides_tentative_by_default(matched):
    from surveillance_mcp import exposure

    _, pool = matched
    await pool.execute("UPDATE intel_match SET confidence = 'tentative'")
    assert await exposure.query_exposure(None) == []
    assert await exposure.query_exposure(None, min_confidence="tentative")


@needs_db
async def test_changed_cve_rematches_only_its_product(matched):
    from surveillance_mcp import pipeline

    _, pool = matched
    store.drain_changed_products()
    await pool.execute("DELETE FROM intel_match")
    raw = json.loads((FIXTURES / "nvd_CVE-2021-41773.json").read_text())
    record = nvd.parse(raw["vulnerabilities"][0])
    record.description = "changed"  # new content, so the store writes it
    await store.upsert_cves([record])
    assert await pipeline.rematch_changed() >= 1
    products = {
        r["product"]
        for r in await pool.fetch(
            "SELECT DISTINCT s.product FROM intel_match m"
            " JOIN asset_services s ON s.id = m.service_id"
        )
    }
    assert products == {"apache httpd"}


# --- Findings in Tango -----------------------------------------------------------


@needs_db
async def test_findings_mirror_matches(matched, monkeypatch):
    from surveillance_mcp.tango import findings

    _, pool = matched
    await pool.execute("INSERT INTO public.assets (id, asset_type) VALUES (101, 'ip')")
    result = await findings.sync_findings()
    rows = {
        r["vuln_info"] + "@" + r["asset_value"]: r
        for r in await pool.fetch("SELECT * FROM public.vulnerabilities")
    }
    apache = rows["CVE-2021-41773@web1.acme.com"]
    assert apache["confidence"] == "certain" and apache["severity"] in ("critical", "high")
    assert apache["org_uuid"] == "org-a" and apache["workspace"] == "acme.com"
    assert apache["asset_type"] == "ip" and apache["finding_hash"].startswith("intel:")
    assert "kev" in json.loads(apache["tags"]) and "CISA KEV" in apache["vuln_desc"]
    assert rows["CVE-2023-38408@web1.acme.com"]["confidence"] == "firm"
    assert result["created"] == len(rows)
    linked = await pool.fetchval("SELECT count(vulnerability_id) FROM intel_match")
    assert linked == len(rows)

    # Re-sync updates in place, never duplicates.
    again = await findings.sync_findings()
    assert again["created"] == 0 and again["updated"] == len(rows)


@needs_db
async def test_findings_skip_tentative(matched):
    from surveillance_mcp.tango import findings

    _, pool = matched
    await pool.execute("UPDATE intel_match SET confidence = 'tentative'")
    await findings.sync_findings()
    assert await pool.fetchval("SELECT count(*) FROM public.vulnerabilities") == 0


@needs_db
async def test_vanished_match_removes_untriaged_keeps_triaged(matched):
    from surveillance_mcp.tango import findings

    _, pool = matched
    await findings.sync_findings()
    await pool.execute(
        "UPDATE public.vulnerabilities SET triage_status = 'accepted_risk'"
        " WHERE vuln_info = 'CVE-2023-38408'"
    )
    await pool.execute("DELETE FROM intel_match")
    result = await findings.sync_findings()
    assert result["kept_triaged"] == 1 and result["removed"] >= 1
    left = await pool.fetch("SELECT vuln_info, tags::text AS tags FROM public.vulnerabilities")
    assert [r["vuln_info"] for r in left] == ["CVE-2023-38408"]
    assert "no-longer-matched" in left[0]["tags"]


@needs_db
async def test_serious_matches_raise_one_alert_each(matched):
    from surveillance_mcp.tango import findings

    _, pool = matched
    await pool.execute("UPDATE asset_services SET internet_facing = true")
    first = await findings.raise_match_alerts()
    assert first >= 1
    assert await findings.raise_match_alerts() == 0  # never twice for one match
    level = await pool.fetchval(
        """
        SELECT a.level FROM intel_alert a JOIN intel_match m ON m.id = a.match_id
        WHERE m.cve_id = 'CVE-2021-41773' LIMIT 1
        """
    )
    assert level == "urgent"  # KEV-listed and internet-facing


@needs_db
async def test_match_alerts_are_grouped_per_host(matched, monkeypatch):
    import httpx
    import respx
    from pydantic import SecretStr

    from surveillance_mcp.config import settings
    from surveillance_mcp.early_warning import alerts
    from surveillance_mcp.tango import findings

    monkeypatch.setattr(settings, "tango_api_url", "http://tango.test")
    monkeypatch.setattr(settings, "tango_notify_key", SecretStr("svc"))
    _, pool = matched
    await pool.execute("UPDATE intel_cve SET cvss_score = 9.8")  # make every match serious
    raised = await findings.raise_match_alerts()
    hosts = await pool.fetchval(
        "SELECT count(DISTINCT s.host) FROM intel_alert a JOIN intel_match m ON m.id = a.match_id"
        " JOIN asset_services s ON s.id = m.service_id"
    )
    assert raised > hosts  # several alerts share a host

    with respx.mock:
        route = respx.post("http://tango.test/tango/api/notifications/ingest").mock(
            return_value=httpx.Response(201, json={"uuid": "n", "created": True})
        )
        assert await alerts.deliver_pending() == hosts
        assert route.call_count == hosts
        bodies = [json.loads(c.request.content) for c in route.calls]
    assert all(b["kind"] == "cve_match" for b in bodies)
    assert await pool.fetchval("SELECT count(*) FROM intel_alert WHERE sent_at IS NULL") == 0
