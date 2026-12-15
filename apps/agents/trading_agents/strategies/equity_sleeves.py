"""Two US equity sleeves as `AlphaModel`s: dual momentum and uptrend pullback.

RESEARCH ONLY. Neither is registered in `fit._SCORERS`, so neither can reach
the council or an order. They are measured by `tests/eval/sleeve_backtest.py`
and stay here unregistered until one clears the acceptance bar.

The rules and every constant below were written down before the first run and
are not tuned after it.

    dual_momentum     regime: SPY above its 200-day average AND SPY's 12-month
                      return above T-bills. Rank by 12-1 month return divided
                      by 63-day volatility. Buy from the top fifth, at most 8
                      names and 2 per sector, inverse-volatility weighted,
                      rebalanced every 20 sessions.
    uptrend_pullback  SPY and the stock above their 200-day averages,
                      RSI(2) < 10, close in the bottom fifth of the day's
                      range. Rest a limit 0.25 ATR below the close for one
                      session. Leave on strength or after 7 sessions.

Both read raw bars (`snapshot["bars"]`, `snapshot["benchmark"]`), because the
council's feature blocks carry no RSI(2), closing-range or cross-section field.
"""

from __future__ import annotations

from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from itertools import pairwise
from math import ceil, log, sqrt
from statistics import fmean, stdev
from typing import Any

from engine.alpha import Signal
from engine.features.technicals import DailyBar, atr_wilder, rsi_wilder

YEAR = 252
MONTH = 21

MOM_VOL_DAYS = 63
MOM_TOP_FRACTION = 0.20
MOM_MAX_NAMES = 8
MOM_MAX_PER_SECTOR = 2
MOM_MAX_WEIGHT = 0.25
MOM_TREND_DAYS = 100
MOM_STOP_ATR = 3.5
MOM_REBALANCE_DAYS = 20

PB_RSI_MAX = 10.0
PB_IBS_MAX = 0.20
PB_IBS_EXIT = 0.80
PB_EXIT_SMA = 5
PB_LIMIT_ATR = 0.25
PB_STOP_ATR = 3.0
PB_STOP_PCT = 8.0
PB_MAX_HOLD = 7
PB_MIN_PRICE = 15.0
PB_MIN_DOLLAR_VOLUME = 50_000_000.0

_WARMUP = 100
"""Bars fed to the Wilder averages. The seed's weight after 100 bars is under
0.2% for ATR(14) and nil for RSI(2), so a longer window changes nothing."""


def sma(bars: Sequence[DailyBar], n: int) -> float | None:
    return fmean(b.close for b in bars[-n:]) if len(bars) >= n else None


def atr14(bars: Sequence[DailyBar]) -> float | None:
    return atr_wilder(list(bars[-_WARMUP:]), 14)


def closing_range(bar: DailyBar) -> float | None:
    """Internal bar strength: 0 closed on the low, 1 closed on the high."""
    return (bar.close - bar.low) / (bar.high - bar.low) if bar.high > bar.low else None


def above_200dma(bars: Sequence[DailyBar]) -> bool:
    average = sma(bars, 200)
    return average is not None and bars[-1].close > average


# Dual momentum


@dataclass(frozen=True)
class Ranked:
    symbol: str
    score: float
    vol: float
    in_trend: bool
    """Close above the 100-day average. Below it the sleeve would sell the next
    day, so it does not buy there either."""


@dataclass(frozen=True)
class MomentumView:
    """What the sleeve can see after one close."""

    risk_on: bool
    ranking: tuple[Ranked, ...]
    """Best first, the whole universe."""


def momentum_regime(spy: Sequence[DailyBar], tbill_12m_pct: float) -> bool:
    if len(spy) < YEAR + 1 or not above_200dma(spy):
        return False
    return (spy[-1].close / spy[-1 - YEAR].close - 1.0) * 100.0 > tbill_12m_pct


def rank_momentum(symbol: str, bars: Sequence[DailyBar]) -> Ranked | None:
    """12-month return without the latest month, over 63-day volatility."""
    if len(bars) < YEAR + 1:
        return None
    closes = [b.close for b in bars[-(YEAR + 1) :]]
    if min(closes) <= 0:
        return None
    recent = closes[-(MOM_VOL_DAYS + 1) :]
    vol = stdev(log(b / a) for a, b in pairwise(recent)) * sqrt(YEAR)
    if vol <= 0:
        return None
    ret = closes[-1 - MONTH] / closes[0] - 1.0
    return Ranked(symbol, ret / vol, vol, closes[-1] > fmean(closes[-MOM_TREND_DAYS:]))


