"""The whole desk as one account: every setup, the real limits, idle cash in SPY.

What comes from the live code: setup detection for funds, position sizing, the SPY order
rule, sector and cluster maps, the pause after a losing run, and every hold and stop.
What cannot be replayed: the model's judgement and options. A fixed policy that follows the
model's written instructions stands in for it, plus versions that choose at random.

    when     "live": fund trades and rule exits at the same day's close, as the desk does in
             its last half hour. "next open": everything a session later.
    halt     what happens after a day of -3%: "next day" the owner clears it before the next
             session, "never" nobody does.

    LAB_DATA=<folder> python whole_desk.py
"""

import os
import pickle
import sys
import warnings
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from dataclasses import replace
from datetime import UTC, date, datetime
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[5]
sys.path[:0] = [str(ROOT / p) for p in ("apps/agents", "apps/api", "packages/engine", "packages/broker")]
from app.services.orders.cash_fund import order_for
from desk_book import build
from market import M, stats

from engine.features.technicals import DailyBar, atr_wilder
from engine.risk.assets import cluster_for, sector_for
from engine.risk.types import RiskCaps
from engine.sizing.atr import atr_position_size
from engine.sizing.types import SizingInputs
from trading_agents.desk import opportunities as opp
from trading_agents.desk.record import Closed, resting
from trading_agents.strategies.fit import DESK_CONFIDENCE

warnings.filterwarnings("ignore")
CAPS = RiskCaps.aggressive_paper()
COST = 5e-4
PER_DAY = 5
ORDERS = 40
FALLING_ONLY = ("macro", "fade")
MODES = ("rising", "choppy", "falling")


def prepare():
    """Signals for every day, found once."""
    cache = Path(os.environ["LAB_DATA"]) / "whole_desk.pkl"
    m = M()
    if cache.exists():
        return m, pickle.loads(cache.read_bytes())
    S, _, mode = build(m)
    days = [date.fromisoformat(str(d)) for d in m.days]
    found = [[] for _ in range(m.T)]
    for kind in ("high_year", "gap_run"):
        signal, score = S[kind]
        for t, j in np.argwhere(signal[260:]) + [260, 0]:
            if kind == "gap_run" and S["high_year"][0][t, j]:
                continue
            found[t].append(opp.Opportunity(f"{kind}:{m.syms[j]}", m.syms[j], kind, float(score[t, j])))
    for symbol in opp.FUNDS:
        if symbol not in m.ix:
            print("no history for", symbol)
            continue
        j = m.ix[symbol]
        rows = [(t, DailyBar(days[t], *(float(x[t, j]) for x in (m.O, m.H, m.L, m.C, m.V))))
                for t in range(m.T) if not np.isnan(m.C[t, j])]
        for i in range(210, len(rows)):
            t = rows[i][0]
            if t >= 260:
                bars = [b for _, b in rows[i - 210 : i + 1]]
                found[t] += opp.fund_setups(symbol, bars, opp.Market(days[t], MODES[mode[t]], 0, 0))
    atr = {}
    for t, rows in enumerate(found):
        for o in rows:
            j = m.ix[o.symbol]
            bars = [DailyBar(days[u], *(float(x[u, j]) for x in (m.O, m.H, m.L, m.C, m.V)))
                    for u in range(max(0, t - 80), t + 1) if not np.isnan(m.C[u, j])]
            atr[t, j] = atr_wilder(bars)
    out = found, atr, mode, days
    cache.write_bytes(pickle.dumps(out))
    return m, out


