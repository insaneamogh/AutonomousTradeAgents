import asyncio
import os
from decimal import Decimal
from types import SimpleNamespace

import pytest

from trading_agents import budget
from trading_agents.llm import LLM, Model
from trading_agents.mode import council_mode, daily_limit


@pytest.mark.asyncio
@pytest.mark.parametrize("limit", ["0", "-1", "invalid", "NaN", "Infinity"])
async def test_disabled_spend(monkeypatch, limit):
    monkeypatch.setenv("ENV", "staging")
    monkeypatch.setenv("MAX_DAILY_LLM_SPEND_USD", limit)
    assert daily_limit() == 0
    assert council_mode() == "quant"
    with pytest.raises(budget.BudgetBlocked):
        await LLM().complete(system="technical", user="test")


def test_hosted_no_keys(monkeypatch):
    monkeypatch.setenv("RAILWAY_PROJECT_ID", "test")
    monkeypatch.setenv("AGENTS_REQUIRE_REAL_LLM", "1")
    monkeypatch.setenv("MORROW_MODE", "demo")
    assert council_mode() == "quant"
    assert LLM().mock


@pytest.mark.asyncio
@pytest.mark.skipif(not os.getenv("MORROW_TEST_DB"), reason="Requires isolated Postgres")
async def test_concurrent_budget(monkeypatch):
    from sqlalchemy import text
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

    import engine.db
    engine_db = create_async_engine(os.environ["MORROW_TEST_DB"])
    factory = async_sessionmaker(engine_db)
    monkeypatch.setattr(engine.db, "async_session_factory", lambda: factory)
    monkeypatch.setenv("ENV", "staging")
    monkeypatch.setenv("LLM_PROVIDER", "anthropic")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "offline-test")
    monkeypatch.setenv("USE_POSTGRES", "1")
    monkeypatch.setenv("MAX_DAILY_LLM_SPEND_USD", "0.006")
    async with engine_db.begin() as conn:
        await conn.execute(text("""CREATE TABLE llm_calls (
        id uuid primary key, model text, role text, user_id uuid, agent_decision_id uuid,
        council_run_id uuid, cost_usd numeric, called_at timestamptz, is_mock boolean,
        input_tokens int, output_tokens int, cache_read_tokens int, cache_creation_tokens int)"""))

    class Fake:
        mock = False

        @budget.metered
        async def ask(self, system):
            await budget.reserve(Model.SONNET, {}, 100)
            await asyncio.sleep(0.05)
            await budget.settle(SimpleNamespace(input_tokens=20, output_tokens=30,
                                 cache_read_tokens=0, cache_creation_tokens=0), 0.004)

    try:
        results = await asyncio.gather(*(Fake().ask(system="technical") for _ in range(3)),
                                       return_exceptions=True)
        assert results.count(None) == 1, results
        assert sum(isinstance(r, budget.BudgetBlocked) for r in results) == 2
        async with factory() as session:
            assert await session.scalar(text("SELECT sum(cost_usd) FROM llm_calls")) == Decimal("0.004")
        # Only one estimate fits. After an explicit rejection the alternate
        # can reserve, but an ambiguous timeout must still occupy that space.
        @budget.metered
        async def failover(self, system):
            await budget.reserve(Model.SONNET, {}, 100)
            await budget.rejected()
            await budget.reserve(Model.SONNET, {}, 100)
            raise TimeoutError

        async with engine_db.begin() as conn:
            await conn.execute(text("DELETE FROM llm_calls"))
        with pytest.raises(TimeoutError):
            await failover(Fake(), system="technical")
        with pytest.raises(budget.BudgetBlocked):
            await Fake().ask(system="technical")
        async with factory() as session:
            assert await session.scalar(text(
                "SELECT count(*) FROM llm_calls WHERE role='rejected' AND cost_usd=0"
            )) == 1
            assert await session.scalar(text(
                "SELECT count(*) FROM llm_calls WHERE role LIKE 'reserved:%' AND cost_usd>0"
            )) == 1
    finally:
        async with engine_db.begin() as conn:
            await conn.execute(text("DROP TABLE llm_calls"))
        await engine_db.dispose()