def momentum_weights(
    view: MomentumView, sectors: Mapping[str, str], held: Collection[str] = ()
) -> dict[str, float]:
    """Target weights at a rebalance. Holdings still in the top fifth keep
    their slot; new names fill what is left, best first."""
    if not view.risk_on:
        return {}
    top = [r for r in view.ranking[: ceil(len(view.ranking) * MOM_TOP_FRACTION)] if r.in_trend]
    picks: list[Ranked] = []
    used: dict[str, int] = {}
    for r in [r for r in top if r.symbol in held] + [r for r in top if r.symbol not in held]:
        sector = sectors.get(r.symbol, r.symbol)
        if len(picks) < MOM_MAX_NAMES and used.get(sector, 0) < MOM_MAX_PER_SECTOR:
            picks.append(r)
            used[sector] = used.get(sector, 0) + 1
    total = sum(1.0 / r.vol for r in picks)
    return {r.symbol: min(MOM_MAX_WEIGHT, 1.0 / r.vol / total) for r in picks}


class DualMomentum:
    """Cross-sectional, so the day's ranking is computed once and passed in."""

    name = "dual_momentum"
    uses_bars = True

    def __init__(self, views: Mapping[date, MomentumView], sectors: Mapping[str, str]) -> None:
        self._weights = {day: momentum_weights(v, sectors) for day, v in views.items()}

    def evaluate(self, snapshot: dict[str, Any], *, symbol: str) -> Signal:
        bars = snapshot.get("bars") or []
        weights = self._weights.get(bars[-1].day) if bars else None
        if weights is None:
            return Signal.abstain(self.name, symbol, reason="no_cross_section")
        weight = weights.get(symbol)
        if weight is None:
            return Signal(name=self.name, symbol=symbol, value=0.0, reason="not_selected")
        return _long(self.name, symbol, weight, weight=weight)


# Uptrend pullback


class UptrendPullback:
    name = "uptrend_pullback"
    uses_bars = True

    def __init__(self, *, min_dollar_volume: float = PB_MIN_DOLLAR_VOLUME) -> None:
        """`min_dollar_volume` is on the CONSOLIDATED tape. A caller on the IEX
        feed, which sees a few percent of it, must scale the floor down."""
        self._min_dollar_volume = min_dollar_volume

    def evaluate(self, snapshot: dict[str, Any], *, symbol: str) -> Signal:
        bars = snapshot.get("bars") or []
        spy = snapshot.get("benchmark") or []
        if len(bars) < 200 or len(spy) < 200 or bars[-1].day != spy[-1].day:
            return Signal.abstain(self.name, symbol, reason="incomplete_history")
        last = bars[-1]
        ibs = closing_range(last)
        flat = Signal(name=self.name, symbol=symbol, value=0.0, reason="no_setup")
        if ibs is None or ibs >= PB_IBS_MAX or last.close <= PB_MIN_PRICE:
            return flat
        rsi = rsi_wilder([b.close for b in bars[-_WARMUP:]], 2)
        if rsi is None or rsi >= PB_RSI_MAX:
            return flat
        if not (above_200dma(bars) and above_200dma(spy)):
            return flat
        if fmean(b.close * b.volume for b in bars[-20:]) < self._min_dollar_volume:
            return flat
        atr = atr14(bars)
        if not atr:
            return Signal.abstain(self.name, symbol, reason="no_atr")
        return _long(
            self.name, symbol, 1.0 - rsi / PB_RSI_MAX,
            rsi_2=rsi, ibs=ibs, atr=atr, limit=pullback_limit(last.close, atr),
        )


def pullback_limit(close: float, atr: float) -> float:
    return close - PB_LIMIT_ATR * atr


def pullback_stop(entry: float, atr: float) -> float:
    """Catastrophe stop: whichever of 3 ATR and 8% is WIDER. A tight stop sells
    the dip this sleeve exists to buy."""
    return min(entry - PB_STOP_ATR * atr, entry * (1.0 - PB_STOP_PCT / 100.0))


def pullback_exit(bars: Sequence[DailyBar], held_days: int) -> str | None:
    """Named reason to leave, judged on a completed close."""
    average = sma(bars, PB_EXIT_SMA)
    ibs = closing_range(bars[-1])
    if average is not None and bars[-1].close > average:
        return "above_5dma"
    if ibs is not None and ibs > PB_IBS_EXIT:
        return "strong_close"
    return "time_stop" if held_days >= PB_MAX_HOLD else None


def _long(name: str, symbol: str, score: float, **meta: Any) -> Signal:
    return Signal(
        name=name, symbol=symbol, value=min(1.0, max(0.0, score)),
        meta={"strategy_id": name, "direction": "long", "score": score, **meta},
    )
