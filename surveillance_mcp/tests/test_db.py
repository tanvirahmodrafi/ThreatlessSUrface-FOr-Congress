import pytest
from conftest import TEST_DATABASE_URL

from surveillance_mcp import db

pytestmark = pytest.mark.skipif(
    not TEST_DATABASE_URL, reason="set TEST_DATABASE_URL to a throwaway database"
)


@pytest.fixture
async def clean_schema():
    await db.close()
    pool = await db.get_pool()
    await pool.execute("DROP SCHEMA IF EXISTS intel CASCADE")
    yield pool
    await db.close()


async def test_migrations_apply_once(clean_schema):
    first = await db.migrate()
    assert first == [
        "001_intel_core.sql",
        "002_intel_graph.sql",
        "003_org_scoped.sql",
        "004_early_warning.sql",
        "005_feed_details.sql",
        "006_llm_and_usage.sql",
        "007_early_warning_details.sql",
        "008_knowledge_search.sql",
    ]
    assert await db.migrate() == []

    tables = {
        r["table_name"]
        for r in await clean_schema.fetch(
            "SELECT table_name FROM information_schema.tables WHERE table_schema = 'intel'"
        )
    }
    assert {"intel_cve", "intel_match", "asset_services", "intel_alert"} <= tables

    health = await db.health()
    assert health["status"] == "ok"
    assert health["database"]["schema_version"] == 8


async def test_edited_migration_is_rejected(clean_schema, tmp_path):
    (tmp_path / "001_a.sql").write_text("CREATE TABLE intel.t_a (id int);")
    assert await db.migrate(tmp_path) == ["001_a.sql"]
    (tmp_path / "001_a.sql").write_text("CREATE TABLE intel.t_a (id bigint);")
    with pytest.raises(RuntimeError, match="changed after it was applied"):
        await db.migrate(tmp_path)


async def test_alert_needs_exactly_one_target(clean_schema):
    await db.migrate()
    import asyncpg

    with pytest.raises(asyncpg.CheckViolationError):
        await clean_schema.execute(
            "INSERT INTO intel_alert (org_uuid, level) VALUES ('org-1', 'advisory')"
        )
