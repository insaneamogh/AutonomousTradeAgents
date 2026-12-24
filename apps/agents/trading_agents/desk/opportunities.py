"""What the desk may trade right now. Pure functions: no I/O and no model.

Every number a model later sees is computed here. docs/STRATEGY_RESULTS.md has
what each idea did on ten years of data, and what was dropped for losing.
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
CASH_FUND = "SPY"
"""Idle cash sits here (services/orders/cash_fund.py), so no setup trades it."""
US_FUNDS = ("QQQ", "IWM", "DIA", "MDY", "XLK", "XLF", "XLE", "XLV", "XLI", "XLY", "XLP", "XLU", "XLB",
            "XLRE", "SMH", "SOXX", "XBI", "KRE", "XHB", "XRT", "IYT")
STOCK_FUNDS = (*US_FUNDS, "IBB", "ITB", "XOP", "GDX", "EWZ", "EWJ", "FXI", "INDA", "EFA", "EEM", "EWG",
               "EWY", "ARKK", "VNQ")
FUNDS = tuple(sorted({CASH_FUND, *STOCK_FUNDS, *MACRO_ETFS}))


@dataclass(frozen=True)
class Kind:
    label: str
    hold: int
    """Typical hold in sessions. The agent may choose any length up to `max_hold`."""
    max_hold: int
    stop_pct: float
    """Loss at the day's close that ends the trade. See `closed_past_stop`."""
    forms: tuple[Form, ...]
    direction: Literal["long", "short"] = "long"
    tested: str = "Untested."
    """What docs/STRATEGY_RESULTS.md measured. The agent and the app both see it."""
    offered: bool = True
    """False: no new trades. Ones already open still leave on their own rule."""


KINDS: dict[str, Kind] = {
    "high_year": Kind(
        "New one-year high on heavy volume", 20, 60, 10.0, ("shares", "call"),
        tested="The strongest setup. 1,891 past trades: +1.3% each after costs, 50% won, ahead of SPY "
               "in both halves of ten years. Profits came from a few big winners, so breadth helps.",
    ),
    "gap_run": Kind(
        "Strong gap on heavy volume", 15, 40, 8.0, ("shares",),
        tested="426 past trades: +0.7% each, 46% won, about level with SPY.",
    ),
    "bounce": Kind(
        "Fund bounce after a sharp fall", 4, 10, 8.0, ("shares",),
        tested="4,237 past trades: about +0.3% each after costs in three to four days, 67% won, positive in "
               "both halves of ten years. About what SPY made over the same days, and as part of the "
               "whole account it earned less than the SPY sold to pay for it.",
        offered=False,
    ),
    "fade": Kind(
        "Fund that jumped too fast in a downtrend", 4, 10, 6.0, ("shares",), "short",
        tested="323 past trades sold short: +0.6% each after costs, 63% won. Weak evidence, keep it rare.",
    ),
    "macro": Kind(
        "Rising bond, gold or foreign ETF", 40, 750, 12.0, ("shares",),
        tested="Trend-following ETFs earned less than SPY with half its worst fall.",
    ),
    "day_run": Kind(
        "Strong move today with the market", 5, 10, 8.0, ("shares",),
        tested="33,992 past trades: +0.2% each after costs, 0.15% behind SPY over the same days, behind "
               "it in both halves of ten years and in every kind of market.",
        offered=False,
    ),
}


EMERGENCY_STOP = 2.0
"""The stop resting at the broker sits this many times further away than `stop_pct`. Many
falls through a near stop recover by the close, so the near one is judged on closes only."""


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
    if market.mode == "falling":
        return []
    last, before = bars[-1], bars[-2]
    ma50, ma200 = sma(bars, 50) or 0.0, sma(bars, 200) or 0.0
    usual = fmean(b.volume for b in bars[-21:-1])
    surge = last.volume / usual if usual > 0 else 0.0
    above200 = (last.close / ma200 - 1.0) * 100.0
    high = max(b.high for b in bars[-YEAR - 1 : -1])
    if last.close > high and surge > 1.5 and last.close > ma200:
        return [_found("high_year", symbol, surge, above_year_high_pct=(last.close / high - 1) * 100,
                       volume_multiple=surge, above_200d_pct=above200,
                       return_12m_pct=change_pct(bars, YEAR))]
    gap = (last.open / before.close - 1.0) * 100.0
    where = close_position(last)
    if 4 <= gap <= 15 and surge > 2.5 and where is not None and where > 0.65 \
            and last.close > last.open and last.close > ma50:
        return [_found("gap_run", symbol, surge, gap_pct=gap, volume_multiple=surge,
                       close_in_range=where, above_200d_pct=above200)]
    return []


