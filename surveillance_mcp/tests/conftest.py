"""Test setup.

DATABASE_URL is overridden before the package is imported (real env vars beat
.env), so no test can reach the database named in .env. Database tests run
only when TEST_DATABASE_URL points at a throwaway database: they drop and
recreate its `intel` schema.
"""

import os

TEST_DATABASE_URL = os.environ.get("TEST_DATABASE_URL")
os.environ["DATABASE_URL"] = TEST_DATABASE_URL or "postgresql://nobody@127.0.0.1:1/none"
# Tests never reach the network: no on-demand NVD/OSV loading.
os.environ["ONDEMAND_LOADING"] = "false"
# ...and never deliver to a Tango: alerts stay queued unless a test mocks it.
os.environ["TANGO_NOTIFY_KEY"] = ""
os.environ["TANGO_API_URL"] = "http://tango.invalid"
# ...and never spend money: no real key for any paid or rate-limited API.
# A test that needs a key sets a fake one and mocks the endpoint.
for _key in ("OPENROUTER_API_KEY", "EXA_API_KEY", "TAVILY_API_KEY", "NVD_API_KEY", "GITHUB_TOKEN"):
    os.environ[_key] = ""

# Minimal copies of the Tango tables the intel service writes or joins.
TANGO_FINDINGS_DDL = """
CREATE TABLE IF NOT EXISTS public.assets (
    id bigint PRIMARY KEY, workspace text, org_uuid text, asset_value text, asset_type text);
CREATE TABLE IF NOT EXISTS public.vulnerabilities (
    id bigserial PRIMARY KEY, workspace text NOT NULL, org_uuid text NOT NULL,
    vuln_info text, vuln_title text, vuln_desc text, vuln_poc text, severity text,
    confidence text, finding_hash text, asset_type text, asset_value text, tags json,
    raw_vuln_json text, triage_status text DEFAULT '', created_at timestamptz,
    updated_at timestamptz, last_seen_at timestamptz);
"""


import pytest  # noqa: E402
from tenacity import wait_none  # noqa: E402


@pytest.fixture(autouse=True)
def _no_retry_backoff(monkeypatch):
    from surveillance_mcp import http

    monkeypatch.setattr(http, "RETRY_WAIT", wait_none())
