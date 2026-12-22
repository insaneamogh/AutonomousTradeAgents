"""Timeline regression for the offline strategy comparison."""

from datetime import date, timedelta
from types import SimpleNamespace

import pytest
from tests.eval import portfolio_replay

from trading_agents.strategies import portfolio_rank


def test_challenger_only_learns_closed_returns(monkeypatch):
    days = [date(2025, 1, 1) + timedelta(days=i) for i in range(12)]
    bars = [SimpleNamespace(day=d, open=100, close=100) for d in days]
    bars[0].open = 1  # The decision day's price cannot be an entry.
    bars[5].close = 102
    monkeypatch.setattr(portfolio_replay, "_load", lambda: dict.fromkeys(("SPY", "AAA"), bars))
    observed = []
    rank = portfolio_rank.rank_candidates

    def capture(pool, history, holdings, equity):
        observed.append(([o.return_pct for o in history], [h["symbol"] for h in holdings]))
        return rank(pool, history, holdings, equity)

    monkeypatch.setattr(portfolio_rank, "rank_candidates", capture)
    rows = [(i, "AAA", "momentum", "long", 1., 1., "tech") for i in (0, 3, 6)]
    closes = portfolio_replay.replay(rows, True)
    assert observed[:2] == [([], []), ([], ["AAA"])]
    assert observed[2] == ([pytest.approx(1.9)], [])
    assert [day for day, _ in closes] == [days[5], days[11]]
