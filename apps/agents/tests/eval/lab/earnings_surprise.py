"""Do stocks keep moving after an earnings surprise? Rules fixed 2026-12-24, before any result.

EVENT     An 8-K with item 2.02 for a stock in the lab universe (300 most traded, ranked the
          quarter before, gone companies included). Day 0 is the first session to close after
          the release. A second release within 30 days is ignored.
SURPRISE  "price": the stock's return on day 0 less SPY's. The market's own verdict, and known
          at once. "profit": the quarter's net income less the same quarter a year before,
          divided by the usual size of that change over the previous eight quarters. Analyst
          forecasts are not free, so this stands in for them.
TRADE     Bought (or sold short) at the open of day 1, 5 bps a side, held 5, 20 or 60 sessions,
          with no stop or a 10% stop on the close (out at the next open). Always less SPY over
          the same sessions.
CHOICES   price 4% | price 8% | profit 1 | price 4% and profit 1, times three holds, times two
          stops: 24 long and 24 short (the mirror image). The one with the highest t in
          2017-21 on each side goes forward. Nothing else does.
HOLDOUT   2022-26, run once for those two. PASS needs all three:
            t >= 2.9 (this period has been looked at for many ideas; docs/STRATEGY_RESULTS.md),
            at least +0.30% a trade after costs,
            better than the same rule on jumps that had NO results release near them.
          t of 2.0 to 2.9 with the other two is "promising", not passed.
t         Trades overlap, so t comes from weekly returns of a book holding every open trade
          equally, not from counting trades as independent.

    LAB_DATA=<folder> python earnings_surprise.py choose     (2017-21 only)
    LAB_DATA=<folder> python earnings_surprise.py holdout    (2022-26, once)
"""

import json
import os
import sys
import warnings
from bisect import bisect_left
from datetime import UTC, date, datetime, timedelta
from itertools import product
from zoneinfo import ZoneInfo

import numpy as np
from market import M

warnings.filterwarnings("ignore")
NY, COST = ZoneInfo("America/New_York"), 5e-4
SIGNALS = ("price4", "price8", "profit1", "price4+profit1")
HOLDS, STOPS = (5, 20, 60), (None, 0.10)
EARLY, LATE = ("2017-01-01", "2021-12-31"), ("2022-01-01", "2026-12-18")


def reaction_day(stamp, days):
    """Index of the first session to close after the release."""
    when = datetime.fromisoformat(stamp).astimezone(NY)
    return bisect_left(days, (when.date() + timedelta(days=when.hour >= 16)).isoformat())


def quarters(profit):
    """{quarter end: (filed, net income)}. The fourth quarter is the year less the other three."""
    rows = [(date.fromisoformat(s), date.fromisoformat(e), filed, v) for s, e, filed, v in profit]
    q = {e: (filed, v) for s, e, filed, v in rows if 80 <= (e - s).days <= 100}
    for s, e, filed, v in rows:
        if 350 <= (e - s).days <= 380 and e not in q:
            three = [x for end, x in q.items() if s < end < e - timedelta(days=60)]
            if len(three) == 3 and all(f <= filed for f, _ in three):
                q[e] = (filed, v - sum(x for _, x in three))
    return q


def profit_surprises(profit):
    """[(quarter end, filed, surprise)], each using only quarters that ended earlier."""
    q = quarters(profit)
    change = {}
    for e in q:
        before = [x for x in q if 350 <= (e - x).days <= 380]
        if before:
            change[e] = q[e][1] - q[before[0]][1]
    out = []
    for e in sorted(change):
        past = [change[x] for x in sorted(change) if x < e][-8:]
        usual = float(np.sqrt(np.mean(np.square(np.array(past, float))))) if len(past) >= 6 else 0.0
        if usual > 0:
            out.append((e, q[e][0], change[e] / usual))
    return out


def events(m, results):
    """(day 0, stock, price surprise, profit surprise or nan) for stocks in the universe then."""
    days = [str(d) for d in m.days]
    out = []
    for s, c in results.items():
        j, last = m.ix[s], date.min
        surprises = profit_surprises(c["profit"])
        for stamp in c["releases"]:
            day = date.fromisoformat(stamp[:10])
            t = reaction_day(stamp, days)
            if (day - last).days <= 30 or not 1 <= t < m.T - 1:
                continue
            last = day
            if not m.uni[t - 1, j] or np.isnan(m.C[t, j]):
                continue
            # The quarter being reported: ended before the release, and its report came
            # with or after the release.
            fits = [x for e, filed, x in surprises
                    if 5 <= (day - e).days <= 100 and filed >= stamp[:10]]
            out.append((t, j, m.R[t, j] - m.R[t, m.spy], fits[-1] if fits else np.nan))
    return sorted(out)


