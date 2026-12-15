from surveillance_mcp import scheduler
from surveillance_mcp._stub import is_stub, stub


def test_stub_marks_and_raises():
    @stub
    def f(x: int) -> int:
        """doc"""

    assert is_stub(f)
    assert f.__doc__ == "doc"
    try:
        f(1)
    except NotImplementedError as exc:
        assert "f is not implemented yet" in str(exc)
    else:
        raise AssertionError("stub did not raise")


def test_job_table_matches_plan():
    jobs = {j.id: j.minutes for j in scheduler.jobs()}
    assert jobs["cvelist_delta"] == 60
    assert jobs["nvd_changes"] == 120
    assert jobs["kev"] == 360
    assert jobs["epss"] == 1440
    assert jobs["rematch_all"] == 1440


async def test_stub_jobs_are_not_scheduled():
    s = scheduler.start()
    try:
        scheduled = {j.id for j in s.get_jobs()}
        expected = {
            j.id
            for j in scheduler.jobs()
            if not is_stub(j.func)
            and (j.id != "early_warning" or scheduler.settings.early_warning_enabled)
        }
        assert scheduled == expected
    finally:
        s.shutdown(wait=False)


async def test_early_warning_switch(monkeypatch):
    monkeypatch.setattr(scheduler.settings, "early_warning_enabled", False)
    s = scheduler.start()
    try:
        assert "early_warning" not in {j.id for j in s.get_jobs()}
    finally:
        s.shutdown(wait=False)
