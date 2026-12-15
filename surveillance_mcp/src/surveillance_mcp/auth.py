"""Who is calling, and which org they may see.

Callers authenticate with the same credentials Tango accepts, verified against
Tango's own tables (the service shares Tango's database):

- a Tango API key ``tng_...`` in ``X-API-Key`` or ``Authorization: Bearer``;
  its org is the key's org and its role comes from the key's permission;
- a Tango login JWT in ``Authorization: Bearer`` (HS256, TANGO_JWT_SECRET);
  role and org are read fresh from ``users``, not trusted from the token.

Org rules match Tango's ``ResolveOrgQuery``: below super_admin a caller is
always scoped to their own org; a super_admin may name an org (name or UUID)
or omit it to span every org.

Stricter than Tango in three ways, on purpose: an API key stops working when
the user who created it is disabled, a caller whose org is not ``active`` is
refused, and asking for another org is an error rather than silently ignored.
Tango keeps JWT revocation (logout) in memory, so a logged-out token stays
valid here until it expires.
"""

from __future__ import annotations

import asyncio
import hashlib
import time
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Literal

import bcrypt
import jwt
import structlog

from surveillance_mcp import db
from surveillance_mcp.config import settings

log = structlog.get_logger(__name__)

ROLE_LEVEL = {"viewer": 1, "analyst": 2, "admin": 3, "super_admin": 4}
# pkg/product/middleware.go permissionToRole
PERMISSION_ROLE = {"full": "admin", "scan": "analyst"}
API_KEY_PREFIX = "tng_"
API_KEY_LOOKUP_LEN = 8  # Tango stores the first 8 characters as key_prefix


class AuthError(Exception):
    """The caller is not authenticated, or not allowed to do this."""


@dataclass(frozen=True)
class Caller:
    user_uuid: str
    email: str | None
    role: str
    org_uuid: str
    via: Literal["api_key", "jwt"]

    @property
    def is_super_admin(self) -> bool:
        return self.role == "super_admin"

    def require_role(self, minimum: str) -> None:
        if ROLE_LEVEL.get(self.role, 0) < ROLE_LEVEL[minimum]:
            raise AuthError(f"requires the {minimum} role or higher")


# --- Credentials ------------------------------------------------------------


def credential_from_headers(headers: Mapping[str, str] | None) -> str | None:
    """The API key or bearer token in a request's headers, if any."""
    if not headers:
        return None
    lowered = {k.lower(): v for k, v in headers.items()}
    if key := lowered.get("x-api-key", "").strip():
        return key
    scheme, _, token = lowered.get("authorization", "").strip().partition(" ")
    if scheme.lower() == "bearer" and token.strip():
        return token.strip()
    return None


_cache: dict[str, tuple[Caller, float]] = {}


async def authenticate(credential: str) -> Caller:
    """Verify a Tango API key or JWT and return the caller. Raises AuthError."""
    digest = hashlib.sha256(credential.encode()).hexdigest()
    hit = _cache.get(digest)
    if hit and hit[1] > time.monotonic():
        return hit[0]

    if credential.startswith(API_KEY_PREFIX):
        caller = await _verify_api_key(credential)
    else:
        caller = await _verify_jwt(credential)
    await _require_active_org(caller.org_uuid)

    if settings.auth_cache_seconds:
        _cache[digest] = (caller, time.monotonic() + settings.auth_cache_seconds)
    return caller


def clear_cache() -> None:
    _cache.clear()


async def _verify_api_key(key: str) -> Caller:
    if len(key) < API_KEY_LOOKUP_LEN:
        raise AuthError("invalid API key")
    pool = await db.get_pool()
    rows = await pool.fetch(
        """
        SELECT key_hash, org_uuid, created_by_uuid, permission, expires_at, is_revoked
        FROM public.api_keys WHERE key_prefix = $1
        """,
        key[:API_KEY_LOOKUP_LEN],
    )
    now = datetime.now(UTC)
    # The 8-character prefix is short enough to collide, so check every row.
    for row in rows:
        if row["is_revoked"] or (row["expires_at"] is not None and row["expires_at"] <= now):
            continue
        matched = await asyncio.to_thread(bcrypt.checkpw, key.encode(), row["key_hash"].encode())
        if not matched:
            continue
        user = await pool.fetchrow(
            "SELECT email, status FROM public.users WHERE uuid = $1", row["created_by_uuid"]
        )
        if user is None or user["status"] != "active":
            raise AuthError("API key owner is disabled")
        return Caller(
            user_uuid=row["created_by_uuid"],
            email=user["email"],
            role=PERMISSION_ROLE.get(row["permission"], "viewer"),
            org_uuid=row["org_uuid"],
            via="api_key",
        )
    raise AuthError("invalid API key")


