"""``python -m surveillance_mcp``: migrate, start the scheduler, serve MCP."""

from __future__ import annotations

import argparse
import asyncio
import logging
import sys

import structlog
import uvicorn

from surveillance_mcp import db, http, scheduler
from surveillance_mcp.auth import RequireTangoAuth
from surveillance_mcp.config import settings
from surveillance_mcp.server import mcp


def configure_logging(level: str) -> None:
    """JSON logs on stderr. Never stdout: the stdio transport owns it."""
    numeric = getattr(logging, level.upper())
    logging.basicConfig(stream=sys.stderr, level=numeric, format="%(message)s")
    structlog.configure(
        processors=[
            structlog.contextvars.merge_contextvars,
            structlog.processors.add_log_level,
            structlog.processors.TimeStamper(fmt="iso", utc=True),
            structlog.processors.format_exc_info,
            structlog.processors.JSONRenderer(),
        ],
        wrapper_class=structlog.make_filtering_bound_logger(numeric),
        logger_factory=structlog.PrintLoggerFactory(file=sys.stderr),
        cache_logger_on_first_use=True,
    )


async def serve_http() -> None:
    """Streamable HTTP behind the Tango-credential gate."""
    app = RequireTangoAuth(mcp.streamable_http_app(host=settings.mcp_host))
    config = uvicorn.Config(
        app, host=settings.mcp_host, port=settings.mcp_port, log_level=settings.log_level
    )
    await uvicorn.Server(config).serve()


async def run() -> None:
    log = structlog.get_logger("surveillance_mcp")
    applied = await db.migrate()
    log.info("migrations_done", applied=applied)
    try:
        from surveillance_mcp.llm import openrouter

        await openrouter.check_models()
    except Exception as exc:  # noqa: BLE001 - a model check must never block startup
        log.warning("llm_model_check_failed", error=str(exc))

    jobs = scheduler.start()
    try:
        log.info(
            "mcp_starting",
            transport=settings.mcp_transport,
            host=settings.mcp_host,
            port=settings.mcp_port,
        )
        if settings.mcp_transport == "stdio":
            await mcp.run_stdio_async()
        else:
            await serve_http()
    finally:
        jobs.shutdown(wait=False)
        await http.close()
        await db.close()


def _sync_jobs() -> dict:
    from surveillance_mcp import pipeline
    from surveillance_mcp.graph import mitre
    from surveillance_mcp.graph import search as kg_search
    from surveillance_mcp.sources import cvelist, epss, github, kev, nvd

    return {
        "tango": pipeline.refresh_from_tango,
        "rematch": pipeline.rematch_all,
        "nvd": nvd.sync,
        "cvelist": cvelist.sync_delta,
        "cvelist-baseline": cvelist.sync_baseline,
        "kev": kev.sync,
        "epss": epss.sync,
        "github": github.sync_advisories,
        "mitre": mitre.sync,
        "embeddings": kg_search.refresh_embeddings,
    }


async def run_once(coro) -> None:
    """Migrate, run one task, clean up: for the CLI subcommands."""
    log = structlog.get_logger("surveillance_mcp")
    try:
        await db.migrate()
        result = await coro
        log.info("done", result=result)
    finally:
        await http.close()
        await db.close()


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="surveillance_mcp")
    sub = parser.add_subparsers(dest="command")
    sub.add_parser("serve", help="migrate, start jobs, serve MCP (the default)")
    sync = sub.add_parser("sync", help="run one feed sync now")
    sync.add_argument("source", choices=sorted(_sync_jobs()))
    load = sub.add_parser("load-cve", help="fetch CVEs from NVD and the CVE List")
    load.add_argument("cve_ids", nargs="+")
    args = parser.parse_args(argv)

    configure_logging(settings.log_level)
    try:
        if args.command == "sync":
            asyncio.run(run_once(_sync_jobs()[args.source]()))
        elif args.command == "load-cve":
            from surveillance_mcp import cves

            async def load_all() -> int:
                return sum([await cves.load(cves.normalize_id(c)) for c in args.cve_ids])

            asyncio.run(run_once(load_all()))
        else:
            asyncio.run(run())
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
