"""Posts alerts to Tango's notification endpoint (pkg/product, plan 2.7).

POST {TANGO_API_URL}/tango/api/notifications/ingest, authenticated with
X-Service-Key = TANGO_NOTIFY_KEY (Tango's server.notify_service_key). The
intel alert id is the dedupe key, so a retry after a timeout never creates a
second notification. One notification per alert level change, never one per
signal: the alerts table already guarantees one alert per org, issue, level.
"""

from __future__ import annotations

from typing import Literal

from surveillance_mcp import http
from surveillance_mcp.config import settings

INGEST_PATH = "/tango/api/notifications/ingest"


class NotifyNotConfigured(RuntimeError):
    pass


async def post_notification(
    org_uuid: str,
    kind: Literal["emerging_issue", "cve_match"],
    level: Literal["info", "warning", "critical"],
    title: str,
    body: str,
    link: str | None = None,
    source_type: str | None = None,
    source_id: str | None = None,
    dedupe_key: str | None = None,
) -> str:
    """Create the notification in Tango; return the uuid Tango assigned."""
    key = settings.tango_notify_key.get_secret_value()
    if not key:
        raise NotifyNotConfigured("TANGO_NOTIFY_KEY is not set")
    response = await http.request(
        "POST",
        settings.tango_api_url.rstrip("/") + INGEST_PATH,
        json={
            "org_uuid": org_uuid,
            "kind": kind,
            "level": level,
            "title": title[:300],
            "body": body[:4000],
            "link": link or "",
            "source_type": source_type or "",
            "source_id": source_id or "",
            "dedupe_key": dedupe_key or "",
        },
        headers={"X-Service-Key": key},
    )
    return response.json()["uuid"]
