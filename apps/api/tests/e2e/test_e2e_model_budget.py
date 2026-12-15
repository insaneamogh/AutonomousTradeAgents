"""The daily model call cap against real Postgres, with callers racing."""

from __future__ import annotations

import asyncio

import pytest

from trading_agents import budget
from trading_agents.llm import Model

pytestmark = [pytest.mark.e2e, pytest.mark.usefixtures("e2e_db")]


async def test_racing_workers_cannot_exceed_the_call_cap(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(budget, "council_mode", lambda: "hybrid")
    monkeypatch.setenv("MAX_DAILY_LLM_CALLS", "5")
    monkeypatch.setenv("MAX_DAILY_LLM_SPEND_USD", "100")
    monkeypatch.delenv("MORROW_USER_DAILY_USD", raising=False)

    async def call(*, refused: bool = False) -> None:
        token = budget._current.set({"role": "event_veto", "user_id": None, "council_run_id": None})
        try:
            await budget.reserve(Model.HAIKU, {}, 200)
            if refused:
                await budget.rejected()
        finally:
            budget._current.reset(token)

    await call(refused=True)  # the provider generated nothing, so it costs no slot
    results = await asyncio.gather(*(call() for _ in range(9)), return_exceptions=True)
    assert results.count(None) == 5, results
    assert sum(isinstance(r, budget.BudgetBlocked) for r in results) == 4
