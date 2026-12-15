"""Portfolio backtest of three equity sleeves, judged against a fair control.

`signal_backtest` scores one absolute forward return per call. For a long-only
rule on 50 large caps that all still matter in 2026 that is mostly a measure of
the market: owning any of them for 20 days at random made about +1%. A rule can
clear that bar by being long. This harness trades the whole sleeve (limits,
stops, exits, slots, costs, idle cash in T-bills) and asks the narrower
question: did it beat holding THE SAME BASKET, at the same moments, with the
same money at risk?

    python -m tests.eval.sleeve_backtest

Registered before the first run:

  * Verdict = `acceptance.evaluate` on weekly EXCESS return. Excess is each
    position's return minus the equal-weight basket's over the same leg of the
    day (close to open, open to close). Market direction and the survivorship
    in the symbol list are in both sides and cancel.
  * A limit that fills is a stock that just dipped, so on the entry day the
    control is the basket bought with the SAME limit rule. Without this, the
    fill condition alone reads as skill.
  * n_tests = 7: these three sleeves plus the four loose versions of the first
    two ideas in `us_equities`, run on the same bars before these. It was 6
    until earnings drift was added; no verdict turns on the difference.
  * Costs: 5 bps a side on every dollar traded.
  * Signals use completed closes. Orders go in at the next open. Exits too: the
    closing print cannot be both the signal and the fill.
  * Momentum is also run from all 20 possible rebalance days. Only day 0
    counts; the spread shows how much of any result is the calendar.

RESULT, first and only run of each rule (2026-12-15, 50 stocks, 2021-07 to
2026-09). Nothing beats the basket:

                     absolute            excess over the basket      account
  dual_momentum      +2.01%  t=+4.10     -0.034%/wk  t=-0.29  FAIL   CAGR +10.0%
  uptrend_pullback   +0.41%  t=+2.78     +0.011%/wk  t=+0.25  FAIL   CAGR  +5.8%
  earnings_drift     +2.82%  t=+1.42     -0.020%/wk  t=-0.39  FAIL   CAGR  +3.9%
  (SPY held +11.5%, the same basket held +16.3%, both before dividends)

Momentum fails from every one of the 20 rebalance days (t -0.71 to +0.89).
Looked at AFTER the verdict, so a lead and not a finding: the same picks held
20 days with no stop or 100-day exit beat the basket by about 0.4%, median
t=+0.88. The exits may cost more than they save. That needs new data to test.

Earnings drift is NOT SHOWN, which is weaker than disproved. 1,067 releases
gave 36 setups and 35 trades. That could only reveal an edge near +4% a trade,
a limit worked out before the run. Settling it needs several hundred stocks.
The model veto on the release is untested and cannot be tested on this
history: any model was trained after these events.

Known limits: no dividends on either side; no point-in-time index membership;
one 4.8-year stretch. Excess cancels the list's average survivorship, not a
tendency for survivors' dips to recover, so the pullback result is an upper
bound.
"""

from __future__ import annotations

import json
import statistics as st
from bisect import bisect_left
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from functools import cache
from pathlib import Path
from typing import Protocol
from zoneinfo import ZoneInfo

from tests.eval.acceptance import AcceptanceBar, Observation, Verdict, evaluate
from tests.eval.signal_backtest import _load, non_overlapping, run

from engine.alpha import AlphaModel
from engine.features.technicals import DailyBar
from trading_agents.strategies.equity_sleeves import (
    MOM_REBALANCE_DAYS,
    MOM_STOP_ATR,
    MOM_TREND_DAYS,
    PB_MIN_DOLLAR_VOLUME,
    PEAD_MAX_HOLD,
    YEAR,
    DualMomentum,
    EarningsDrift,
    MomentumView,
    UptrendPullback,
    atr14,
    drift_stop,
    momentum_regime,
    momentum_weights,
    pullback_exit,
    pullback_limit,
    pullback_stop,
    rank_momentum,
    sma,
)

