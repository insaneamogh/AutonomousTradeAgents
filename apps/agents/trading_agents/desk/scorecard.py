"""Is the model adding anything? Pure functions: no I/O and no model.

Every setup the model was asked about is followed by the setup's own rules: its exit,
its stop at the close, its emergency stop and its typical hold. Taken and refused setups
are measured the same way, so the only difference between the groups is the choice.

What the account really made is counted apart, in dollars, because there the model also
chose the form, the hold and some of the exits.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from math import sqrt
from statistics import fmean, variance
from typing import Any

from engine.features.technicals import DailyBar
from trading_agents.desk.opportunities import (
    EMERGENCY_STOP,
    KINDS,
    closed_past_stop,
    exit_rule,
)

COST_PCT = 0.1
"""A round trip, as in the backtests."""
ENOUGH = 20
"""Finished setups needed on each side before the two are compared."""
_LOOKBACK = 260


@dataclass(frozen=True)
class Setup:
    day: date
    symbol: str
    kind: str
    picked: bool
    price: float
    spy_price: float
    ref_day: date
    ref_close: float
    spy_ref_close: float


@dataclass(frozen=True)
class Result:
    setup: Setup
    gain_pct: float
    vs_spy_pct: float
    """What the trade added. A long is paid for by selling SPY, so SPY's move is taken
    off. A short needs no SPY sold, so all of its result counts."""
    finished: bool
    end: date


def adjusted(price: float, ref_day: date, ref_close: float, bars: Sequence[DailyBar]) -> float | None:
    """An old price on today's split and dividend adjusted scale."""
    now = next((b.close for b in reversed(bars) if b.day == ref_day), None)
    return price * now / ref_close if now and ref_close > 0 else None


def follow(setup: Setup, bars: Sequence[DailyBar], spy: Sequence[DailyBar]) -> Result | None:
    """None until the setup has seen one close, or when its history is gone."""
    entry = adjusted(setup.price, setup.ref_day, setup.ref_close, bars)
    spy_entry = adjusted(setup.spy_price, setup.ref_day, setup.spy_ref_close, spy)
    start = next((i for i, b in enumerate(bars) if b.day >= setup.day), None)
    if not entry or not spy_entry or start is None or setup.kind not in KINDS:
        return None
    rules = KINDS[setup.kind]
    way = 1 if rules.direction == "long" else -1
    stop = entry * (1 - way * rules.stop_pct * EMERGENCY_STOP / 100)
    out, end, finished = bars[-1].close, bars[-1].day, False
    for i in range(start, len(bars)):
        bar, so_far = bars[i], bars[max(0, i + 1 - _LOOKBACK) : i + 1]
        # On the first day the low may have come before the purchase.
        if i > start and way * ((bar.low if way > 0 else bar.high) - stop) <= 0:
            out = min(bar.open, stop) if way > 0 else max(bar.open, stop)
        elif exit_rule(setup.kind, so_far) or closed_past_stop(setup.kind, so_far, entry) \
                or i - start >= rules.hold:
            out = bar.close
        else:
            continue
        end, finished = bar.day, True
        break
    spy_out = next((b.close for b in reversed(spy) if b.day == end), None)
    if spy_out is None:
        return None
    gain = way * (out / entry - 1) * 100 - COST_PCT
    spy_move = (spy_out / spy_entry - 1) * 100
    return Result(setup, gain, gain - (spy_move if way > 0 else 0.0), finished, end)


def once(results: Iterable[Result]) -> list[Result]:
    """A setup shown again while its first trade would still be open is not a second trade."""
    out: list[Result] = []
    last: dict[str, Result] = {}
    for r in sorted(results, key=lambda r: r.setup.day):
        before = last.get(r.setup.symbol)
        if before is None or (before.finished and r.setup.day > before.end):
            last[r.setup.symbol] = r
            out.append(r)
    return out


def summary(results: Sequence[Result]) -> dict[str, Any]:
    return {
        "setups": len(results), "finished": sum(r.finished for r in results),
        "gainPct": round(fmean(r.gain_pct for r in results), 2) if results else None,
        "vsSpyPct": round(fmean(r.vs_spy_pct for r in results), 2) if results else None,
    }


def _points(x: float) -> str:
    return f"{abs(x):.1f} points"


def verdict(taken: Sequence[Result], refused: Sequence[Result]) -> dict[str, str]:
    """Judged on finished setups only. "Clear" is two standard errors, and setups that ran
    over the same days are not independent, so read it as a hint and not as proof."""
    a = [r.vs_spy_pct for r in taken if r.finished]
    b = [r.vs_spy_pct for r in refused if r.finished]
    if min(len(a), len(b)) < ENOUGH:
        return {"state": "early", "text": (
            f"Too early to judge. {len(a)} taken and {len(b)} refused setups have finished, "
            f"and it needs {ENOUGH} of each.")}
    gap, noise = fmean(a) - fmean(b), sqrt(variance(a) / len(a) + variance(b) / len(b))
    against = f"Against SPY, its trades {'gained' if fmean(a) >= 0 else 'lost'} {_points(fmean(a))} each."
    if abs(gap) < 2 * noise:
        return {"state": "unclear", "text": f"No clear difference between what the AI took and refused. {against}"}
    return {"state": "better" if gap > 0 else "worse", "text": (
        f"What the AI took did {_points(gap)} {'better' if gap > 0 else 'worse'} a trade than what it refused. "
        f"{against}")}


@dataclass(frozen=True)
class Money:
    """One real trade of the desk."""

    pnl: float
    basis: float
    long: bool
    spy_from: float
    spy_to: float


def money(trades: Sequence[Money]) -> dict[str, Any]:
    spy = sum(t.basis * (t.spy_to / t.spy_from - 1) for t in trades if t.long and t.spy_from > 0)
    return {"trades": len(trades), "pnl": round(sum(t.pnl for t in trades), 2), "spyPnl": round(spy, 2)}


def score(setups: Sequence[Setup], bars: Mapping[str, Sequence[DailyBar]]) -> dict[str, Any]:
    spy = bars.get("SPY") or []
    results = [r for s in setups if (r := follow(s, bars.get(s.symbol) or [], spy))]
    taken = once(r for r in results if r.setup.picked)
    refused = once(r for r in results if not r.setup.picked)
    return {
        "since": min((s.day for s in setups), default=None),
        "taken": summary(taken), "refused": summary(refused), "every": summary(once(results)),
        "verdict": verdict(taken, refused), "waiting": len(setups) - len(results),
    }
