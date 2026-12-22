"""Scan the real market and show what the desk would see. Places nothing.

    python -m trading_agents.desk.dry_run [--agent] [--universe N]

There is no broker, database or approval code in this path. ``--agent`` makes
one paid model call and prints the choice.
"""

from __future__ import annotations

import argparse
import asyncio
from collections import Counter
from datetime import UTC, datetime

from trading_agents.desk import data
from trading_agents.desk import opportunities as opp
from trading_agents.desk.agent import build_prompt, decide


async def run(*, agent: bool, limit: int) -> None:
    now = datetime.now(UTC)
    symbols = (await data.build_universe(now.date()))[:limit]
    print(f"universe {len(symbols)}: {' '.join(symbols[:12])} ...")
    bars = await data.daily_bars(symbols, now.date())
    market = opp.market_state(bars.get("SPY") or [])
    if market is None:
        print("SPY history is missing: the desk would not run")
        return
    print(f"history {len(bars)} symbols, last session {market.as_of}, market {market.mode} "
          f"({market.spy_vs_200d_pct:+.1f}% vs 200-day, volatility {market.spy_vol_pct:.0f}%)")
    funds = {*opp.INDEX_ETFS, *opp.MACRO_ETFS}
    live = await data.quotes([*symbols, "SPY"])
    found = [o for s in symbols if s in bars for o in opp.daily_setups(s, bars[s], market)]
    found += [o for s in sorted(funds & bars.keys()) for o in opp.fund_setups(s, bars[s], market)]
    if "SPY" in live:
        spy = (live["SPY"].price / bars["SPY"][-1].close - 1) * 100
        found += [o for s in symbols if s in live and s in bars
                  for o in opp.day_setups(s, bars[s], live[s], spy)]
    print(f"live quotes {len(live)}, setups {len(found)}: {dict(Counter(o.kind for o in found))}")
    offered = [(o, list(o.rules.forms)) for o in opp.balance(found)]
    for o, forms in offered:
        print(f"  {o.id:22} score {o.score:6.2f}  {'/'.join(forms):12} {o.evidence}")
    news = await data.headlines([o.symbol for o, _ in offered], now)
    print(f"headlines for {len(news)} of {len(offered)}")
    if not agent:
        return
    from trading_agents.llm import LLM

    choice = await decide(
        LLM(), build_prompt(market=market, minutes_left=240, offered=offered, open_trades=[], record=[],
                            news=news, room={"new_share_positions": 10, "options_allowed": True}),
        offered, [], max_picks=4, user_id=None)
    print(f"\n{choice.market_view}\nproblem: {choice.problem}; dropped: {list(choice.dropped)}")
    for p in choice.picks:
        print(f"  TAKE {p.opportunity.id} as {p.form} for {p.hold}, conviction {p.conviction}: {p.reason}")
    for ident, why in choice.passed:
        print(f"  pass {ident}: {why}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--agent", action="store_true")
    parser.add_argument("--universe", type=int, default=data.UNIVERSE_SIZE)
    args = parser.parse_args()
    asyncio.run(run(agent=args.agent, limit=args.universe))