N_TESTS = 7
COST_PER_SIDE = 0.0005
PULLBACK_SLOTS = 10
DRIFT_SLOTS = 10
IEX_SHARE = 0.025
"""The fixture's volume is IEX only, roughly 2.5% of the consolidated tape."""

SECTORS = {
    symbol: sector
    for sector, symbols in {
        "tech": "AAPL MSFT NVDA AMD AVGO CRM ADBE INTC MU QCOM TXN",
        "communication": "GOOGL META NFLX",
        "discretionary": "AMZN TSLA HD MCD NKE SBUX LOW",
        "staples": "WMT COST TGT",
        "financials": "JPM BAC WFC GS MS C AXP BLK",
        "energy": "XOM CVX COP SLB",
        "health": "JNJ UNH PFE ABBV MRK LLY GILD BMY",
        "industrials": "CAT BA GE HON UPS RTX",
    }.items()
    for symbol in symbols.split()
}
"""The tradable universe: the fixture's 50 single stocks, without its ETFs."""

_FIXTURES = Path(__file__).parent / "fixtures"
_TBILL = json.loads((_FIXTURES / "tbill_3m.json").read_text())["rates"]


_NEW_YORK = ZoneInfo("America/New_York")


def results_reactions(sessions: Sequence[date]) -> dict[str, frozenset[date]]:
    """Per symbol, the first session to CLOSE after each results release.

    A release after 16:00 New York time belongs to the next session. One during
    the session belongs to that session: the order goes in after its close."""
    days = sorted(sessions)
    accepted = json.loads((_FIXTURES / "earnings_8k.json").read_text())["accepted_utc"]
    out = {}
    for symbol, stamps in accepted.items():
        hits = set()
        for stamp in stamps:
            when = datetime.fromisoformat(stamp).astimezone(_NEW_YORK)
            first = when.date() + timedelta(days=when.hour >= 16)
            k = bisect_left(days, first)
            if 0 < k < len(days):
                hits.add(days[k])
        out[symbol] = frozenset(hits)
    return out


def tbill_12m(day: date) -> float:
    """Mean 3-month bill yield over the 12 months COMPLETED before `day`."""
    months = [m for m in _TBILL if m < f"{day:%Y-%m}"][-12:]
    return st.mean(_TBILL[m] for m in months)


@dataclass
class Market:
    """Every symbol on SPY's calendar. A missing session repeats the last close."""

    spy: list[DailyBar]
    stocks: dict[str, list[DailyBar]]

    @classmethod
    def build(cls, data: Mapping[str, list[DailyBar]], symbols: Mapping[str, str] = SECTORS) -> Market:
        spy = data["SPY"]
        stocks = {}
        for sym in symbols:
            by_day = {b.day: b for b in data[sym]}
            rows: list[DailyBar] = []
            for day in (b.day for b in spy):
                bar = by_day.get(day)
                if bar is None:
                    c = rows[-1].close if rows else data[sym][0].open
                    bar = DailyBar(day=day, open=c, high=c, low=c, close=c, volume=0.0)
                rows.append(bar)
            stocks[sym] = rows
        return cls(spy, stocks)

    def window(self, sym: str, i: int) -> list[DailyBar]:
        return self.stocks[sym][max(0, i - YEAR) : i + 1]

    def spy_window(self, i: int) -> list[DailyBar]:
        return self.spy[max(0, i - YEAR) : i + 1]


@dataclass
class Position:
    value: float
    stop: float
    opened: int
    entry: float


@dataclass(frozen=True)
class Entry:
    symbol: str
    weight: float
    atr: float
    limit: float | None = None
    stop: float | None = None
    """An exact stop price. The order is dropped if the open is already there."""


@dataclass
class Orders:
    exits: dict[str, str] = field(default_factory=dict)
    entries: list[Entry] = field(default_factory=list)
    """For a symbol already held, `weight` is the new target size."""


class Sleeve(Protocol):
    def decide(self, mkt: Market, i: int, held: Mapping[str, Position]) -> Orders: ...
    def stop(self, entry: float, atr: float) -> float: ...


