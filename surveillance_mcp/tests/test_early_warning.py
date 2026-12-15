"""Early warning: trust tiers, and the plan's "Done when" replay.

The replay feeds the search results Exa returned for June 5-9, 2024 (PHP-CGI,
CVE-2024-4577, published by NVD on June 9) through the pipeline day by day,
with the FAST model's real extractions recorded beforehand, and checks that an
exposed Windows PHP host gets an Advisory before the CVE was published.
"""

import json
from datetime import UTC, datetime
from pathlib import Path

import pytest
from conftest import TEST_DATABASE_URL

from surveillance_mcp import db
from surveillance_mcp.early_warning import alerts, ingest_hit, lifecycle, search, trust
from surveillance_mcp.early_warning import score as scoring
from surveillance_mcp.early_warning.extract import ExtractedSignal

REPLAY = Path(__file__).parent / "fixtures" / "replay_php_cgi"


# --- Trust --------------------------------------------------------------------


@pytest.mark.parametrize(
    ("url", "tier"),
    [
        ("https://news-web.php.net/php.announce/430", 1),  # vendor
        ("https://www.openwall.com/lists/oss-security/2024/06/07/1", 1),
        ("https://github.com/php/php-src/security/advisories/GHSA-w8qr-v226-r27w", 1),
        ("https://www.csa.gov.sg/alerts-and-advisories/alerts/al-2024-067/", 1),
        ("https://labs.watchtowr.com/no-way-php-strikes-again-cve-2024-4577/", 2),
        ("https://devco.re/blog/2024/06/06/x", 2),
        ("https://www.bleepingcomputer.com/news/security/x", 3),
        ("https://cve.circl.lu/cve/CVE-2024-4577", 3),  # mirror
        ("https://kizureina.github.io/2024/06/08/x", 3),
    ],
)
def test_tiers(url, tier):
    assert trust.tier_for(url, "php") == tier


def test_domain_and_exploit_sources():
    assert trust.domain_of("https://www.ncsc.gov.uk/news/x") == "ncsc.gov.uk"
    assert trust.is_exploit_source("https://github.com/watchtowrlabs/CVE-2024-4577")
    assert not trust.is_exploit_source("https://github.com/php/php-src/security/advisories/G")


def test_cycle_budget_spreads_the_daily_cap(monkeypatch):
    from surveillance_mcp.config import settings

    monkeypatch.setattr(settings, "search_daily_cap", 300)
    monkeypatch.setattr(settings, "early_warning_interval_min", 60)
    assert search.cycle_budget() == 12  # 300 / 24 cycles


# --- Replay -------------------------------------------------------------------

needs_db = pytest.mark.skipif(
    not TEST_DATABASE_URL, reason="set TEST_DATABASE_URL to a throwaway database"
)


def replay_hits() -> list[search.Hit]:
    hits: dict[str, search.Hit] = {}
    for q in json.loads((REPLAY / "exa.json").read_text()):
        for h in search.parse_exa(q["response"]):
            hits.setdefault(h.url, h)
    return sorted(hits.values(), key=lambda h: h.published_at)


async def approve(issue_id: int) -> alerts.DeepReview:
    return alerts.DeepReview(credible=True, exploitation_confirmed=True, rationale="test")


@pytest.fixture
async def replay_db():
    await db.close()
    pool = await db.get_pool()
    await pool.execute("DROP SCHEMA IF EXISTS intel CASCADE")
    await db.migrate()
    await pool.execute(
        """
        INSERT INTO asset_services (asset_id, workspace, org_uuid, host, port, product, version,
                                    banner, internet_facing)
        VALUES (1, 'a.com', 'org-a', 'win.a.com', 443, 'php', '8.1.2',
                'Apache httpd 2.4.58 (Win64) PHP/8.1.2', true),
               (2, 'b.com', 'org-b', 'lin.b.com', 443, 'php', '8.1.2',
                'Apache httpd 2.4.58 (Ubuntu)', true)
        """
    )
    yield pool
    await db.close()


async def run_replay(pool, until: datetime) -> dict[str, dict[str, str]]:
    """Ingest the saved hits published before ``until``, evaluating at each day's end."""
    extracted = json.loads((REPLAY / "extracted.json").read_text())
    by_day: dict[str, dict[str, str]] = {}
    hits = [h for h in replay_hits() if h.published_at < until]
    for day in sorted({h.published_at.date() for h in hits}):
        end = datetime(day.year, day.month, day.day, 23, 59, tzinfo=UTC)
        for h in (h for h in hits if h.published_at.date() == day):
            await ingest_hit("PHP", h, end, ExtractedSignal(**extracted[h.url]))
        issue_id = await pool.fetchval(
            "SELECT id FROM intel_issue WHERE 'CVE-2024-4577' = ANY(cve_hints)"
        )
        if issue_id:
            by_day[day.isoformat()] = await alerts.evaluate(issue_id, end, approve)
    return by_day


