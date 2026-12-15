"""The two equity sleeves and the harness that judges them.

The result these lock in: both sleeves clear the ABSOLUTE bar and neither
beats holding the same basket. If `test_neither_sleeve_beats_its_own_basket`
ever fails, read `python -m tests.eval.sleeve_backtest` before celebrating.
"""

from __future__ import annotations

import random
import statistics as st
from dataclasses import replace
from datetime import date, timedelta
from itertools import pairwise

import pytest
from tests.eval.signal_backtest import _US_SPLITS, _load, split_adjust
from tests.eval.sleeve_backtest import (
    SECTORS,
    Market,
    MomentumSleeve,
    PullbackSleeve,
    momentum_views,
    simulate,
)

from engine.alpha import AlphaModel, Signal
from engine.features.technicals import DailyBar
from trading_agents.strategies.equity_sleeves import (
    YEAR,
    DualMomentum,
    MomentumView,
    Ranked,
    UptrendPullback,
    atr14,
    momentum_regime,
    momentum_weights,
    pullback_exit,
    pullback_limit,
    pullback_stop,
    rank_momentum,
)


def _bars(closes: list[float], *, volume: float = 1e7) -> list[DailyBar]:
    day = date(2024, 1, 1)
    return [
        DailyBar(day + timedelta(days=i), c, c * 1.01, c * 0.99, c, volume)
        for i, c in enumerate(closes)
    ]


@pytest.fixture(scope="module")
def mkt() -> Market:
    return Market.build(_load())


@pytest.fixture(scope="module")
def views(mkt: Market) -> dict[date, MomentumView]:
    return momentum_views(mkt)


# The fixture's splits


def test_every_split_in_the_fixture_is_adjusted() -> None:
    """Unadjusted, NVDA 'lost' 90% overnight on 2024-06-10. Real overnight
    moves in this universe stay inside -30%/+40%, all of them earnings."""
    for sym, bars in _load().items():
        for a, b in pairwise(bars):
            assert 0.65 < b.open / a.close < 1.45, f"{sym} {b.day}"


def test_split_adjusting_twice_changes_nothing() -> None:
    """So a fixture re-fetched with `adjustment=split` is not divided again."""
    nvda = _load()["NVDA"]
    assert split_adjust(nvda, _US_SPLITS["NVDA"]) == nvda


# Dual momentum


def _view(n: int = 50, *, risk_on: bool = True) -> MomentumView:
    return MomentumView(risk_on, tuple(Ranked(f"S{i}", 50.0 - i, 0.2, True) for i in range(n)))


def test_momentum_ignores_the_latest_month() -> None:
    wobble = [1.0 + 0.001 * (i % 2) for i in range(YEAR + 1)]
    late = [100.0 * w for w in wobble[:-21]] + [150.0 * w for w in wobble[-21:]]
    ranked = rank_momentum("X", _bars(late))
    assert ranked is not None and abs(ranked.score) < 0.01


def test_momentum_holds_at_most_two_per_sector_from_the_top_fifth() -> None:
    sectors = {f"S{i}": "tech" if i < 5 else f"other{i}" for i in range(50)}
    assert set(momentum_weights(_view(), sectors)) == {"S0", "S1", "S5", "S6", "S7", "S8", "S9"}


def test_momentum_keeps_a_holding_still_in_the_top_fifth() -> None:
    """S9 ranks tenth: not bought fresh into 8 slots, kept if already held."""
    assert "S9" not in momentum_weights(_view(), {})
    assert "S9" in momentum_weights(_view(), {}, held={"S9"})
    assert "S10" not in momentum_weights(_view(), {}, held={"S10"})