def policy(found, mode, kinds, seed):
    """Best first. The seed version drops half the list and shuffles the rest."""
    rows = [o for o in found if o.kind in kinds and (o.kind not in FALLING_ONLY or mode == 2 or "all" in kinds)]
    if seed is None:
        rank = {"high_year": 0, "bounce": 1, "gap_run": 2, "fade": 3, "macro": 4}
        return sorted(rows, key=lambda o: (rank[o.kind], -o.score, o.symbol))
    return [rows[i] for i in seed.permutation(len(rows))[: (len(rows) + 1) // 2]]


def run(m, prepared, kinds=("high_year", "bounce", "gap_run", "fade", "macro"), when="live",
        spy_cash=True, halt="next day", seed=None, per_day=PER_DAY, flat=False, close_stop=False,
        order=None, pause=True, crash=None):
    """``crash`` is the emergency stop left in force during the day when ``close_stop`` is on, as a
    multiple of the setup's stop. ``per_day``, ``flat`` and ``close_stop`` rebuild the simpler rules of cash_in_spy.py.
    ``order`` takes setups of one kind in random order instead of best score first. ``seed`` skips half."""
    found, atr, mode, days = prepared
    seed = np.random.default_rng(seed) if seed is not None else None
    if order is not None:
        jumble = np.random.default_rng(order)
        found = [[replace(o, score=float(x)) for o, x in zip(f, jumble.random(len(f)), strict=True)] for f in found]
    O, H, L, C, F = m.O, m.H, m.L, m.C, m.F
    s50, s5, s100 = m.sma[50], m.sma[5], m.sma[100]
    spy = m.spy
    cash, spy_qty, equity = 100_000.0, 0, 100_000.0
    book, closed, trades = {}, defaultdict(list), []
    rest = {}
    halted, halts = False, []
    out, invested, opened_today = np.zeros(m.T), np.zeros(m.T), 0

    def worth(px):
        return cash + spy_qty * px[spy] + sum(p["qty"] * px[j] for j, p in book.items())

    def leave(j, price, t, why):
        nonlocal cash
        p = book.pop(j)
        cash += p["qty"] * price - abs(p["qty"]) * price * COST
        way = np.sign(p["qty"])
        gain = way * (price / p["entry"] - 1) - 2 * COST
        dollars = p["qty"] * (price - p["entry"]) - abs(p["qty"]) * (price + p["entry"]) * COST
        spy_move = F[t, spy] / F[p["t"], spy] - 1
        trades.append((p["kind"], p["t"], t, gain, gain - way * spy_move, dollars / p["equity"], why))
        closed[p["kind"]].append(Closed(p["kind"], "tested", gain * 100, datetime(*days[t].timetuple()[:3], tzinfo=UTC)))
        if pause:
            rest[p["kind"]] = resting(closed[p["kind"]], datetime(2000, 1, 1, tzinfo=UTC)).get((p["kind"], "tested"))

    def enter(rows, px, t, seen_at):
        nonlocal cash, opened_today
        now = datetime(*days[t].timetuple()[:3], tzinfo=UTC)
        eq = worth(px)
        for o in policy(rows, mode[seen_at], kinds, seed):
            j = m.ix[o.symbol]
            until = rest.get(o.kind)
            if j in book or not px[j] > 0 or np.isnan(px[j]) or (until and until > now):
                continue
            if opened_today >= per_day or len(book) >= CAPS.max_open_positions:
                break
            short = o.rules.direction == "short"
            size = atr_position_size(SizingInputs(
                symbol=o.symbol, last_price=float(px[j]), atr_14=atr[seen_at, j], account_equity=float(eq),
                confidence=DESK_CONFIDENCE, side="SELL" if short else "BUY"))
            value = eq * CAPS.max_position_pct / 100 if flat else size.qty * px[j]
            longs = sum(p["qty"] * px[i] for i, p in book.items() if p["qty"] > 0)
            if short:
                value = min(value, eq * CAPS.max_short_position_pct / 100)
                gross = sum(-p["qty"] * px[i] for i, p in book.items() if p["qty"] < 0)
                if gross + value > eq * CAPS.max_short_gross_pct / 100:
                    continue
            else:
                if (eq * (0.9 if spy_cash else 1) - longs) < eq * CAPS.max_position_pct / 100:
                    continue
                sector, cluster = sector_for(o.symbol), cluster_for(o.symbol)
                same = sum(p["qty"] * px[i] for i, p in book.items() if p["qty"] > 0 and sector_for(m.syms[i]) == sector)
                if sector != "other" and same + value > eq * CAPS.max_sector_pct / 100:
                    continue
                if cluster and sum(cluster_for(m.syms[i]) == cluster for i in book) >= CAPS.max_correlation_cluster:
                    continue
            qty = int(value // px[j])
            if qty < 1:
                continue
            way = -1 if short else 1
            cash -= way * qty * px[j] + qty * px[j] * COST
            book[j] = dict(kind=o.kind, t=t, qty=way * qty, entry=px[j], stop=px[j] * (1 - way * o.rules.stop_pct / 100),
                           days=-(-o.rules.hold * 7 // 5), equity=eq)
            opened_today += 1

    def rule_exit(j, kind, t):
        c = C[t, j]
        return ((kind == "bounce" and c > s5[t, j]) or (kind == "high_year" and c < s50[t, j])
                or (kind == "macro" and c < s100[t, j]) or (kind == "fade" and c < s5[t, j]))

    def rebalance(px, blocked):
        nonlocal cash, spy_qty
        if not spy_cash:
            return
        longs = sum(p["qty"] * px[j] for j, p in book.items() if p["qty"] > 0)
        q = order_for(worth(px), spy_qty, px[spy], longs)
        if q > 0 and blocked:
            return
        cash -= q * px[spy] + abs(q) * px[spy] * COST
        spy_qty += q

    pending_exit = {}
    for t in range(260, m.T):
        opened_today = 0
        before = equity
        if halted and halt == "next day":
            halted = False
        px = np.where(np.isnan(O[t]), F[t - 1], O[t])
        for j, why in pending_exit.items():
            if j in book:
                leave(j, px[j], t, why)
        pending_exit = {}
        for j in [j for j, p in book.items() if (days[t] - days[p["t"]]).days >= p["days"]]:
            leave(j, px[j], t, "time")
        if not halted and worth(px) / before - 1 > CAPS.daily_drawdown_halt_pct / 100:
            seen = found[t - 1] if when == "next open" else [o for o in found[t - 1] if o.kind not in ("bounce", "fade")]
            enter(seen, px, t, t - 1)
        rebalance(px, halted)
        for j, p in list(book.items()):
            limit = p["entry"] + (p["stop"] - p["entry"]) * (crash or 1)
            if close_stop and not (crash and (L[t, j] <= limit if p["qty"] > 0 else H[t, j] >= limit)):
                if np.sign(p["qty"]) * (C[t, j] - p["stop"]) <= 0:
                    if when == "live":
                        leave(j, C[t, j], t, "stop")
                    else:
                        pending_exit[j] = "stop"
            elif p["qty"] > 0 and L[t, j] <= limit:
                leave(j, min(px[j], limit), t, "stop")
            elif p["qty"] < 0 and H[t, j] >= limit:
                leave(j, max(px[j], limit), t, "stop")
            elif t + 5 < m.T and np.isnan(C[t : t + 5, j]).all():
                leave(j, F[t, j], t, "delisted")
        px = F[t]
        hit = worth(px) / before - 1 <= CAPS.daily_drawdown_halt_pct / 100 and halt != "off"
        if hit and not halted:
            halted = True
            halts.append(t)
        for j, p in list(book.items()):
            if p["t"] < t and rule_exit(j, p["kind"], t):
                if when == "live":
                    leave(j, px[j], t, "rule")
                else:
                    pending_exit[j] = "rule"
        if when == "live":
            if not halted:
                enter([o for o in found[t] if o.kind in ("bounce", "fade")], px, t, t)
            rebalance(px, halted)
        equity = worth(px)
        out[t] = equity / before - 1
        invested[t] = (equity - cash) / equity
        assert abs(out[t]) < 0.25 and len(book) <= CAPS.max_open_positions, (m.days[t], out[t])
    return out, trades, [str(m.days[h]) for h in halts], invested


_shared = None


def _job(item):
    global _shared
    if _shared is None:
        _shared = prepare()
    name, options = item
    return name, run(*_shared, **options)


HALVES = (("2017-02", "2021-12-31"), ("2022-01", "2026-12-31"))


def show(m, name, r):
    cells = []
    for lo, hi in HALVES:
        s = stats(m, r, lo, hi)
        cells.append(f"{s['cagr']:+6.1%} fall {s['dd']:6.1%} sharpe {s['sharpe']:.2f} beta {s['beta']:.2f} alpha {s['alpha']:+.1%} t {s['t_alpha']:+.1f}")
    print(f"{name:32}", " | ".join(cells))


def main():
    m, prepared = prepare()
    kinds = ("high_year", "bounce", "gap_run", "fade", "macro")
    highs = dict(kinds=("high_year",))
    fixed = dict(pause=False, close_stop=True)
    live = dict(kinds=("high_year", "gap_run", "fade", "macro"), **fixed, crash=opp.EMERGENCY_STOP)
    setups = {
        "as traded now": live, "whole desk": {}, "whole desk, half the picks": dict(seed=1), "new highs only": highs,
        "  without the losing-run pause": {**highs, "pause": False}, "  stop checked at the close": {**highs, "close_stop": True},
        "  both": {**highs, **fixed}, "whole desk, both": fixed,
        "whole desk less bounces, both": dict(kinds=("high_year", "gap_run", "fade", "macro"), **fixed),
        "bounces only": dict(kinds=("bounce",)), "rules of cash_in_spy.py":
            dict(**highs, **fixed, halt="off", per_day=2, flat=True, when="next open"),
    }
    jobs = {(n, i): {**o, **({} if i is None else {"order": i, **({"seed": i} if "seed" in o else {})})}
            for n, o in setups.items() for i in (None, *range(ORDERS))}
    jobs["halt never cleared", None] = dict(halt="never")
    jobs["SPY and 10% cash", None] = dict(kinds=())
    with ProcessPoolExecutor(8) as pool:
        done = dict(pool.map(_job, jobs.items(), chunksize=8))
    spy = m.R[:, m.spy]
    show(m, "SPY", spy)
    for name in ("SPY and 10% cash", "halt never cleared", "whole desk", "new highs only"):
        show(m, name, done[name, None][0])
    print("halts", len(done["whole desk", None][2]))
    print(f"\n{ORDERS} orders of taking the same setups: a year, 10th percentile / median / 90th, beat SPY, median worst fall")
    for name in setups:
        cells = []
        for lo, hi in HALVES:
            x = [stats(m, done[name, i][0], lo, hi) for i in range(ORDERS)]
            c = np.array([q["cagr"] for q in x])
            cells.append(f"{np.percentile(c, 10):+6.1%}{np.median(c):+7.1%}{np.percentile(c, 90):+7.1%}"
                         f" {np.mean(c > stats(m, spy, lo, hi)['cagr']):4.0%} {np.median([q['dd'] for q in x]):6.1%}")
        print(f"{name:32}", " | ".join(cells))
    r, trades, _, _ = done["whole desk", None]
    print("\nyear     desk     SPY")
    for y in range(2017, 2027):
        k = np.char.startswith(m.days.astype(str), str(y))
        print(y, f"{np.prod(1 + r[k]) - 1:+8.1%}{np.prod(1 + spy[k]) - 1:+8.1%}")
    print("\nsetup       trades/yr  net each  extra  win  days  adds to account a year")
    for lo, hi in HALVES:
        for kind in kinds:
            x = [q for q in trades if q[0] == kind and lo <= str(m.days[q[1]]) <= hi]
            if x:
                years = 4.9
                print(lo[:4], f"{kind:10}{len(x) / years:8.0f}{100 * np.mean([q[3] for q in x]):+9.2f}{100 * np.mean([q[4] for q in x]):+8.2f}"
                      f"{100 * np.mean([q[3] > 0 for q in x]):5.0f}{np.mean([q[2] - q[1] for q in x]):6.1f}{100 * sum(q[5] for q in x) / years:+8.2f}%")


if __name__ == "__main__":
    main()
