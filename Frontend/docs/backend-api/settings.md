# Settings

Manage server configuration settings.

## Get YAML Configuration

Get the entire YAML configuration file with sensitive fields redacted. Fields containing `_key`, `secret`, `password`, `username`, or `_token` are replaced with `[REDACTED]`.

```bash
curl http://localhost:8002/tango/api/settings/yaml \
  -H "Authorization: Bearer $TOKEN"
```

**Response:** (text/yaml)
```yaml
# =============================================================================
# Tango Configuration File
# =============================================================================
home: ~/tango-core

environments:
  binaries_path: "{{home}}/binaries"
  # ... more config

server:
  host: "0.0.0.0"
  port: 8002
  workspace_prefix_key: "[REDACTED]"
  simple_user_map_key: "[REDACTED]"
  jwt:
    secret_signing_key: "[REDACTED]"
    expiration_minutes: 180

database:
  host: ""
  port: 5432
  username: "[REDACTED]"
  password: "[REDACTED]"
  # ... more config
```

---

The file is read from `<home>/config.yaml`. A read failure returns `500` with `"Failed to read config file: ..."`.

---

## Update YAML Configuration

Not available. `PUT /tango/api/settings/yaml` is not registered by the server (the handler is commented out in `pkg/server/handlers/settings.go`), so the settings file cannot be modified through the API. Edit `config.yaml` on disk or use `tango config set`, then reload.

---

## Reload Configuration

Force an immediate reload of the configuration file. Requires hot reload, which is enabled by default and turned off with `tango server --no-hot-reload`.

```bash
curl -X POST http://localhost:8002/tango/api/settings/reload \
  -H "Authorization: Bearer $TOKEN"
```

**Response:**
```json
{
  "message": "Configuration reloaded successfully",
  "version": 3,
  "reload_time": "1.523ms"
}
```

**Error Response (400 - hot reload disabled):**
```json
{
  "error": true,
  "message": "Hot reload is disabled. Restart the server without --no-hot-reload."
}
```

**Error Response (500):**
```json
{
  "error": true,
  "message": "Failed to reload config: ..."
}
```

---

## Get Configuration Status

Get the current configuration version and hot reload status.

```bash
curl http://localhost:8002/tango/api/settings/status \
  -H "Authorization: Bearer $TOKEN"
```

**Response (hot reload enabled):**
```json
{
  "hot_reload_enabled": true,
  "config_version": 3,
  "config_path": "/home/user/tango-core/config.yaml",
  "watcher_running": true,
  "callback_count": 1,
  "server_version": "v5.5.5",
  "base_folder": "/home/user/tango-core",
  "server_port": 8002,
  "database_engine": "sqlite",
  "redis_configured": false,
  "storage_configured": false,
  "llm_configured": true,
  "telegram_configured": false
}
```

**Response (hot reload disabled):**
```json
{
  "hot_reload_enabled": false,
  "version": "v5.0.0"
}
```
