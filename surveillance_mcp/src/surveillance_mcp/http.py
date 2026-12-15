"""The one HTTP client for every outside API, with per-host rate limits and retries.

Sources call :func:`request` instead of creating their own clients, so limits
and backoff live here. Never log request headers: they carry API keys.
"""

from __future__ import annotations

import asyncio
import time
from collections import deque
from urllib.parse import urlsplit

import httpx
import structlog
from tenacity import (
    AsyncRetrying,
    retry_if_exception,
    stop_after_attempt,
    wait_exponential_jitter,
)

from surveillance_mcp import __version__
from surveillance_mcp.config import settings

log = structlog.get_logger(__name__)

USER_AGENT = f"surveillance-mcp/{__version__}"
RETRY_STATUS = {429, 500, 502, 503, 504}
# Backoff between retries; tests swap in tenacity's wait_none().
RETRY_WAIT = wait_exponential_jitter(initial=1, max=60)


class RateLimiter:
    """Sliding window: at most ``limit`` calls in any ``period`` seconds."""

    def __init__(self, limit: int, period: float) -> None:
        self.limit = limit
        self.period = period
        self._calls: deque[float] = deque()
        self._lock = asyncio.Lock()

    async def acquire(self) -> None:
        async with self._lock:
            while True:
                now = time.monotonic()
                while self._calls and now - self._calls[0] >= self.period:
                    self._calls.popleft()
                if len(self._calls) < self.limit:
                    self._calls.append(now)
                    return
                await asyncio.sleep(self.period - (now - self._calls[0]))


def _default_limits() -> dict[str, RateLimiter]:
    # NVD: 50 requests / 30 s with a key, 5 / 30 s without.
    nvd = 50 if settings.nvd_api_key.get_secret_value() else 5
    return {
        "services.nvd.nist.gov": RateLimiter(nvd, 30),
        # GitHub REST: 5,000/h authenticated. Search has its own 30/min cap,
        # applied by path in _limiter_for.
        "api.github.com": RateLimiter(5000, 3600),
        "api.github.com/search": RateLimiter(30, 60),
    }


_limits: dict[str, RateLimiter] | None = None
_client: httpx.AsyncClient | None = None


def _limiter_for(url: str) -> RateLimiter | None:
    global _limits
    if _limits is None:
        _limits = _default_limits()
    parts = urlsplit(url)
    if parts.hostname == "api.github.com" and parts.path.startswith("/search"):
        return _limits["api.github.com/search"]
    return _limits.get(parts.hostname or "")


def client() -> httpx.AsyncClient:
    global _client
    if _client is None:
        _client = httpx.AsyncClient(
            timeout=httpx.Timeout(30.0, connect=10.0),
            headers={"User-Agent": USER_AGENT},
            follow_redirects=True,
        )
    return _client


async def close() -> None:
    global _client
    if _client is not None:
        await _client.aclose()
        _client = None


def _retryable(exc: BaseException) -> bool:
    if isinstance(exc, httpx.HTTPStatusError):
        return exc.response.status_code in RETRY_STATUS
    return isinstance(exc, httpx.TransportError)


async def request(method: str, url: str, **kwargs) -> httpx.Response:
    """Send a request under the host's rate limit, retrying 429/5xx and
    network errors with exponential backoff. Raises on a final non-2xx."""
    limiter = _limiter_for(url)
    async for attempt in AsyncRetrying(
        retry=retry_if_exception(_retryable),
        wait=RETRY_WAIT,
        stop=stop_after_attempt(5),
        reraise=True,
    ):
        with attempt:
            if limiter is not None:
                await limiter.acquire()
            response = await client().request(method, url, **kwargs)
            if response.status_code in RETRY_STATUS:
                log.warning(
                    "http_retry",
                    host=urlsplit(url).hostname,
                    status=response.status_code,
                    attempt=attempt.retry_state.attempt_number,
                )
            response.raise_for_status()
            return response
    raise AssertionError("unreachable")  # pragma: no cover
