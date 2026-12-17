"""The daily model call cap against real Postgres, with callers racing."""

from __future__ import annotations

import asyncio

import pytest

from trading_agents import budget
from trading_agents.llm import Model

pytestmark = [pytest.mark.e2e, pytest.mark.usefixtures("e2e_db")]


@pytest.mark.parametrize(("model", "attempts", "usd"), [
    (Model.HAIKU, 9, "100"),
    ("gemini-3.1-flash-lite", 100, "0.10"),
])
async def test_racing_workers_cannot_exceed_the_call_cap(
    monkeypatch: pytest.MonkeyPatch, model: str, attempts: int, usd: str,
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
