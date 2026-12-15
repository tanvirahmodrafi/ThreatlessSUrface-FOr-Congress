"""EPSS (FIRST): daily exploit-probability scores for every CVE, full replace.

The daily CSV (gzip) is one download, where the paged API would take thousands
of requests. Its first line is a comment carrying the model and score date.
"""

from __future__ import annotations

import csv
import gzip
import io
from datetime import date

from surveillance_mcp import db, http
from surveillance_mcp.sources import store

SOURCE = "epss"
CSV_URL = "https://epss.empiricalsecurity.com/epss_scores-current.csv.gz"


def parse(text: str) -> tuple[date, list[tuple]]:
    lines = text.splitlines()
    meta = {}
    if lines and lines[0].startswith("#"):
        for part in lines[0][1:].split(","):
            key, _, value = part.partition(":")
            meta[key.strip()] = value.strip()
        lines = lines[1:]
    score_date = date.fromisoformat(meta.get("score_date", "")[:10]) if meta else date.today()
    rows = [
        (r["cve"], float(r["epss"]), float(r["percentile"]), score_date)
        for r in csv.DictReader(io.StringIO("\n".join(lines)))
    ]
    return score_date, rows


async def sync() -> int:
    """Replace intel_epss with today's scores; return the row count."""
    try:
        response = await http.request("GET", CSV_URL)
        score_date, rows = parse(gzip.decompress(response.content).decode())
        if len(rows) < 1000:
            raise ValueError(f"EPSS returned only {len(rows)} rows; keeping the old scores")
        pool = await db.get_pool()
        async with pool.acquire() as conn, conn.transaction():
            await conn.execute("TRUNCATE intel_epss")
            await conn.copy_records_to_table(
                "intel_epss",
                schema_name=db.SCHEMA,
                records=rows,
                columns=["cve_id", "score", "percentile", "score_date"],
            )
        await store.mark_success(SOURCE, score_date.isoformat())
        return len(rows)
    except Exception as exc:
        await store.mark_error(SOURCE, exc)
        raise
