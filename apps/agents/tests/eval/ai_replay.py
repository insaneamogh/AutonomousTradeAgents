"""Does the desk's model choose well? Past mornings, the live prompt, and what happened next.

Rules fixed on 2026-12-23, before any answer was seen:

- "named": every morning from 2026-02-02 with a stock setup on offer, real names and that
  morning's real headlines. The model's training data ends in January 2026, so it cannot
  know the outcome. Later models know 2026, so this test only works on this one.
- "hidden": mornings from 2017 to 2025, names replaced and no headlines, because the model
  may remember those years. It tests judgement from the numbers alone.
- Each morning stands alone: an empty book and no closed trades.
- Outcomes come from the live scorecard: the setup's own exit, stop and hold, less SPY and
  costs, bought at that day's open.
- Only stock setups count. A symbol shown again while its first showing would still be open
  counts once, on the first showing.
- The mark: what it took must beat what it refused ON THE SAME MORNING, by more than 95% of
  random choices of the same number of setups. Good and bad markets cancel out this way.

    LAB_DATA=<folder> python -m tests.eval.ai_replay questions named out.json
    python ai_replay.py ask in.json out.jsonl 0.70      (needs the API environment; paid)
    LAB_DATA=<folder> python -m tests.eval.ai_replay score in.json out.jsonl
"""

from __future__ import annotations

import asyncio
import json
import random
import sys
from bisect import bisect_left
from collections import defaultdict
from collections.abc import Mapping, Sequence
from dataclasses import asdict, replace
from datetime import UTC, date, datetime, time
from pathlib import Path
from statistics import fmean
from typing import Any
from zoneinfo import ZoneInfo

from engine.features.technicals import DailyBar
from trading_agents.desk import opportunities as opp
from trading_agents.desk import scorecard

STOCK_KINDS = ("high_year", "gap_run")
FIRST_NAMED, FIRST_HIDDEN, LAST_HIDDEN = date(2026, 2, 2), date(2017, 2, 1), date(2025, 12, 31)
WINDOW = 300
"""Bars the scanner sees, about what the live desk downloads."""
SEED = 20261223

Days = Sequence[Sequence[tuple[float, bool]]]
"""For each morning, every setup's result against SPY and whether it was taken."""


def question(
    day: date, spy: Sequence[DailyBar], stocks: Mapping[str, Sequence[DailyBar]],
    funds: Mapping[str, Sequence[DailyBar]], *, hidden: bool,
) -> dict[str, Any] | None:
    """What the desk would have offered at the open of ``day``. Every bar must be older."""
    if any(b[-1].day >= day for b in (spy, *stocks.values(), *funds.values()) if b):
        raise ValueError(f"a bar from {day} or later would show the answer")
    market = opp.market_state(spy)
    if market is None:
        return None
    found = [o for s, b in stocks.items() for o in opp.daily_setups(s, b, market)]
    if not found:
        return None
    found += [o for s, b in funds.items() for o in opp.fund_setups(s, b, market)]
    offered = opp.balance(found)
    names = {o.symbol: f"S{i}" if hidden else o.symbol for i, o in enumerate(offered, 1)}
    shown = [replace(o, symbol=names[o.symbol], id=f"{o.kind}:{names[o.symbol]}") for o in offered]
    return {
        "day": day.isoformat(), "hidden": hidden,
        "market": [market.mode, market.spy_vs_200d_pct, market.spy_vol_pct],
        "offered": [asdict(o) for o in shown],
        "real": {o.id: was.symbol for o, was in zip(shown, offered, strict=True)},
    }


def for_model(q: Mapping[str, Any]) -> dict[str, Any]:
    """What leaves this computer: no real names or dates when they are hidden."""
    return {k: v for k, v in q.items() if k != "real" and not (q["hidden"] and k == "day")}


def results(
    questions: Sequence[Mapping[str, Any]], picks: Mapping[str, set[str]],
    bars: Mapping[str, Sequence[DailyBar]],
) -> list[scorecard.Result]:
    """One result for each stock setup, on its first showing."""
    out = []
    on = {s: {b.day: b for b in bars[s]} for s in {"SPY", *(s for q in questions for s in q["real"].values())}}
    for q in questions:
        day = date.fromisoformat(q["day"])
        spy = on["SPY"][day]
        for o in q["offered"]:
            symbol = q["real"][o["id"]]
            bar = on[symbol].get(day)
            if o["kind"] not in STOCK_KINDS or bar is None:
                continue
            setup = scorecard.Setup(day, symbol, o["kind"], o["id"] in picks[q["day"]],
                                    bar.open, spy.open, day, bar.close, spy.close)
            if r := scorecard.follow(setup, bars[symbol], bars["SPY"]):
                out.append(r)
    return scorecard.once(out)