class MomentumSleeve:
    def __init__(self, views: Mapping[date, MomentumView], offset: int = 0) -> None:
        self.views, self.offset = views, offset

    def stop(self, entry: float, atr: float) -> float:
        return entry - MOM_STOP_ATR * atr

    def decide(self, mkt: Market, i: int, held: Mapping[str, Position]) -> Orders:
        if (i - YEAR - self.offset) % MOM_REBALANCE_DAYS:
            return Orders(exits={
                s: "below_100dma" for s in held
                if mkt.stocks[s][i].close < (sma(mkt.window(s, i), MOM_TREND_DAYS) or 0.0)
            })
        weights = momentum_weights(self.views[mkt.spy[i].day], SECTORS, held)
        return Orders(
            exits={s: "rebalance" for s in held if s not in weights},
            entries=[Entry(s, w, atr14(mkt.window(s, i)) or 0.0) for s, w in weights.items()],
        )


class PullbackSleeve:
    def __init__(self, model: AlphaModel | None = None) -> None:
        self.model = model or UptrendPullback(min_dollar_volume=PB_MIN_DOLLAR_VOLUME * IEX_SHARE)

    def stop(self, entry: float, atr: float) -> float:
        return pullback_stop(entry, atr)

    def decide(self, mkt: Market, i: int, held: Mapping[str, Position]) -> Orders:
        exits = {
            s: why for s, p in held.items()
            if (why := pullback_exit(mkt.window(s, i), i - p.opened + 1))
        }
        spy = mkt.spy_window(i)
        calls = [
            sig for s in mkt.stocks if s not in held
            and (sig := self.model.evaluate(
                {"bars": mkt.window(s, i), "benchmark": spy}, symbol=s)).value > 0
        ]
        calls.sort(key=lambda sig: -sig.value)
        free = PULLBACK_SLOTS - len(held) + len(exits)
        return Orders(exits, [
            Entry(sig.symbol, 1.0 / PULLBACK_SLOTS, sig.meta["atr"], sig.meta["limit"])
            for sig in calls[:free]
        ])


class DriftSleeve:
    def __init__(self, model: AlphaModel) -> None:
        self.model = model

    def stop(self, entry: float, atr: float) -> float:
        raise AssertionError("every order carries its own stop")

    def decide(self, mkt: Market, i: int, held: Mapping[str, Position]) -> Orders:
        exits = {}
        for s, p in held.items():
            rows = mkt.stocks[s]
            if i - p.opened + 1 >= PEAD_MAX_HOLD:
                exits[s] = "time_stop"
            p.stop = drift_stop(
                p.stop, entry=p.entry, first_stop=rows[p.opened - 1].low,
                best_close=max(b.close for b in rows[p.opened : i + 1]),
                atr=atr14(mkt.window(s, i)) or 0.0,
            )
        calls = [
            sig for s in mkt.stocks if s not in held
            and (sig := self.model.evaluate({"bars": mkt.window(s, i)}, symbol=s)).value > 0
        ]
        calls.sort(key=lambda sig: -sig.value)
        free = DRIFT_SLOTS - len(held) + len(exits)
        return Orders(exits, [
            Entry(sig.symbol, 1.0 / DRIFT_SLOTS, sig.meta["atr"], stop=sig.meta["stop"])
            for sig in calls[:free]
        ])


@dataclass
class Result:
    days: list[date] = field(default_factory=list)
    returns: list[float] = field(default_factory=list)
    """Net daily return of the whole sleeve, idle cash in T-bills."""
    excess: list[float] = field(default_factory=list)
    """Gross daily return above the same-leg basket."""
    costs: list[float] = field(default_factory=list)
    exposure: list[float] = field(default_factory=list)
    trades: list[float] = field(default_factory=list)
    """Gross return of each closed position, entry price to exit price."""
    exits: dict[str, int] = field(default_factory=dict)

    def verdict(self) -> Verdict:
        weeks: dict[tuple[int, int], list[int]] = {}
        for k, day in enumerate(self.days):
            if self.exposure[k] > 0:
                weeks.setdefault(day.isocalendar()[:2], []).append(k)
        obs = [
            Observation(self.days[ks[-1]], 100.0 * sum(self.excess[k] for k in ks))
            for ks in weeks.values()
        ]
        # The bar charges a flat cost per observation, so it gets the average
        # of what this sleeve really traded rather than a guessed round trip.
        cost = 100.0 * sum(self.costs) / max(1, len(obs))
        return evaluate(obs, AcceptanceBar(cost_pct=cost), n_tests=N_TESTS)