def test_momentum_weights_are_inverse_to_volatility_and_capped() -> None:
    calm, wild = Ranked("CALM", 2.0, 0.1, True), Ranked("WILD", 1.0, 0.3, True)
    rest = tuple(Ranked(f"S{i}", 0.5, 0.15, True) for i in range(38))
    w = momentum_weights(MomentumView(True, (calm, wild, *rest)), {})
    assert w["CALM"] == pytest.approx(3 * w["WILD"]) and sum(w.values()) == pytest.approx(1.0)
    assert max(momentum_weights(_view(5), {}).values()) == 0.25


def test_momentum_is_in_cash_when_the_regime_is_off() -> None:
    assert momentum_weights(_view(risk_on=False), {}) == {}
    rising = _bars([100.0 * 1.0002**i for i in range(YEAR + 1)])  # about +5% a year
    assert momentum_regime(rising, 4.0)
    assert not momentum_regime(rising, 6.0), "T-bills paid more"
    assert not momentum_regime(_bars([100.0 + i for i in range(YEAR)] + [50.0]), 0.0)


def test_momentum_abstains_without_a_ranking_for_the_day() -> None:
    model = DualMomentum({}, SECTORS)
    assert isinstance(model, AlphaModel)
    assert model.evaluate({"bars": _bars([100.0])}, symbol="X").abstained


# Uptrend pullback


def _dip() -> list[DailyBar]:
    """A year of steady gains, then three hard down days closing on the low."""
    bars = _bars([100.0 * 1.002**i for i in range(250)] + [160.0, 157.0, 154.0])
    return [*bars[:-1], replace(bars[-1], high=158.0, low=153.9)]


def _call(bars: list[DailyBar], spy: list[DailyBar] | None = None, **kw: float) -> Signal:
    spy = spy or _bars([100.0 + i for i in range(len(bars))])
    return UptrendPullback(**kw).evaluate({"bars": bars, "benchmark": spy}, symbol="X")


def test_pullback_buys_a_dip_in_an_uptrend() -> None:
    sig = _call(_dip())
    assert sig.direction == "long" and sig.meta["rsi_2"] < 10 and sig.meta["ibs"] < 0.2
    assert sig.meta["limit"] < 154.0


@pytest.mark.parametrize("case", ["strong_close", "no_dip", "spy_downtrend", "stock_downtrend",
                                  "cheap", "illiquid"])
def test_each_pullback_gate_blocks_on_its_own(case: str) -> None:
    bars, spy, kw = _dip(), None, {}
    if case == "strong_close":
        bars[-1] = replace(bars[-1], low=145.0)
    elif case == "no_dip":
        bars = [*bars[:-3], *(replace(b, close=166.0 + i, low=165.9 + i, high=170.0 + i)
                              for i, b in enumerate(bars[-3:]))]
    elif case == "spy_downtrend":
        spy = _bars([400.0 - i for i in range(len(bars))])
    elif case == "stock_downtrend":
        bars = [*(replace(b, close=300.0, high=303.0, low=297.0) for b in bars[:-3]), *bars[-3:]]
    elif case == "cheap":
        bars = [replace(b, open=b.open / 20, high=b.high / 20, low=b.low / 20, close=b.close / 20,
                        volume=b.volume * 20) for b in bars]
    else:
        kw = {"min_dollar_volume": 1e10}
    sig = _call(bars, spy, **kw)
    assert sig.value == 0.0 and not sig.abstained and not sig.meta


def test_pullback_abstains_on_stale_or_short_history() -> None:
    assert _call(_dip()[-100:]).abstained
    assert _call(_dip(), _bars([100.0 + i for i in range(400)])).abstained


def test_pullback_exits() -> None:
    weak = _bars([110.0, 108.0, 106.0, 104.0, 102.0])
    assert pullback_exit(weak, 1) is None
    assert pullback_exit(weak, 7) == "time_stop"
    assert pullback_exit([*weak, replace(weak[-1], close=120.0)], 1) == "above_5dma"
    assert pullback_exit([*weak[:-1], replace(weak[-1], low=98.0, high=102.1)], 1) == "strong_close"