def by_day(rows: Sequence[scorecard.Result]) -> list[list[tuple[float, bool]]]:
    days = defaultdict(list)
    for r in rows:
        days[r.setup.day].append((r.vs_spy_pct, r.setup.picked))
    return list(days.values())


def edge(days: Days) -> float:
    """Average of taken less refused on the same morning, weighted by how much each tells us."""
    total = weight = 0.0
    for rows in days:
        a, b = [x for x, taken in rows if taken], [x for x, taken in rows if not taken]
        if a and b:
            w = len(a) * len(b) / len(rows)
            total, weight = total + w * (fmean(a) - fmean(b)), weight + w
    return total / weight if weight else 0.0


def mixed(days: Days) -> int:
    """Mornings where it took some and refused some. Only these can show a choice."""
    return sum(len({t for _, t in rows}) == 2 for rows in days)


def luck(days: Days, tries: int = 10_000) -> float:
    """Share of random choices, as many each morning as the model made, that did as well."""
    rng, real = random.Random(SEED), edge(days)
    split = [([x for x, _ in rows], [t for _, t in rows]) for rows in days if len({t for _, t in rows}) == 2]
    hits = sum(
        edge([list(zip(x, rng.sample(t, len(t)), strict=True)) for x, t in split]) >= real for _ in range(tries))
    return (hits + 1) / (tries + 1)


def spread(days: Days, tries: int = 4_000) -> tuple[float, float]:
    """Middle 95% of the edge when whole mornings are drawn again."""
    rng = random.Random(SEED)
    draws = sorted(edge(rng.choices(days, k=len(days))) for _ in range(tries))
    return draws[int(tries * 0.025)], draws[int(tries * 0.975)]


# Data from the lab, and the paid calls.


def history() -> tuple[dict[str, list[DailyBar]], dict[date, list[str]]]:
    """Every symbol's bars, and which stocks were among the most traded on each day."""
    sys.path.insert(0, str(Path(__file__).parent / "lab"))
    import numpy as np
    from market import M

    m = M()
    days = [date.fromisoformat(str(d)) for d in m.days]
    bars = {}
    for j, s in enumerate(m.syms):
        rows = np.flatnonzero(~np.isnan(m.C[:, j]) & ~np.isnan(m.O[:, j]))
        bars[s] = [DailyBar(days[t], *(float(x[t, j]) for x in (m.O, m.H, m.L, m.C, m.V))) for t in rows]
    return bars, {days[t]: [m.syms[j] for j in np.flatnonzero(m.uni[t])] for t in range(m.T)}


def build(kind: str) -> list[dict[str, Any]]:
    (bars, traded), hidden = history(), kind == "hidden"
    keys = {s: [b.day for b in rows] for s, rows in bars.items()}
    sessions = keys["SPY"]
    longest = max(opp.KINDS[k].hold for k in STOCK_KINDS)

    def before(s: str, day: date) -> list[DailyBar]:
        i = bisect_left(keys[s], day)
        return bars[s][max(0, i - WINDOW) : i]

    out = []
    for i in range(1, len(sessions) - longest):
        day, last = sessions[i], sessions[i - 1]
        if not (FIRST_HIDDEN <= day <= LAST_HIDDEN if hidden else day >= FIRST_NAMED):
            continue
        stocks = {s: b for s in traded[last] if s not in opp.FUNDS and (b := before(s, day)) and b[-1].day == last}
        funds = {s: b for s in opp.FUNDS if s in bars and (b := before(s, day))}
        if q := question(day, before("SPY", day), stocks, funds, hidden=hidden):
            out.append(q)
    # Mornings with a choice to make come first, in random order, so a small budget still
    # draws from the whole period.
    random.Random(SEED).shuffle(out)
    return sorted(out, key=lambda q: sum(o["kind"] in STOCK_KINDS for o in q["offered"]) < 2)


