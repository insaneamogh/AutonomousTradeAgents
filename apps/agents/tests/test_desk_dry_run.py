"""The dry run is the only way to see what the desk would be offered while the market is shut."""

from __future__ import annotations

from datetime import date, timedelta

from engine.features.technicals import DailyBar
from trading_agents.desk import data, dry_run


async def test_it_lists_a_stock_and_a_fund_setup(monkeypatch, capsys):
    def rising(jump: float = 0.0, volume: float = 1_000.0) -> list[DailyBar]:
        first = date(2026, 1, 1)
        bars = [DailyBar(first + timedelta(days=i), c, c + 0.5, c - 0.5, c, 1_000.0)
                for i in range(299) for c in [100 + i * 0.1]]
        c = bars[-1].close + 0.1 + jump
        return [*bars, DailyBar(first + timedelta(days=299), c, c + 0.5, c - 0.5, c, volume)]

    async def universe(_today):
        return ["NEWHIGH"]

    async def daily(_symbols, _today):
        return {"SPY": rising(), "NEWHIGH": rising(5.0, 3_000.0), "GLD": rising()}

    async def nothing(*_args):
        return {}

    monkeypatch.setattr(data, "build_universe", universe)
    monkeypatch.setattr(data, "daily_bars", daily)
    monkeypatch.setattr(data, "quotes", nothing)
    monkeypatch.setattr(data, "headlines", nothing)

    await dry_run.run(agent=False, limit=300)

    shown = capsys.readouterr().out
    assert "high_year:NEWHIGH" in shown
    assert "macro:GLD" in shown