def simulate(mkt: Market, sleeve: Sleeve) -> Result:
    """Walk the calendar once. Orders from close `i-1` act on session `i`."""
    stocks = mkt.stocks
    out = Result()
    cash, held = 1.0, {}

    @cache
    def atr(sym: str, i: int) -> float:
        return atr14(mkt.window(sym, i)) or 0.0

    def limit_control(i: int) -> float:
        """Open-to-close return of the basket bought with the pullback limit."""
        legs = []
        for s, rows in stocks.items():
            limit = pullback_limit(rows[i - 1].close, atr(s, i - 1))
            if rows[i].low < limit:
                legs.append(rows[i].close / min(rows[i].open, limit) - 1.0)
        return st.mean(legs)

    def close_out(sym: str, price: float, why: str) -> float:
        p = held.pop(sym)
        out.trades.append(price / p.entry - 1.0)
        out.exits[why] = out.exits.get(why, 0) + 1
        return p.value

    orders = sleeve.decide(mkt, YEAR, held)
    for i in range(YEAR + 1, len(mkt.spy)):
        day = mkt.spy[i].day
        before = cash + sum(p.value for p in held.values())
        excess = traded = 0.0
        cash *= 1.0 + tbill_rate(day) / 100.0 / YEAR

        overnight = st.mean(r[i].open / r[i - 1].close - 1.0 for r in stocks.values())
        for s, p in held.items():
            r = stocks[s][i].open / stocks[s][i - 1].close - 1.0
            excess += p.value * (r - overnight)
            p.value *= 1.0 + r

        for s, why in orders.exits.items():
            if s in held:  # a stop may have closed it since
                value = close_out(s, stocks[s][i].open, why)
                cash += value
                traded += value

        equity = cash + sum(p.value for p in held.values())
        started: dict[str, float] = {}
        for e in orders.entries:
            bar = stocks[e.symbol][i]
            if e.limit is not None and not bar.low < e.limit:
                continue
            price = bar.open if e.limit is None else min(bar.open, e.limit)
            stop = sleeve.stop(price, e.atr) if e.stop is None else e.stop
            if price <= stop:
                continue
            target = e.weight * equity
            if e.symbol in held:
                p = held[e.symbol]
                cash, traded = cash + p.value - target, traded + abs(p.value - target)
                p.value = target
                continue
            held[e.symbol] = Position(target, stop, i, price)
            started[e.symbol] = price
            cash -= target
            traded += target
        limited = {e.symbol for e in orders.entries if e.limit is not None and e.symbol in started}

        session = st.mean(r[i].close / r[i].open - 1.0 for r in stocks.values())
        exposure = sum(p.value for p in held.values()) / equity
        for s in list(held):
            p, bar = held[s], stocks[s][i]
            begin = started.get(s, bar.open)
            stopped = bar.low <= p.stop
            end = min(begin, p.stop) if stopped else bar.close
            r = end / begin - 1.0
            excess += p.value * (r - (limit_control(i) if s in limited else session))
            p.value *= 1.0 + r
            if stopped:
                value = close_out(s, end, "stop")
                cash += value
                traded += value

        cost = traded * COST_PER_SIDE
        cash -= cost
        after = cash + sum(p.value for p in held.values())
        out.days.append(day)
        out.returns.append(after / before - 1.0)
        out.excess.append(excess / before)
        out.costs.append(cost / before)
        out.exposure.append(exposure)
        orders = sleeve.decide(mkt, i, held)
    return out


