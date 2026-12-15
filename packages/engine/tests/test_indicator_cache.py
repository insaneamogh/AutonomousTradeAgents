"""Only equal bar inputs can share math across account runs."""

from dataclasses import replace
from datetime import date, timedelta
from unittest.mock import AsyncMock

import pytest

from engine.features.provider import RealFeatureProvider, _indicators, _relative_statistics
from engine.features.technicals import DailyBar, InsufficientBarsError


def _history():
    return [
        DailyBar(date(2025, 1, 1) + timedelta(days=i), 100 + i, 102 + i, 99 + i, 101 + i, 2500 + i)
        for i in range(90)
    ]


def _provider(account, equity):
    bars = AsyncMock()
    bars.symbol_bars = _history()
    bars.benchmark_bars = _history()
    bars.daily_bars.side_effect = lambda sym, **kw: (
        bars.benchmark_bars if sym == "SPY" else bars.symbol_bars
    )
    return RealFeatureProvider(
        bars=bars, equity_resolver=AsyncMock(return_value=equity), execution_account={"id": account}
    )


async def test_equal_bars_share_only_immutable_math():
    _indicators.cache_clear()
    _relative_statistics.cache_clear()
    first = _provider("a", 100)
    second = _provider("b", 500)
    one = await first("AAPL")
    for name in ("technicals", "patterns", "quant"):
        one[name].clear()
    two = await second("AAPL")
    assert first.bars.daily_bars.await_count == second.bars.daily_bars.await_count == 2
    assert one["execution_account"]["id"] == "a" and two["execution_account"]["id"] == "b"
    assert one["portfolio_equity"] == 100 and two["portfolio_equity"] == 500
    assert _indicators.cache_info().hits == _relative_statistics.cache_info().hits == 1
    assert all(two[key] for key in ("technicals", "patterns", "quant"))
    assert _indicators.cache_info().maxsize == _relative_statistics.cache_info().maxsize == 128

    # A benchmark revision invalidates only the benchmark-dependent statistics.
    benchmark = second.bars.benchmark_bars
    benchmark[-1] = replace(benchmark[-1], close=189.5)
    three = await second("AAPL")
    assert three["quant"] != two["quant"]
    assert _relative_statistics.cache_info().misses == 2
    assert _indicators.cache_info().hits == 2

    # A historical correction invalidates all three blocks, even with the same close date.
    history = second.bars.symbol_bars
    history[-2] = replace(history[-2], close=188.5)
    four = await second("AAPL")
    assert four["technicals"] != three["technicals"]
    assert _relative_statistics.cache_info().misses == 3
    assert _indicators.cache_info().misses == 2


async def test_short_history_holds_before_benchmark_read():
    provider = _provider("a", 100)
    provider.bars.symbol_bars = _history()[:20]
    with pytest.raises(InsufficientBarsError):
        await provider("AAPL")
    provider.bars.daily_bars.assert_awaited_once_with("AAPL")