async def ask(questions: Sequence[Mapping[str, Any]], done: set[int], out: Path, limit_usd: float) -> None:
    """The live prompt, model, news and spending ledger. Stops once today's spend, the desk's
    own included, reaches ``limit_usd``. Places nothing."""
    from sqlalchemy import func, select

    from engine.db import async_session_factory
    from engine.db.models import LlmCall
    from trading_agents.desk import data
    from trading_agents.desk.agent import MAX_PICKS, build_prompt, decide
    from trading_agents.llm import LLM

    llm = LLM()
    for q in questions:
        if q["n"] in done:
            continue
        async with async_session_factory()() as session:
            midnight = datetime.now(UTC).replace(hour=0, minute=0, second=0, microsecond=0)
            spent = float(await session.scalar(select(func.coalesce(func.sum(LlmCall.cost_usd), 0)).where(
                LlmCall.called_at >= midnight, LlmCall.is_mock.is_(False))) or 0)
        if spent >= limit_usd:
            print(f"stopped at ${spent:.3f} today", flush=True)
            return
        offered = [(o := opp.Opportunity(**row), list(o.rules.forms)) for row in q["offered"]]
        news: dict[str, list[str]] = {}
        if not q["hidden"]:
            at = datetime.combine(date.fromisoformat(q["day"]), time(9, 40), ZoneInfo("America/New_York"))
            news = await data.headlines([o.symbol for o, _ in offered], at.astimezone(UTC))
        choice = await decide(
            llm, build_prompt(
                market=opp.Market(date.min, *q["market"]), minutes_left=380, offered=offered, open_trades=[],
                record=[], news=news,
                room={"new_share_positions": 15, "options_allowed": True, "new_trades_left_today": 5}),
            offered, [], max_picks=MAX_PICKS, user_id=None)
        with out.open("a") as f:
            f.write(json.dumps({
                "n": q["n"], "problem": choice.problem, "news": news, "view": choice.market_view,
                "picks": [[p.opportunity.id, p.form, p.hold, p.conviction, p.reason] for p in choice.picks],
                "passed": list(choice.passed), "dropped": list(choice.dropped)}) + "\n")
    print("finished", flush=True)


def report(questions: Sequence[Mapping[str, Any]], answers: Sequence[Mapping[str, Any]]) -> None:
    good = {a["n"]: a for a in answers if a["problem"] is None}
    asked = [q for i, q in enumerate(questions) if i in good]
    stocks = {q["day"]: [o["id"] for o in q["offered"] if o["kind"] in STOCK_KINDS] for q in asked}
    ai = {q["day"]: {p[0] for p in good[i]["picks"]} for i, q in enumerate(questions) if i in good}
    print(f"{len(asked)} mornings from {min(ai)} to {max(ai)}, {len(answers) - len(good)} failed answers")
    bars, _ = history()

    def mean(rows: Sequence[scorecard.Result], field: str) -> str:
        return f"{fmean(getattr(r, field) for r in rows):+.2f}" if rows else "-"

    print(f"{'':22}{'taken':>7}{'each %':>8}{'vs SPY':>8}{'refused':>9}{'vs SPY':>8}")
    for name, picks in (("the AI", ai), ("first 4 on the list", {d: set(x[:4]) for d, x in stocks.items()}),
                        ("every setup", {d: set(x) for d, x in stocks.items()})):
        rows = results(asked, picks, bars)
        took, left = [r for r in rows if r.setup.picked], [r for r in rows if not r.setup.picked]
        print(f"{name:22}{len(took):7}{mean(took, 'gain_pct'):>8}{mean(took, 'vs_spy_pct'):>8}"
              f"{len(left):9}{mean(left, 'vs_spy_pct'):>8}")
        days = by_day(rows)
        if mixed(days):
            low, high = spread(days)
            print(f"{'':22}same morning, taken less refused: {edge(days):+.2f} points over {mixed(days)} mornings, "
                  f"95% range {low:+.1f} to {high:+.1f}. Random choices did as well {luck(days):.0%} of the time")


if __name__ == "__main__":
    command, source, *rest = sys.argv[1:]
    if command == "questions":
        made = build(source)
        Path(rest[0]).write_text(json.dumps(made))
        print(len(made), "mornings,", sum(o["kind"] in STOCK_KINDS for q in made for o in q["offered"]), "stock setups")
    elif command == "ask":
        todo = [for_model(q) | {"n": q.get("n", i)} for i, q in enumerate(json.loads(Path(source).read_text()))]
        answers = Path(rest[0])
        done = {json.loads(line)["n"] for line in answers.read_text().splitlines()} if answers.exists() else set()
        asyncio.run(ask(todo, done, answers, float(rest[1])))
    else:
        report(json.loads(Path(source).read_text()), [json.loads(x) for x in Path(rest[0]).read_text().splitlines()])
