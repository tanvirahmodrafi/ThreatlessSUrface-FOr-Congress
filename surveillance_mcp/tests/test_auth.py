"""Credential parsing and the HTTP gate. No database needed."""

import httpx

from surveillance_mcp.auth import RequireTangoAuth, credential_from_headers


def test_credential_prefers_api_key_header():
    assert credential_from_headers({"X-API-Key": "tng_abc", "Authorization": "Bearer t"}) == (
        "tng_abc"
    )


def test_credential_from_bearer_any_case():
    assert credential_from_headers({"authorization": "bearer tok"}) == "tok"


def test_no_credential():
    assert credential_from_headers(None) is None
    assert credential_from_headers({"authorization": "Basic x"}) is None
    assert credential_from_headers({"authorization": "Bearer "}) is None


async def test_http_gate_rejects_missing_credentials():
    reached = False

    async def app(scope, receive, send):
        nonlocal reached
        reached = True

    transport = httpx.ASGITransport(app=RequireTangoAuth(app))
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.post("/mcp", json={})
    assert response.status_code == 401
    assert response.headers["www-authenticate"].startswith("Bearer")
    assert not reached