def picked(ev, signal, side):
    keep = []
    for t, j, price, profit in ev:
        p, q = side * price, side * profit
        if {"price4": p >= .04, "price8": p >= .08, "profit1": q >= 1,
                "price4+profit1": p >= .04 and q >= 1}[signal]:
            keep.append((t, j))
    return keep


def run(m, trades, side, hold, stop, lo, hi):
    """Per-trade extra return, and the daily extra return of a book holding every open trade."""
    total, count = np.zeros(m.T), np.zeros(m.T)
    extra = []
    for t, j in trades:
        a = t + 1
        if not lo <= str(m.days[a]) <= hi or np.isnan(m.O[a, j]):
            continue
        end = min(a + hold, m.T - 1)
        paid, exit_ = m.O[a, j], end
        if stop:
            for d in range(a, end):
                if side * (m.F[d, j] / paid - 1) <= -stop:
                    exit_ = d + 1
                    break
        # Bought at the open of a, sold at the open of exit_. A stock that stopped trading
        # keeps its last price.
        def at(d, k):
            return m.O[d, k] if not np.isnan(m.O[d, k]) else m.F[d, k]
        marks = [paid] + [m.F[d, j] for d in range(a, exit_)]
        spy = [m.O[a, m.spy]] + [m.F[d, m.spy] for d in range(a, exit_)]
        marks[-1:], spy[-1:] = [marks[-1], at(exit_, j)], [spy[-1], at(exit_, m.spy)]
        r = side * (np.diff(marks) / marks[:-1] - np.diff(spy) / spy[:-1])
        r[0] -= COST
        r[-1] -= COST
        total[a:exit_ + 1] += r
        count[a:exit_ + 1] += 1
        extra.append(side * (marks[-1] / marks[0] - spy[-1] / spy[0]) - 2 * COST)
    span = (m.days >= lo) & (m.days <= hi)
    book = np.where(count > 0, total / np.maximum(count, 1), 0)[span]
    n = len(book) // 5 * 5
    weeks = book[:n].reshape(-1, 5).sum(1)
    weeks = weeks[count[span][:n].reshape(-1, 5).sum(1) > 0]
    t_stat = weeks.mean() / weeks.std(ddof=1) * len(weeks) ** .5 if len(weeks) > 20 else 0.0
    return np.array(extra), float(t_stat), weeks


def jumps_without_results(m, results, signal, side):
    """The same day-0 move with no release within ten sessions."""
    days = [str(d) for d in m.days]
    near = np.zeros((m.T, m.N), bool)
    for s, c in results.items():
        for stamp in c["releases"]:
            t = reaction_day(stamp, days)
            near[max(0, t - 10):t + 11, m.ix[s]] = True
    known = np.zeros(m.N, bool)
    known[[m.ix[s] for s, c in results.items() if c["releases"]]] = True
    move = side * (m.R - m.R[:, [m.spy]])
    limit = .08 if "8" in signal else .04
    out, last = [], {}
    for t, j in zip(*np.where(m.uni & known & ~near & (move >= limit)), strict=True):
        if 1 <= t < m.T - 1 and t - last.get(j, -99) > 20:
            out.append((int(t), int(j)))
            last[j] = t
    return out


def show(name, extra, t):
    print(f"{name:34} trades {len(extra):5}  extra {extra.mean():+7.2%}  median {np.median(extra):+7.2%}  won {np.mean(extra > 0):4.0%}  t {t:+.2f}")


def load():
    m = M()
    results = json.load(open(os.environ["LAB_DATA"] + "/results.json"))
    return m, results, events(m, results)


def choose(m, ev, side):
    table = []
    for signal, hold, stop in product(SIGNALS, HOLDS, STOPS):
        extra, t, _ = run(m, picked(ev, signal, side), side, hold, stop, *EARLY)
        table.append((t, signal, hold, stop, extra))
    return sorted(table, key=lambda x: -x[0])


def main(what):
    m, results, ev = load()
    for side, word in ((1, "long"), (-1, "short")):
        table = choose(m, ev, side)
        if what == "choose":
            print(f"\n{word}, 2017-21, best first")
            for t, signal, hold, stop, extra in table:
                show(f"{signal} {hold}d stop {stop}", extra, t)
            continue
        _, signal, hold, stop, _ = table[0]
        print(f"\n{word}: {signal} {hold}d stop {stop}")
        for (lo, hi), label in ((EARLY, "2017-21"), (LATE, "2022-26")):
            extra, t, _ = run(m, picked(ev, signal, side), side, hold, stop, lo, hi)
            show(label, extra, t)
            show(label + " same jump, no results", *run(
                m, jumps_without_results(m, results, signal, side), side, hold, stop, lo, hi)[:2])


if __name__ == "__main__":
    if sys.argv[1:] not in (["choose"], ["holdout"]):
        raise SystemExit(__doc__)
    print(datetime.now(UTC).isoformat()[:16])
    main(sys.argv[1])
