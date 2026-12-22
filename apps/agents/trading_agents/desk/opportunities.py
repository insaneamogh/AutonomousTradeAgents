"""What the desk may trade right now. Pure functions: no I/O and no model.

Every number a model later sees is computed here. docs/STRATEGY_RESULTS.md has
what each idea did on ten years of data: none is a proven edge.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import date
from itertools import pairwise
from math import sqrt
from statistics import fmean, pstdev
from typing import Any, Literal

from engine.features.technicals import DailyBar, rsi_wilder

Form = Literal["shares", "call", "put"]
Mode = Literal["rising", "choppy", "falling"]

YEAR = 252
STORMY_VOL = 0.25
MACRO_ETFS = ("TLT", "IEF", "GLD", "DBC", "EFA", "EEM", "VNQ")
INDEX_ETFS = ("SPY", "QQQ", "IWM")


@dataclass(frozen=True)
class Kind:
    label: str
    hold: int
    """Typical hold in sessions; 0 means inside the day. The agent may choose
    any length up to `max_hold`."""
    max_hold: int
    stop_pct: float
    forms: tuple[Form, ...]
    direction: Literal["long", "short"] = "long"


KINDS: dict[str, Kind] = {
    "dip": Kind("Sharp dip in a strong stock", 5, 20, 8.0, ("shares", "call")),
    "gap_run": Kind("Strong gap on heavy volume", 15, 40, 8.0, ("shares", "call")),
    "breakout": Kind("New 55-day high on volume", 20, 120, 10.0, ("shares", "call")),
    "leader": Kind("Market leader", 60, 750, 15.0, ("shares",)),
    "steady": Kind("Calm steady riser", 60, 1250, 15.0, ("shares",)),
    "macro": Kind("Rising bond, gold or foreign ETF", 40, 750, 12.0, ("shares",)),
    "bounce": Kind("Index bounce after a panic", 3, 10, 6.0, ("shares", "call")),
    "breakdown": Kind("Weak stock in a falling market", 10, 30, 8.0, ("put",), "short"),
    "day_run": Kind("Running up today", 0, 5, 3.0, ("shares", "call")),
    "day_drop": Kind("Selling off today", 0, 5, 3.0, ("put",), "short"),
}


@dataclass(frozen=True)
class Market:
    as_of: date
    mode: Mode
    spy_vs_200d_pct: float
    spy_vol_pct: float


@dataclass(frozen=True)
class Opportunity:
    id: str
    symbol: str
    kind: str
    score: float
    """Order within its own kind only. Not comparable across kinds."""
    evidence: dict[str, float] = field(default_factory=dict)

    @property
    def rules(self) -> Kind:
        return KINDS[self.kind]


@dataclass(frozen=True)
class Quote:
    """Today so far."""

    price: float
    open: float
    high: float
    low: float
    volume: float


def sma(bars: Sequence[DailyBar], n: int) -> float | None:
    return fmean(b.close for b in bars[-n:]) if len(bars) >= n else None


def change_pct(bars: Sequence[DailyBar], n: int, skip: int = 0) -> float | None:
    if len(bars) < n + 1 or bars[-1 - n].close <= 0:
        return None
    return (bars[-1 - skip].close / bars[-1 - n].close - 1.0) * 100.0


def volatility(bars: Sequence[DailyBar], n: int) -> float | None:
    if len(bars) < n + 1:
        return None
    closes = [b.close for b in bars[-(n + 1) :]]
    return pstdev(b / a - 1.0 for a, b in pairwise(closes)) * sqrt(YEAR)


def close_position(bar: DailyBar) -> float | None:
    return (bar.close - bar.low) / (bar.high - bar.low) if bar.high > bar.low else None


MARKET_BAND_PCT = 2.0
"""SPY this close to its 200-day average is a coin toss, so both sides stay open."""


def market_state(spy: Sequence[DailyBar]) -> Market | None:
    average, vol = sma(spy, 200), volatility(spy, 20)
    if average is None or vol is None:
        return None
    gap = (spy[-1].close / average - 1.0) * 100.0
    mode: Mode = ("falling" if gap < -MARKET_BAND_PCT
                  else "choppy" if gap <= MARKET_BAND_PCT or vol >= STORMY_VOL else "rising")
    return Market(spy[-1].day, mode, round(gap, 2), round(vol * 100.0, 1))


def _found(kind: str, symbol: str, score: float, **evidence: float | None) -> Opportunity:
    return Opportunity(
        f"{kind}:{symbol}", symbol, kind, score,
        {k: round(float(v), 2) for k, v in evidence.items() if v is not None},
    )


def daily_setups(symbol: str, bars: Sequence[DailyBar], market: Market) -> list[Opportunity]:
    """Every daily setup one stock shows at its last completed close."""
    if len(bars) < YEAR + 1 or bars[-1].day != market.as_of or bars[-1].close <= 5:
        return []
    last, before = bars[-1], bars[-2]
    ma20, ma50, ma100, ma200 = (sma(bars, n) or 0.0 for n in (20, 50, 100, 200))
    year = change_pct(bars, YEAR, skip=21) or 0.0
    vol = volatility(bars, 63) or 0.0
    rsi2 = rsi_wilder([b.close for b in bars[-100:]], 2)
    where = close_position(last)
    usual = fmean(b.volume for b in bars[-21:-1])
    surge = last.volume / usual if usual > 0 else 0.0
    above200 = (last.close / ma200 - 1.0) * 100.0
    out: list[Opportunity] = []
    if market.mode != "falling":
        if last.close > ma200 and last.close > 15 and rsi2 is not None and rsi2 < 10 \
                and where is not None and where < 0.2:
            out.append(_found("dip", symbol, 10 - rsi2, rsi_2=rsi2, close_in_range=where,
                              above_200d_pct=above200, change_5d_pct=change_pct(bars, 5)))
        if last.close > ma100 and year > 0 and vol > 0:
            out.append(_found("leader", symbol, year / vol, return_12m_pct=year,
                              volatility_pct=vol * 100, above_200d_pct=above200))
        if last.close > ma200 and year > 0 and vol > 0.08:
            out.append(_found("steady", symbol, -vol, volatility_pct=vol * 100,
                              return_12m_pct=year, above_200d_pct=above200))
        high55 = max(b.high for b in bars[-56:-1])
        if last.close > high55 and surge > 1.5 and last.close > ma200:
            out.append(_found("breakout", symbol, surge, above_55d_high_pct=(last.close / high55 - 1) * 100,
                              volume_multiple=surge, above_200d_pct=above200))
    gap = (last.open / before.close - 1.0) * 100.0
    if 4 <= gap <= 15 and surge > 2.5 and where is not None and where > 0.65 \
            and last.close > last.open and last.close > ma50 and market.mode != "falling":
        out.append(_found("gap_run", symbol, surge, gap_pct=gap, volume_multiple=surge,
                          close_in_range=where))
    if market.mode != "rising" and last.close < ma20 < ma50 < ma200 \
            and ma50 < (sma(bars[:-10], 50) or 0.0):
        month = change_pct(bars, 21) or 0.0
        out.append(_found("breakdown", symbol, -month, change_1m_pct=month,
                          below_50d_pct=(last.close / ma50 - 1) * 100, volatility_pct=vol * 100))
    return out


def fund_setups(symbol: str, bars: Sequence[DailyBar], market: Market) -> list[Opportunity]:
    if len(bars) < 201 or bars[-1].day != market.as_of:
        return []
    ma100 = sma(bars, 100) or 0.0
    quarter = change_pct(bars, 63) or 0.0
    if symbol in MACRO_ETFS and bars[-1].close > ma100 and quarter > 0:
        return [_found("macro", symbol, quarter, change_3m_pct=quarter,
                       above_100d_pct=(bars[-1].close / ma100 - 1) * 100)]
    rsi2 = rsi_wilder([b.close for b in bars[-100:]], 2)
    if symbol in INDEX_ETFS and rsi2 is not None and rsi2 < 5:
        return [_found("bounce", symbol, 5 - rsi2, rsi_2=rsi2, change_5d_pct=change_pct(bars, 5))]
    return []


def day_setups(
    symbol: str, bars: Sequence[DailyBar], quote: Quote, spy_day_pct: float
) -> list[Opportunity]:
    """Moves happening now, against yesterday's close."""
    ma50 = sma(bars, 50)
    if ma50 is None or min(quote.price, quote.open, quote.low) <= 5 or quote.high <= quote.low:
        return []
    day = (quote.price / bars[-1].close - 1.0) * 100.0
    where = (quote.price - quote.low) / (quote.high - quote.low)
    facts = {"day_change_pct": day, "place_in_day_range": where, "spy_day_pct": spy_day_pct,
             "vs_50d_pct": (quote.price / ma50 - 1.0) * 100.0}
    if 2.5 <= day <= 12 and quote.price > quote.open and where > 0.8 and spy_day_pct > 0 \
            and quote.price > ma50:
        return [_found("day_run", symbol, day, **facts)]
    if -12 <= day <= -3 and quote.price < quote.open and where < 0.2 and spy_day_pct < 0 \
            and quote.price < ma50:
        return [_found("day_drop", symbol, -day, **facts)]
    return []


