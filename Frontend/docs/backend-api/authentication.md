# Authentication

Most API endpoints require JWT authentication. First, obtain a token via the login endpoint, then include it in subsequent requests.

## Login

**POST** `/tango/api/login`

Authenticate and obtain a JWT token.

### Request

```bash
curl -X POST http://localhost:8002/tango/api/login \
  -H "Content-Type: application/json" \
  -d '{
    "username": "tango",
    "password": "your-password"
  }'
```

### Request Body

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `username` | string | Yes | Username configured in server settings |
| `password` | string | Yes | Password for the user |

### Response (200 OK)

```json
{
  "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ1c2VybmFtZSI6Im9zbWVkZXVzIiwiZXhwIjoxNzA0MDY3MjAwLCJpYXQiOjE3MDQwNjM2MDB9.abc123..."
}
```

### Error Responses

**400 Bad Request** - Invalid request body:
```json
{
  "error": true,
  "message": "Invalid request body"
}
```

**401 Unauthorized** - Invalid credentials:
```json
{
  "error": true,
  "message": "Invalid credentials"
}
```

On success the server also sets a `tango_session` cookie holding the token (path `/`, `SameSite=Lax`, not `HttpOnly`, same expiry as the token), so browser clients can authenticate without sending the header.

## Logout

**POST** `/tango/api/logout`

Clear the `tango_session` cookie. This endpoint does not require authentication and does not invalidate the JWT itself; a token that was already issued stays valid until it expires.

### Request

```bash
curl -X POST http://localhost:8002/tango/api/logout
```

### Response (200 OK)

```json
{
  "message": "Logged out"
}
```

## Token Details

- **Algorithm**: HS256 (HMAC-SHA256)
- **Expiration**: Configurable via `server.jwt.expiration_minutes` in settings (default: 1440 minutes / 1 day)
- **Claims**: Contains `username`, `exp` (expiration), and `iat` (issued at)

## Using the Token

Include the token in subsequent requests using the `Authorization: Bearer <token>` header. If the header is absent, the server falls back to the `tango_session` cookie, which may hold either the raw token or a URL-encoded JSON object with a `token` field:

```bash
# Store token in environment variable
export TOKEN="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."

# Use in API requests
curl http://localhost:8002/tango/api/workflows \
  -H "Authorization: Bearer $TOKEN"
```

### Authentication Errors

**401 Unauthorized** - No bearer token and no session cookie (a header that is not `Bearer <token>` is treated as missing):
```json
{
  "error": true,
  "message": "Missing authorization header or session cookie"
}
```

**401 Unauthorized** - Expired or invalid token:
```json
{
  "error": true,
  "message": "Invalid or expired token"
}
```

## API Key Authentication

As an alternative to JWT tokens, you can authenticate using a static API key via the `x-tango-api-key` header. This is useful for scripts, CI/CD pipelines, or integrations where managing JWT token refresh is impractical.

### Configuration

API key authentication is configured in `~/tango-core/config.yaml`:

```yaml
server:
  # Enable API key authentication (default: true)
  enabled_auth_api: true
  # API key for x-tango-api-key header authentication
  # A random 32-character key is generated on first run
  auth_api_key: "your-api-key-here"
```

### Using the API Key

Include the API key in requests using the `x-tango-api-key` header:

```bash
# Store API key in environment variable
export TANGO_API_KEY="your-api-key-here"

# Use in API requests
curl http://localhost:8002/tango/api/workflows \
  -H "x-tango-api-key: $TANGO_API_KEY"
```

### Error Response

A missing or wrong API key is not rejected on its own: the request falls through to JWT authentication, so the response is one of the JWT errors above (typically `Missing authorization header or session cookie`).

### Notes

- The API key is checked first; when it is absent or does not match, the server falls back to JWT (header or cookie)
- When `enabled_auth_api` is `false`, the `x-tango-api-key` header is ignored and only JWT is accepted
- A random 32-character API key is automatically generated on first server start
- The API key is stored in plain text in the settings file; ensure appropriate file permissions
- Empty, whitespace-only, or placeholder values (`null`, `undefined`, `nil`) are rejected

## Disabling Authentication

Authentication can be disabled by starting the server with the `--no-auth` flag:

```bash
tango server --no-auth
```

When disabled, all API endpoints are accessible without a token. `POST /tango/api/login` still works in this mode: it accepts any credentials and returns a token (the username defaults to `anonymous` when empty).

## Endpoints That Never Require Authentication

- `POST /tango/api/login` and `POST /tango/api/logout`
- `GET|POST /tango/api/webhook-runs/{uuid}/trigger` (only registered when `server.enable_trigger_via_webhook` is `true`; see [Runs](runs.md))
- Everything outside `/tango/api` listed in [Public Endpoints](public.md)
