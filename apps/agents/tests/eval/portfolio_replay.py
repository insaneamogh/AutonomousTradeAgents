"""US watchlist replay. Run from apps/agents: python -m tests.eval.portfolio_replay.

Compare the shipped ordering with its challenger, taking three new names every
three sessions. Hold five sessions so each new scan also sees open exposures.
Prices are split adjusted. No dividends, borrow, LLMs, bracket fills or leverage.
This is a ranking experiment on today's fixture universe, not a broker replay.
"""

from __future__ import annotations

from concurrent.futures import ProcessPoolExecutor
from datetime import date

from tests.eval.signal_backtest import _MIN_HISTORY, _features, _load, market

from engine.risk.assets import sector_for
from trading_agents.strategies import best_strategy


def _signals(symbol: str) -> list[tuple]:
    data = _load()
    benchmark, bars = data["SPY"], data[symbol]
    index = {bar.day: i for i, bar in enumerate(bars)}
    result = []
    for i in range(_MIN_HISTORY, len(benchmark) - 5, 3):
        day = benchmark[i].day
        t = index.get(day, -1)
        if t < _MIN_HISTORY:
            continue
        best, _ = best_strategy(_features(bars[: t + 1], benchmark[: i + 1]), allow_shorts=True)
        if best is not None:
            result.append(
                (
                    i,
                    symbol,
                    best.strategy_id,
                    best.direction,
                    best.score,
                    best.conviction,
                    sector_for(symbol),
                )
            )
    return result


def signals() -> list[tuple]:
    with ProcessPoolExecutor(max_workers=6) as pool:
        return [row for rows in pool.map(_signals, sorted(set(_load()) - {"SPY"})) for row in rows]


def replay(rows, challenger):
    """Fixed 5% notional per position. No reinvestment or concurrent name repeats."""
    from collections import defaultdict

    from trading_agents.strategies.portfolio_rank import Candidate, Outcome, rank_candidates

    batches = defaultdict(list)
    for i, *fields in rows:
        batches[i].append(Candidate(*fields))
    data = _load()
    days = [b.day for b in data["SPY"]]
    quotes = {s: {b.day: b for b in bars} for s, bars in data.items()}
    opened = []
    closed = []
    for i, day in enumerate(days):
        for entry in opened.copy():
            start, name, price = entry
            bar = quotes[name.symbol].get(day)
            if not bar or i < start + 4:
                continue
            sign = 1 if name.direction == "long" else -1
            net = sign * 100 * (bar.close / price - 1) - market("US").cost_pct
            closed.append((day, Outcome(name.strategy, name.direction, net)))
            opened.remove(entry)
        if i not in batches:
            continue
        holdings = [
            {
                "symbol": c.symbol,
                "sector": c.sector,
                "market_value": 5 if c.direction == "long" else -5,
            }
            for _, c, _ in opened
        ]
        held = {h["symbol"] for h in holdings}
        pool = [c for c in batches[i] if c.symbol not in held]
        if challenger:
            history = [o for d, o in closed if 0 < (day - d).days <= 180]
            ordered = [r.candidate for r in rank_candidates(pool, history, holdings, 100)]
        else:
            ordered = sorted(pool, key=lambda c: (-c.conviction, -c.fit, c.symbol))
        for c in ordered[:3]:
            # The choice is final before reading the next session's open.
            bar = quotes[c.symbol].get(days[i + 1])
            if bar and bar.open > 0:
                opened.append((i + 1, c, bar.open))
    return closed


def report(rows):
    from statistics import fmean

    print("Scored candidates:", len(rows))
    for challenger in (False, True):
        result = replay(rows, challenger)
        print("challenger" if challenger else "incumbent", result[0][0], result[-1][0])
        split = date(2025, 1, 1)
        for label, sample in (
            ("all", result),
            ("before 2025", [(d, o) for d, o in result if d < split]),
            ("since 2025", [(d, o) for d, o in result if d >= split]),
        ):
            values = [o.return_pct for _, o in sample]
            print(
                label,
                len(values),
                "mean net return",
                f"{fmean(values):+.3f}%",
                "win rate",
                f"{fmean(v > 0 for v in values):.2%}",
            )


if __name__ == "__main__":
    report(signals())
