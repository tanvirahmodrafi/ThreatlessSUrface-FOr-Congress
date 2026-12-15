"""Background jobs (plan 2.6). One job never overlaps itself.

A job whose function is still a ``@stub`` is skipped at startup, so each feed
starts running on its own as soon as it is implemented.
"""

from __future__ import annotations

import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

import structlog
from apscheduler.schedulers.asyncio import AsyncIOScheduler

from surveillance_mcp import early_warning, pipeline
from surveillance_mcp._stub import is_stub
from surveillance_mcp.config import settings
from surveillance_mcp.early_warning import lifecycle
from surveillance_mcp.graph import mitre
from surveillance_mcp.graph import search as kg_search
from surveillance_mcp.sources import cvelist, epss, github, kev, nvd

log = structlog.get_logger(__name__)


@dataclass(frozen=True)
class Job:
    id: str
    func: Callable[[], Awaitable[Any]]
    minutes: int


def jobs() -> list[Job]:
    return [
        Job("cvelist_delta", cvelist.sync_delta, 60),
        Job("nvd_changes", nvd.sync, 120),
        Job("kev", kev.sync, 6 * 60),
        Job("epss", epss.sync, 24 * 60),
        Job("github_advisories", github.sync_advisories, 60),
        Job("early_warning", early_warning.run_cycle, settings.early_warning_interval_min),
        Job("tango_services", pipeline.refresh_from_tango, 60),
        Job("rematch_changed", pipeline.rematch_changed, 30),
        Job("rematch_all", pipeline.rematch_all, 24 * 60),
        Job("issue_lifecycle", lifecycle.sweep, 60),
        Job("mitre", mitre.sync, 7 * 24 * 60),
        Job("embeddings", kg_search.refresh_embeddings, 60),
    ]


def _wrap(job: Job) -> Callable[[], Awaitable[None]]:
    async def run() -> None:
        started = time.monotonic()
        log.info("job_started", job=job.id)
        try:
            result = await job.func()
        except Exception:
            log.exception("job_failed", job=job.id)
            return
        log.info(
            "job_finished",
            job=job.id,
            result=result,
            seconds=round(time.monotonic() - started, 2),
        )

    return run


def start() -> AsyncIOScheduler:
    """Create and start the scheduler on the running event loop."""
    scheduler = AsyncIOScheduler(timezone="UTC")
    for job in jobs():
        if is_stub(job.func):
            log.info("job_skipped_not_implemented", job=job.id)
            continue
        if job.id == "early_warning" and not settings.early_warning_enabled:
            log.info("job_skipped_disabled", job=job.id)
            continue
        scheduler.add_job(
            _wrap(job),
            "interval",
            minutes=job.minutes,
            id=job.id,
            max_instances=1,
            coalesce=True,
        )
        log.info("job_scheduled", job=job.id, every_minutes=job.minutes)
    scheduler.start()
    return scheduler