@needs_db
async def test_replay_raises_advisory_before_the_cve_date(replay_db):
    cve_published = datetime(2024, 6, 9, 20, 15, tzinfo=UTC)
    by_day = await run_replay(replay_db, cve_published)

    first_advisory = min(
        (day for day, levels in by_day.items() if levels.get("org-a") in ("advisory", "urgent")),
        default=None,
    )
    assert first_advisory is not None and first_advisory < "2024-06-09", by_day
    # The Ubuntu host in org-b is not exposed to a Windows-only issue.
    assert all("org-b" not in levels for levels in by_day.values())

    alerts_rows = await replay_db.fetch(
        "SELECT org_uuid, level, created_at FROM intel_alert ORDER BY created_at"
    )
    assert {r["org_uuid"] for r in alerts_rows} == {"org-a"}
    assert alerts_rows[0]["created_at"] < cve_published
    # One alert per level, never one per day or per signal.
    levels = [r["level"] for r in alerts_rows]
    assert len(levels) == len(set(levels))


@needs_db
async def test_replay_goes_urgent_once_exploitation_is_reported(replay_db):
    by_day = await run_replay(replay_db, datetime(2024, 6, 9, tzinfo=UTC))
    assert "urgent" in {levels.get("org-a") for levels in by_day.values()}


@needs_db
async def test_urgent_needs_the_deep_review(replay_db):
    async def reject(issue_id: int) -> alerts.DeepReview:
        return alerts.DeepReview(credible=True, exploitation_confirmed=False, rationale="no")

    extracted = json.loads((REPLAY / "extracted.json").read_text())
    end = datetime(2024, 6, 8, 23, 59, tzinfo=UTC)
    for h in replay_hits():
        if h.published_at < end:
            await ingest_hit("PHP", h, end, ExtractedSignal(**extracted[h.url]))
    issue_id = await replay_db.fetchval(
        "SELECT id FROM intel_issue WHERE 'CVE-2024-4577' = ANY(cve_hints)"
    )
    levels = await alerts.evaluate(issue_id, end, reject)
    assert levels["org-a"] == "advisory"


@needs_db
async def test_issue_is_confirmed_when_the_cve_is_published(replay_db):
    await run_replay(replay_db, datetime(2024, 6, 9, tzinfo=UTC))
    await replay_db.execute(
        "INSERT INTO intel_cve (cve_id, published_at) VALUES ('CVE-2024-4577', $1)",
        datetime(2024, 6, 9, 20, 15, tzinfo=UTC),
    )
    assert await lifecycle.sweep(datetime(2024, 6, 9, 12, tzinfo=UTC)) == 0  # not yet
    assert await lifecycle.sweep(datetime(2024, 6, 10, tzinfo=UTC)) >= 1
    row = await replay_db.fetchrow(
        "SELECT status, cve_id FROM intel_issue WHERE 'CVE-2024-4577' = ANY(cve_hints)"
    )
    assert dict(row) == {"status": "confirmed", "cve_id": "CVE-2024-4577"}
    assert not await replay_db.fetchval("SELECT count(*) FROM intel_alert WHERE status <> 'closed'")


@needs_db
async def test_multi_cve_announcement_does_not_merge_issues(replay_db):
    await run_replay(replay_db, datetime(2024, 6, 9, tzinfo=UTC))
    hints = [
        list(r["cve_hints"])
        for r in await replay_db.fetch("SELECT cve_hints FROM intel_issue ORDER BY id")
    ]
    assert ["CVE-2024-4577"] in hints and ["CVE-2024-5458"] in hints


@needs_db
async def test_score_decays_after_72_hours(replay_db):
    await run_replay(replay_db, datetime(2024, 6, 9, tzinfo=UTC))
    issue_id = await replay_db.fetchval(
        "SELECT id FROM intel_issue WHERE 'CVE-2024-4577' = ANY(cve_hints)"
    )
    fresh = await scoring.compute(issue_id, datetime(2024, 6, 9, tzinfo=UTC))
    later = await scoring.compute(issue_id, datetime(2024, 6, 20, tzinfo=UTC))
    assert fresh.value == 100 and later.value < fresh.value


# --- Delivery to Tango ------------------------------------------------------------


@needs_db
async def test_alerts_are_delivered_once_and_retried_on_failure(replay_db, monkeypatch):
    import httpx
    import respx
    from pydantic import SecretStr

    from surveillance_mcp.config import settings

    monkeypatch.setattr(settings, "tango_api_url", "http://tango.test")
    monkeypatch.setattr(settings, "tango_notify_key", SecretStr("svc"))
    await run_replay(replay_db, datetime(2024, 6, 9, tzinfo=UTC))
    pending = await replay_db.fetchval("SELECT count(*) FROM intel_alert WHERE sent_at IS NULL")
    assert pending >= 1

    with respx.mock:
        route = respx.post("http://tango.test/tango/api/notifications/ingest").mock(
            return_value=httpx.Response(503)
        )
        assert await alerts.deliver_pending() == 0  # Tango down: kept for retry
        assert route.called
    assert (
        await replay_db.fetchval("SELECT count(*) FROM intel_alert WHERE sent_at IS NULL")
        == pending
    )

    with respx.mock:
        route = respx.post("http://tango.test/tango/api/notifications/ingest").mock(
            return_value=httpx.Response(201, json={"uuid": "n-1", "created": True})
        )
        assert await alerts.deliver_pending() == pending
        sent = json.loads(route.calls[0].request.content)
        assert route.calls[0].request.headers["x-service-key"] == "svc"
        assert sent["org_uuid"] == "org-a" and sent["kind"] == "emerging_issue"
        assert sent["dedupe_key"].startswith("intel_alert:")
        assert "win.a.com" not in json.dumps(sent)  # no customer hosts in alerts
    assert await alerts.deliver_pending() == 0  # nothing left to send
