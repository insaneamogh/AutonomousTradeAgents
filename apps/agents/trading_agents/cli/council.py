"""Run one council smoke test with synthetic market features."""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
import sys

from trading_agents.llm import LLM
from trading_agents.runtime import run_council

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s — %(message)s")
log = logging.getLogger("agents.cli")


async def _main(symbol: str, horizon: str) -> int:
    llm = LLM()
    log.info("LLM mode: %s", "MOCK" if llm.mock else "REAL")
    log.info("Running council for %s (horizon=%s)…", symbol, horizon)

    result = await run_council(symbol=symbol, horizon=horizon, llm=llm)  # type: ignore[arg-type]

    print("\n=== COUNCIL RESULT ===")
    print(f"Symbol:         {symbol}")
    print(f"Regime:         {result.get('regime')}")
    print(f"Final action:   {result['final_action']}")
    print(f"Risk approved:  {result['risk_approved']}  ({result['risk_reason']})")
    if result.get("risk_veto_rule"):
        print(f"Veto rule:      {result['risk_veto_rule']}")
    if result.get("technical"):
        t = result["technical"]
        print(f"Technical:      score={t['score']:.1f} conf={t['confidence']:.2f}")
    if result.get("fundamental"):
        f = result["fundamental"]
        print(f"Fundamental:    score={f['score']:.1f} conf={f['confidence']:.2f}")
    if result.get("macro"):
        m = result["macro"]
        print(f"Macro:          score={m['score']:.1f} conf={m['confidence']:.2f}")
    sel = result.get("selected_strategy")
    if sel:
        print(
            f"Selector:       strategy={sel} conf={result.get('selector_confidence', 0.0):.2f}"
        )
        if result.get("selector_rationale"):
            print(f"                {result['selector_rationale']}")
    else:
        print("Selector:       HOLD (no strategy fit)")
        if result.get("selector_rationale"):
            print(f"                {result['selector_rationale']}")
    print("\n--- PROPOSAL (DTO) ---")
    print(json.dumps(result["proposal"], indent=2) if result["proposal"] else "(none — HOLD or VETOED)")
    return 0


def main() -> int:
    """Parse argv and run one council pass. Returns a process exit code."""
    parser = argparse.ArgumentParser(description="Council smoke test.")
    parser.add_argument("--symbol", default="NVDA")
    parser.add_argument("--horizon", default="short", choices=["intraday", "short", "mid", "long"])
    parser.add_argument(
        "--no-langgraph",
        action="store_true",
        help=argparse.SUPPRESS,
    )
    args = parser.parse_args()
    return asyncio.run(_main(args.symbol, args.horizon))


if __name__ == "__main__":
    sys.exit(main())