@pytest.mark.parametrize("raw, mode, expected", [
    (None, "hybrid", 5), ("", "hybrid", 5), (None, "research", None),
    ("2", "hybrid", 2), ("2", "research", 2), ("0", "hybrid", 0),
    ("-3", "hybrid", 0), ("abc", "hybrid", 0), ("abc", "research", 0), ("2.5", "hybrid", 0),
])
def test_daily_call_cap_parsing(monkeypatch, raw, mode, expected):
    from trading_agents.mode import daily_call_cap

    monkeypatch.delenv("MAX_DAILY_LLM_CALLS", raising=False)
    if raw is not None:
        monkeypatch.setenv("MAX_DAILY_LLM_CALLS", raw)
    assert daily_call_cap(mode) == expected


class _Session:
    """Counts rows added so the cap query sees them, like the real table."""

    def __init__(self, store):
        self.store = store

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def execute(self, *_):
        return None

    async def scalar(self, stmt):
        return self.store["rows"] if "count(" in str(stmt) else 0

    def add(self, row):
        self.store["rows"] += 1

    async def commit(self):
        return None


@pytest.mark.asyncio
async def test_call_cap_blocks_the_sixth_hybrid_call(monkeypatch):
    import engine.db

    store = {"rows": 0}
    monkeypatch.setattr(engine.db, "async_session_factory", lambda: lambda: _Session(store))
    monkeypatch.setattr(budget, "council_mode", lambda: "hybrid")
    monkeypatch.delenv("MAX_DAILY_LLM_CALLS", raising=False)
    monkeypatch.delenv("MORROW_USER_DAILY_USD", raising=False)
    monkeypatch.setenv("MAX_DAILY_LLM_SPEND_USD", "100")
    token = budget._current.set({"role": "event_veto", "user_id": None, "council_run_id": None})
    try:
        for _ in range(5):
            await budget.reserve(Model.HAIKU, {}, 200)
        with pytest.raises(budget.BudgetBlocked, match="cap of 5"):
            await budget.reserve(Model.HAIKU, {}, 200)
        # Research mode is uncapped unless the variable is set explicitly.
        monkeypatch.setattr(budget, "council_mode", lambda: "research")
        await budget.reserve(Model.HAIKU, {}, 200)
        monkeypatch.setenv("MAX_DAILY_LLM_CALLS", "6")
        with pytest.raises(budget.BudgetBlocked):
            await budget.reserve(Model.HAIKU, {}, 200)
        monkeypatch.setenv("MAX_DAILY_LLM_CALLS", "nonsense")
        with pytest.raises(budget.BudgetBlocked):
            await budget.reserve(Model.HAIKU, {}, 200)
    finally:
        budget._current.reset(token)


def test_scheduled_research_runs_as_hybrid(monkeypatch):
    from trading_agents.mode import scheduled

    monkeypatch.setenv("ENV", "staging")
    monkeypatch.setenv("MORROW_MODE", "research")
    monkeypatch.setenv("LLM_PROVIDER", "anthropic")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "offline-test")
    monkeypatch.setenv("MAX_DAILY_LLM_SPEND_USD", "3")
    assert council_mode() == "research"
    token = scheduled.set(True)
    try:
        assert council_mode() == "hybrid"
    finally:
        scheduled.reset(token)
    assert council_mode() == "research"


@pytest.mark.asyncio
async def test_daily_cron_main_marks_the_run_scheduled(monkeypatch):
    from trading_agents.jobs import daily_cron
    from trading_agents.mode import scheduled

    seen = []

    async def fake_main(*args, **kwargs):
        seen.append(scheduled.get())
        return 0

    monkeypatch.setattr(daily_cron, "_main", fake_main)
    assert await daily_cron.main("u", [], force=False) == 0
    assert seen == [True] and scheduled.get() is False