def fund_setups(symbol: str, bars: Sequence[DailyBar], market: Market) -> list[Opportunity]:
    if len(bars) < 201 or bars[-1].day != market.as_of:
        return []
    last, out = bars[-1], []
    ma100, ma200 = sma(bars, 100) or 0.0, sma(bars, 200) or 0.0
    above200 = (last.close / ma200 - 1) * 100
    rsi2 = rsi_wilder([b.close for b in bars[-100:]], 2)
    if symbol in STOCK_FUNDS and rsi2 is not None:
        day, where = change_pct(bars, 1) or 0.0, close_position(last)
        washed_out = last.close > ma200 and day < -1 and where is not None and where < 0.1
        facts = {"rsi_2": rsi2, "change_1d_pct": day, "change_5d_pct": change_pct(bars, 5),
                 "above_200d_pct": above200}
        if rsi2 < 5 or washed_out:
            out.append(_found("bounce", symbol, 100 - rsi2, **facts))
        elif rsi2 > 95 and last.close < ma200 and symbol in US_FUNDS:
            out.append(_found("fade", symbol, rsi2, **facts))
    quarter = change_pct(bars, 63) or 0.0
    if symbol in MACRO_ETFS and last.close > ma100 and quarter > 0:
        out.append(_found("macro", symbol, quarter, change_3m_pct=quarter,
                          above_100d_pct=(last.close / ma100 - 1) * 100))
    return out


def with_today(bars: Sequence[DailyBar], quote: Quote, day: date) -> list[DailyBar]:
    """The day so far as the last bar, for a decision made just before the close."""
    return [*bars, DailyBar(day, quote.open, max(quote.high, quote.price), min(quote.low, quote.price),
                            quote.price, quote.volume)]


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
    return []


def balance(found: Sequence[Opportunity], limit: int = 24) -> list[Opportunity]:
    """Best of each kind in turn, so one crowded kind cannot hide the rest.
    A symbol appears once, under the first kind that reaches it."""
    queues = {
        k: sorted((o for o in found if o.kind == k), key=lambda o: (-o.score, o.symbol))
        for k, rules in KINDS.items() if rules.offered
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

    if kind == "bounce" and crossed(5, above=True):
        return "Recovered above its 5-day average"
    if kind == "high_year" and crossed(50, above=False):
        return "Closed below its 50-day average"
    if kind == "macro" and crossed(100, above=False):
        return "Closed below its 100-day average"
    if kind == "fade" and crossed(5, above=False):
        return "Fell back below its 5-day average"
    return None


def closed_past_stop(kind: str, bars: Sequence[DailyBar], entry: float) -> str | None:
    """The setup's stop, on a completed close. ``entry`` must be adjusted for splits, as
    ``bars`` are: the broker's average price is, a saved fill price is not."""
    if not bars or entry <= 0 or kind not in KINDS:
        return None
    rules = KINDS[kind]
    way = 1 if rules.direction == "long" else -1
    loss = -way * (bars[-1].close / entry - 1) * 100
    return f"Closed {loss:.1f}% down, past its {rules.stop_pct:g}% stop" if loss >= rules.stop_pct else None


def as_prompt(o: Opportunity, forms: Sequence[Form]) -> dict[str, Any]:
    r = o.rules
    return {"id": o.id, "symbol": o.symbol, "setup": r.label,
            "direction": "up" if r.direction == "long" else "down",
            "typical_hold": f"{r.hold} sessions",
            "forms": list(forms), "tested": r.tested, "evidence": o.evidence}
