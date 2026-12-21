"""The daily model call cap against real Postgres, with callers racing."""

from __future__ import annotations

import asyncio

import pytest

from trading_agents import budget
from trading_agents.llm import Model

pytestmark = [pytest.mark.e2e, pytest.mark.usefixtures("e2e_db")]


@pytest.mark.parametrize(
    ("model", "attempts", "usd"),
    [
        (Model.HAIKU, 9, "100"),
        ("gemini-3.1-flash-lite", 100, "0.10"),
    ],
)
async def test_racing_workers_cannot_exceed_the_call_cap(
    monkeypatch: pytest.MonkeyPatch,
    model: str,
    attempts: int,
    usd: str,
) -> None:
    monkeypatch.setattr(budget, "council_mode", lambda: "hybrid")
    monkeypatch.setenv("MAX_DAILY_LLM_CALLS", "5")
    monkeypatch.setenv("MAX_DAILY_LLM_SPEND_USD", usd)
    monkeypatch.delenv("MORROW_USER_DAILY_USD", raising=False)

    async def call(*, refused: bool = False) -> None:
        token = budget._current.set({"role": "event_veto", "user_id": None, "council_run_id": None})
        try:
            await budget.reserve(model, {}, 200)
            if refused:
                await budget.rejected()
        finally:
            budget._current.reset(token)

    await call(refused=True)  # the provider generated nothing, so it costs no slot
    results = await asyncio.gather(*(call() for _ in range(attempts)), return_exceptions=True)
    assert results.count(None) == 5, results
    assert sum(isinstance(r, budget.BudgetBlocked) for r in results) == attempts - 5


async def test_monthly_cap_includes_other_users_and_previous_days(monkeypatch):
    from sqlalchemy import text

    from engine.db import async_session_factory

    monkeypatch.setattr(budget, "council_mode", lambda: "hybrid")
    monkeypatch.setenv("MAX_DAILY_LLM_SPEND_USD", "50")
    monkeypatch.setenv("MAX_MONTHLY_LLM_SPEND_USD", "20")
    token = budget._current.set({"role": "event_veto", "user_id": None, "council_run_id": None})
    try:
        await budget.reserve(Model.HAIKU, {}, 200)
        async with async_session_factory()() as db, db.begin():
            await db.execute(
                text("UPDATE llm_calls SET cost_usd=20,called_at=date_trunc('month',now(),'UTC')")
            )
        with pytest.raises(budget.BudgetBlocked, match="Monthly"):
            await budget.reserve("gemini-3.1-flash-lite", {}, 200)
    finally:
        budget._current.reset(token)


async def test_parallel_analysts_and_chat_share_one_dollar(monkeypatch):
    """A worker may not spend the same remaining cents as another."""
    monkeypatch.setattr(budget, "council_mode", lambda: "hybrid")
    monkeypatch.setenv("MAX_DAILY_LLM_SPEND_USD", "1")
    monkeypatch.setenv("MAX_MONTHLY_LLM_SPEND_USD", "20")
    monkeypatch.delenv("MAX_DAILY_LLM_CALLS", raising=False)
    monkeypatch.delenv("MORROW_USER_DAILY_USD", raising=False)
    monkeypatch.setattr(budget, "compute_cost_usd", lambda **kwargs: 0.125)

    async def reserve(role):
        token = budget._current.set({"role": role, "user_id": None, "council_run_id": None})
        try:
            await budget.reserve(Model.HAIKU, {}, 200)
        finally:
            budget._current.reset(token)

    roles = ["router", "technical", "fundamental", "macro", "chat"] * 3
    results = await asyncio.gather(*(reserve(role) for role in roles), return_exceptions=True)
    assert results.count(None) == 8
    assert sum(isinstance(r, budget.BudgetBlocked) for r in results) == 7
