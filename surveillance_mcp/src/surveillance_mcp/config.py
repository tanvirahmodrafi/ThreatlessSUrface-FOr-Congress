"""Typed service settings, loaded from the environment and an optional .env file.

Every env var the service reads is declared here, so a missing or malformed value
fails at startup instead of halfway through a job. Secrets are ``SecretStr``: they
print as ``**********`` and only ``.get_secret_value()`` exposes them.
"""

from __future__ import annotations

from pathlib import Path
from typing import Literal

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

# surveillance_mcp/.env, found from this file so it loads whatever the cwd is.
# Real environment variables (Dokploy) always win over the file.
_ENV_FILE = Path(__file__).resolve().parents[2] / ".env"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=_ENV_FILE,
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    # --- Service -----------------------------------------------------------
    database_url: SecretStr = Field(
        description="PostgreSQL URL; same server as Tango, own `intel` schema."
    )
    tango_api_url: str = "http://tango-backend:8002"
    tango_api_key: SecretStr = SecretStr("")
    # Tango's server.notify_service_key: lets this service post alerts to
    # /tango/api/notifications/ingest for any org. Empty = alerts stay queued.
    tango_notify_key: SecretStr = SecretStr("")
    mcp_transport: Literal["streamable-http", "stdio"] = "streamable-http"
    # Loopback by default (the SDK then also enforces DNS-rebinding checks);
    # the container sets 0.0.0.0 so other services on dokploy-network reach it.
    mcp_host: str = "127.0.0.1"
    mcp_port: int = Field(default=8010, ge=1, le=65535)
    early_warning_interval_min: int = Field(default=60, ge=1)
    # The early-warning job spends money every cycle (web search + LLM).
    early_warning_enabled: bool = True
    log_level: Literal["debug", "info", "warning", "error"] = "info"

    # --- Caller auth -------------------------------------------------------
    # Callers present Tango credentials: a Tango API key (X-API-Key or Bearer
    # tng_...) or a Tango login JWT (Bearer). JWTs need Tango's signing key,
    # the backend's JWT_SECRET; leave empty to accept API keys only.
    tango_jwt_secret: SecretStr = SecretStr("")
    # stdio has no headers, so a stdio session acts as the owner of this Tango
    # API key. Empty = stdio sessions cannot call org-scoped tools.
    mcp_stdio_api_key: SecretStr = SecretStr("")
    # Seconds a verified credential stays cached (bcrypt is deliberately slow).
    auth_cache_seconds: int = Field(default=60, ge=0)

    # --- Feeds -------------------------------------------------------------
    nvd_api_key: SecretStr = SecretStr("")
    # First NVD run pulls every CVE (~330k CVEs plus their CPE ranges: the largest load).
    # False = start tracking changes from now and load CVEs on demand.
    nvd_backfill: bool = True
    # Lowest match confidence mirrored into Tango's Findings.
    findings_min_confidence: Literal["certain", "firm", "tentative"] = "firm"
    # Fetch a product's CVEs from NVD/OSV the first time a service runs it.
    ondemand_loading: bool = True
    github_token: SecretStr = SecretStr("")

    # --- Early-warning search ---------------------------------------------
    exa_api_key: SecretStr = SecretStr("")
    tavily_api_key: SecretStr = SecretStr("")

    # --- LLM (OpenRouter) --------------------------------------------------
    openrouter_api_key: SecretStr = SecretStr("")
    intel_model_fast: str = "anthropic/claude-haiku-5.5"
    intel_model_default: str = "anthropic/claude-sonnet-5.5"
    intel_model_deep: str = "anthropic/claude-opus-5.5"
    # Embeddings for semantic search (only used where pgvector is available).
    intel_embedding_model: str = "baai/bge-m3"
    # Daily caps (UTC day); 0 disables a cap. The OpenRouter key's own credit
    # limit stays the hard stop.
    llm_daily_budget_usd: float = Field(default=1.0, ge=0)
    llm_max_output_tokens: int = Field(default=1200, ge=64)
    search_daily_cap: int = Field(default=300, ge=0)


settings = Settings()
