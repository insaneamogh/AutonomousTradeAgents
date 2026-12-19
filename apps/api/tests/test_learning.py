from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest

from app.services.council.learning import reflect
from app.services.notifications import exit_watch


def test_rule_requires_two_flags_and_independent_later_losses():
    now = datetime.now(UTC)
    start = now - timedelta(days=15)

    def trade(day, bad=False, pnl=-1):
        entered = start + timedelta(days=day)
        return dict(
            strategy="momentum",
            side="BUY",
            regime="bull",
            pnl=pnl,
            entered=entered,
            closed_at=entered + timedelta(hours=1),
            notes="[Late entry] chased",
            reviewed_at=entered + timedelta(hours=2),
            grade="bad" if bad else None,
        )

    trades = [trade(-1, True), trade(0, True)] + [trade(i) for i in range(1, 10)]
    assert not reflect(trades, now)["experiments"][0]["recommend"]
    trades.append(trade(10))
    result = reflect(trades, now)
    assert result["patterns"] == [{"tag": "Late entry", "count": 2}]
    assert result["experiments"][0]["recommend"]
    assert result["experiments"][0]["forward"] == 10
    assert not reflect(trades + [trade(11, pnl=20)], now)["experiments"][0]["recommend"]
    trades[0]["regime"] = "bear"
    assert not reflect(trades, now)["experiments"]


async def test_exit_monitor_visits_each_paper_user_once(monkeypatch):
    from app.services.broker import broker_store

    a, b = uuid4(), uuid4()
    rows = [
        SimpleNamespace(user_id=u, is_paper=p)
        for u, p in [(a, True), (a, True), (b, True), (uuid4(), False)]
    ]
    store = SimpleNamespace(list_active_connections_by_broker=AsyncMock(return_value=rows))
    monkeypatch.setattr(broker_store, "get_broker_store", lambda: store)
    monkeypatch.setattr(exit_watch, "async_session_factory", lambda: None)
    check = AsyncMock(return_value=1)
    monkeypatch.setattr(exit_watch, "collect", check)
    assert await exit_watch.collect_all() == 2
    assert {call.args[1] for call in check.await_args_list} == {a, b}