def test_the_pullback_stop_is_the_wider_of_the_two() -> None:
    assert pullback_stop(100.0, 1.0) == pytest.approx(92.0)
    assert pullback_stop(100.0, 5.0) == pytest.approx(85.0)


# The harness


class _Picker:
    """Buys what `choose(symbol, day_index)` says, through the pullback's
    own limits, exits and slots."""

    name = "picker"

    def __init__(self, mkt: Market, choose) -> None:
        self.index = {b.day: i for i, b in enumerate(mkt.spy)}
        self.choose = choose

    def evaluate(self, snapshot: dict, *, symbol: str) -> Signal:
        bars = snapshot["bars"]
        atr = atr14(bars)
        return Signal(
            name=self.name, symbol=symbol, value=self.choose(symbol, self.index[bars[-1].day]),
            meta={"atr": atr, "limit": pullback_limit(bars[-1].close, atr)},
        )


def test_the_harness_sees_skill_and_does_not_invent_it(mkt: Market) -> None:
    """Without this, a FAIL below could just mean a blind harness."""
    last = len(mkt.spy) - 4

    def foresight(sym: str, i: int) -> float:
        if i >= last:
            return 0.0
        gain = [r[i + 3].close / r[i + 1].close - 1 for r in mkt.stocks.values()]
        rows = mkt.stocks[sym]
        edge = rows[i + 3].close / rows[i + 1].close - 1 - st.mean(gain)
        return min(1.0, edge * 5) if edge > 0.02 else 0.0

    assert simulate(mkt, PullbackSleeve(_Picker(mkt, foresight))).verdict().passed

    # Averaged over seeds and scaled by money at risk. Controlling a filled
    # limit with the plain session return instead reads about +3 bp a day.
    drift = []
    for seed in range(4):
        rng = random.Random(seed)
        guess = simulate(mkt, PullbackSleeve(_Picker(
            mkt, lambda s, i, rng=rng: rng.random() if rng.random() < 0.03 else 0.0)))
        assert not guess.verdict().passed
        drift.append(1e4 * st.mean(guess.excess) / st.mean(guess.exposure))
    assert abs(st.mean(drift)) < 2.0, "random picks must show no gross excess"


@pytest.mark.parametrize("kind", ["momentum", "pullback"])
def test_the_future_cannot_change_the_past(mkt: Market, views, kind: str) -> None:
    """Rewrite every bar after a cut-off; nothing before it may move."""
    cut = YEAR + 260

    def warp(rows: list[DailyBar], k: float) -> list[DailyBar]:
        return rows[:cut] + [
            replace(b, open=b.open * k, high=b.high * k, low=b.low * k, close=b.close * k)
            for b in rows[cut:]
        ]

    other = Market(warp(mkt.spy, 0.5), {
        s: warp(r, 0.5 + 0.1 * (n % 10)) for n, (s, r) in enumerate(mkt.stocks.items())
    })

    def early(m: Market) -> list[float]:
        sleeve = MomentumSleeve(views if m is mkt else momentum_views(m)) \
            if kind == "momentum" else PullbackSleeve()
        return simulate(m, sleeve).returns[: cut - YEAR - 1]

    before = early(mkt)
    assert any(before) and early(other) == before


def test_neither_sleeve_beats_its_own_basket(mkt: Market, views) -> None:
    """THE result (2026-12-15). Both pass on absolute return, which is the
    market. Against the same basket at the same moments, neither does."""
    for sleeve in (MomentumSleeve(views), PullbackSleeve()):
        verdict = simulate(mkt, sleeve).verdict()
        assert verdict.n >= 100
        assert not verdict.passed and abs(verdict.t_stat) < 1.0, verdict.line()


def test_the_sleeves_cannot_reach_an_order() -> None:
    from trading_agents.strategies import STRATEGY_REGISTRY
    from trading_agents.strategies.fit import _SCORERS

    assert not {"dual_momentum", "uptrend_pullback"} & (set(_SCORERS) | set(STRATEGY_REGISTRY))