async def _verify_jwt(token: str) -> Caller:
    secret = settings.tango_jwt_secret.get_secret_value()
    if not secret:
        raise AuthError("token auth is not configured; use a Tango API key")
    try:
        claims = jwt.decode(token, secret, algorithms=["HS256"], options={"require": ["exp"]})
    except jwt.PyJWTError as exc:
        raise AuthError("invalid or expired token") from exc

    pool = await db.get_pool()
    user = await pool.fetchrow(
        "SELECT email, role, org_uuid, status FROM public.users WHERE uuid = $1",
        claims.get("user_uuid", ""),
    )
    if user is None or user["status"] != "active":
        raise AuthError("account not found or disabled")
    return Caller(
        user_uuid=claims["user_uuid"],
        email=user["email"],
        role=user["role"],
        org_uuid=user["org_uuid"],
        via="jwt",
    )


async def _require_active_org(org_uuid: str) -> None:
    pool = await db.get_pool()
    status = await pool.fetchval("SELECT status FROM public.orgs WHERE uuid = $1", org_uuid)
    if status != "active":
        raise AuthError("organization is not active")


async def caller_from_headers(headers: Mapping[str, str] | None) -> Caller:
    """The caller of one MCP request.

    HTTP requests always carry headers. Only a server actually running over
    stdio (no headers) falls back to MCP_STDIO_API_KEY; an HTTP request
    without headers is refused, never given the stdio identity.
    """
    if headers is None:
        if settings.mcp_transport != "stdio":
            raise AuthError("missing credentials")
        credential = settings.mcp_stdio_api_key.get_secret_value()
        if not credential:
            raise AuthError("stdio sessions need MCP_STDIO_API_KEY (a Tango API key)")
    else:
        credential = credential_from_headers(headers)
        if credential is None:
            raise AuthError("missing credentials: send X-API-Key or a Bearer token")
    return await authenticate(credential)


# --- Org resolution ---------------------------------------------------------


async def resolve_org(caller: Caller, requested: str | None) -> str | None:
    """The org a query must filter by; None means every org (super_admin only)."""
    requested = (requested or "").strip() or None
    if not caller.is_super_admin:
        if requested is not None and requested != caller.org_uuid:
            if await _lookup_org(requested) != caller.org_uuid:
                raise AuthError("you can only query your own organization")
        return caller.org_uuid
    if requested is None:
        return None
    org = await _lookup_org(requested)
    if org is None:
        raise AuthError(f"organization not found: {requested}")
    return org


async def _lookup_org(ref: str) -> str | None:
    pool = await db.get_pool()
    return await pool.fetchval(
        "SELECT uuid FROM public.orgs WHERE uuid = $1 OR name = $1 LIMIT 1", ref
    )


# --- HTTP gate --------------------------------------------------------------


class RequireTangoAuth:
    """ASGI middleware: every HTTP request must carry a valid Tango credential.

    Tools still resolve the caller from their own request's headers; this only
    keeps unauthenticated clients off the endpoint entirely.
    """

    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        headers = {k.decode("latin-1"): v.decode("latin-1") for k, v in scope["headers"]}
        credential = credential_from_headers(headers)
        try:
            if credential is None:
                raise AuthError("missing credentials: send X-API-Key or a Bearer token")
            await authenticate(credential)
        except AuthError as exc:
            await _send_401(send, str(exc))
            return
        except Exception:
            log.exception("auth_check_failed")
            await _send_401(send, "authentication unavailable")
            return
        await self.app(scope, receive, send)


async def _send_401(send, message: str) -> None:
    body = ('{"error":"unauthorized","message":"' + message.replace('"', "'") + '"}').encode()
    await send(
        {
            "type": "http.response.start",
            "status": 401,
            "headers": [
                (b"content-type", b"application/json"),
                (b"www-authenticate", b'Bearer realm="surveillance-mcp"'),
                (b"content-length", str(len(body)).encode()),
            ],
        }
    )
    await send({"type": "http.response.body", "body": body})
