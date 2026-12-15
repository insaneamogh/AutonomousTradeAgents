"""Offline US hypotheses. No registration in the production strategy selector.

A PASS printed here is on ABSOLUTE long-only return, so it includes the
market's own rise. It is not evidence of an edge: see `sleeve_backtest`, where
the fuller versions of both ideas fail against the same basket.
"""

from collections import defaultdict
from dataclasses import dataclass
from itertools import pairwise
from math import ceil, sqrt
from statistics import fmean

from engine.alpha import Signal


def momentum(bars):
    """12 minus 1 month return divided by daily RMS volatility."""
    if len(bars) < 253:
        return None
    closes = [b.close for b in bars[-253:-21]]
    if min(closes) <= 0:
        return None
    risk = sqrt(fmean((b / a - 1) ** 2 for a, b in pairwise(closes)))
    return (closes[-1] / closes[0] - 1) / risk if risk else None


def rankings(data):
    # Each cross section includes only quotes available on that date.
    days = defaultdict(dict)
    for symbol, bars in data.items():
        if symbol == "SPY":
            continue
        for t in range(252, len(bars)):
            score = momentum(bars[t - 252 : t + 1])
            if score is not None:
                days[bars[t].day][symbol] = score
    return {
        day: sorted(row.values(), reverse=True)[ceil(len(row) / 10) - 1]
        for day, row in days.items()
        if len(row) >= 10
    }


@dataclass
class Candidate:
    uses_bars = True
    name: str
    thresholds: dict

    def evaluate(self, snapshot, *, symbol):
        bars = snapshot.get("bars") or []
        spy = snapshot.get("benchmark") or []
        if len(bars) < 253 or len(spy) < 200 or bars[-1].day != spy[-1].day:
            return Signal.abstain(self.name, symbol, "incomplete_history")
        last = bars[-1]
        if self.name == "momentum":
            score = momentum(bars)
            floor = self.thresholds.get(last.day)
            if score is None or floor is None:
                return Signal.abstain(self.name, symbol, "no_cross_section")
            buy = (
                spy[-1].close > fmean(b.close for b in spy[-200:]) and score > 0 and score >= floor
            )
        elif self.name == "pullback":
            buy = (
                last.close > fmean(b.close for b in bars[-200:])
                and fmean(b.close * b.volume for b in bars[-20:]) >= 50_000_000
                and last.close < bars[-3].close
                and last.high > last.low
                and (last.close - last.low) / (last.high - last.low) < 0.2
            )
        else:
            raise ValueError(self.name)
        return Signal(
            name=self.name,
            symbol=symbol,
            value=float(buy),
            meta={"direction": "long", "score": 1.0, "strategy_id": self.name} if buy else {},
        )


def compare():
    from tests.eval.acceptance import AcceptanceBar, Observation, evaluate
    from tests.eval.signal_backtest import _load, market, non_overlapping, run

    data = _load("US")
    for candidate, horizons in [
        (Candidate("momentum", rankings(data)), (20, 60)),
        (Candidate("pullback", {}), (2, 5)),
    ]:
        signals = run(model=candidate, step=1, data=data)
        for h in horizons:
            sample = [Observation(day=s.day, ret_pct=s.fwd[h]) for s in non_overlapping(signals, h)]
            verdict = evaluate(sample, AcceptanceBar(cost_pct=market("US").cost_pct), n_tests=4)
            print(candidate.name, h, verdict.line())