def tbill_rate(day: date) -> float:
    """The latest completed month's bill yield, what idle cash earns."""
    return _TBILL[max(m for m in _TBILL if m < f"{day:%Y-%m}")]


def momentum_views(mkt: Market) -> dict[date, MomentumView]:
    views = {}
    for i in range(YEAR, len(mkt.spy)):
        day = mkt.spy[i].day
        rows = [r for s in mkt.stocks if (r := rank_momentum(s, mkt.window(s, i)))]
        rows.sort(key=lambda r: -r.score)
        views[day] = MomentumView(
            momentum_regime(mkt.spy_window(i), tbill_12m(day)), tuple(rows)
        )
    return views


def stats(returns: list[float], days: list[date]) -> str:
    wealth = peak = 1.0
    drawdown = 0.0
    for r in returns:
        wealth *= 1.0 + r
        peak = max(peak, wealth)
        drawdown = min(drawdown, wealth / peak - 1.0)
    over = [r - tbill_rate(d) / 100.0 / YEAR for r, d in zip(returns, days, strict=True)]
    sharpe = st.mean(over) / st.stdev(over) * YEAR**0.5
    cagr = wealth ** (YEAR / len(returns)) - 1.0
    return f"CAGR {cagr:+6.1%}  Sharpe {sharpe:+.2f}  max drawdown {drawdown:+.1%}"


def main() -> int:
    data = _load("US")
    mkt = Market.build(data)
    views = momentum_views(mkt)
    drift = EarningsDrift(results_reactions([b.day for b in mkt.spy]))
    runs = {
        "dual_momentum": simulate(mkt, MomentumSleeve(views)),
        "uptrend_pullback": simulate(mkt, PullbackSleeve()),
        "earnings_drift": simulate(mkt, DriftSleeve(drift)),
    }

    print("\nA. Absolute forward return per call (`signal_backtest`). Includes the market.\n")
    traded = {s: data[s] for s in (*SECTORS, "SPY")}
    for model, h in (
        (DualMomentum(views, SECTORS), 20),
        (UptrendPullback(min_dollar_volume=PB_MIN_DOLLAR_VOLUME * IEX_SHARE), 5),
        (drift, 20),
    ):
        calls = non_overlapping(run(model=model, step=1, data=traded), h)
        obs = [Observation(s.day, s.fwd[h]) for s in calls]
        print(f"  {model.name:17} {h:>2}d  {evaluate(obs, n_tests=N_TESTS).line()}")

    print("\nB. Weekly excess over the same basket, net of costs. THE VERDICT.\n")
    for name, r in runs.items():
        print(f"  {name:17} {r.verdict().line()}")

    print("\nC. What the account would have done.\n")
    days = runs["dual_momentum"].days
    spy = [b.close / a.close - 1.0 for a, b in zip(mkt.spy[YEAR:], mkt.spy[YEAR + 1 :], strict=False)]
    basket = [
        st.mean(r[i].close / r[i - 1].close - 1.0 for r in mkt.stocks.values())
        for i in range(YEAR + 1, len(mkt.spy))
    ]
    for name, r in runs.items():
        wins = sum(t > 0 for t in r.trades) / len(r.trades)
        print(f"  {name:17} {stats(r.returns, r.days)}  exposure {st.mean(r.exposure):.0%}  "
              f"{len(r.trades)} trades, {wins:.0%} won, mean {st.mean(r.trades):+.2%}")
        print(f"  {'':17} exits {dict(sorted(r.exits.items(), key=lambda kv: -kv[1]))}")
    print(f"  {'SPY held':17} {stats(spy, days)}")
    print(f"  {'basket held':17} {stats(basket, days)}")

    ts = sorted(
        simulate(mkt, MomentumSleeve(views, k)).verdict().t_stat for k in range(MOM_REBALANCE_DAYS)
    )
    print(f"\nD. Momentum t-stat over all 20 rebalance days: "
          f"min {ts[0]:+.2f}, median {st.median(ts):+.2f}, max {ts[-1]:+.2f}\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