def balance(found: Sequence[Opportunity], limit: int = 24) -> list[Opportunity]:
    """Best of each kind in turn, so one crowded kind cannot hide the rest.
    A symbol appears once, under the first kind that reaches it."""
    queues = {
        k: sorted((o for o in found if o.kind == k), key=lambda o: (-o.score, o.symbol)) for k in KINDS
    }
    out: list[Opportunity] = []
    seen: set[str] = set()
    while len(out) < limit and any(queues.values()):
        for queue in queues.values():
            while queue and queue[0].symbol in seen:
                queue.pop(0)
            if queue and len(out) < limit:
                out.append(queue.pop(0))
                seen.add(out[-1].symbol)
    return out


def exit_rule(kind: str, bars: Sequence[DailyBar]) -> str | None:
    """The setup's own reason to leave, on a completed close."""
    if not bars:
        return None
    close = bars[-1].close

    def crossed(n: int, *, above: bool) -> bool:
        average = sma(bars, n)
        return average is not None and (close > average if above else close < average)

    if kind in ("dip", "bounce") and crossed(5, above=True):
        return "Recovered above its 5-day average"
    if kind in ("leader", "macro", "breakout") and crossed(100 if kind != "breakout" else 50, above=False):
        return "Closed below its trend average"
    if kind == "steady" and crossed(200, above=False):
        return "Closed below its 200-day average"
    if kind == "breakdown" and crossed(20, above=True):
        return "Closed back above its 20-day average"
    return None


def as_prompt(o: Opportunity, forms: Sequence[Form]) -> dict[str, Any]:
    r = o.rules
    return {"id": o.id, "symbol": o.symbol, "setup": r.label,
            "direction": "up" if r.direction == "long" else "down",
            "typical_hold": "hours" if r.hold == 0 else f"{r.hold} sessions",
            "forms": list(forms), "evidence": o.evidence}
