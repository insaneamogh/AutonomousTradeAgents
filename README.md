# Morrow

Morrow scans a watchlist, proposes trades, checks account risk and records what happened. The [Alpaca paper guide](docs/MORROW.md) covers setup, model costs and evaluation. The [Daybook guide](docs/daybook/README.md) explains the web and mobile screens.

## Follow one trade in five files

Run `make core` for five plain-text copies in `core-review/`. They contain source code only. Edit the originals and rerun the command to refresh them.

| Step | Start here | What to check |
| --- | --- | --- |
| 1 | [runtime.py](apps/agents/trading_agents/runtime.py) | `run_council` loads features, identifies their source and records the decision. |
| 2 | [graph.py](apps/agents/trading_agents/graph.py) | `run_graph` chooses the steps for Quant, Hybrid or Research and reports progress. |
| 3 | [strategy_fit.py](apps/agents/trading_agents/nodes/strategy_fit.py) | Strategies compete on fit. A weak candidate can stop before any paid review. |
| 4 | [quant.py](apps/agents/trading_agents/nodes/quant.py) | Quant drafts an equity proposal. Hybrid can request an event veto only after the draft passes risk checks. |
| 5 | [risk_officer.py](apps/agents/trading_agents/nodes/risk_officer.py) | The [risk engine](packages/engine/engine/risk/engine.py) checks the draft and records any veto. |

A proposal can still expire or be declined. Follow [approval and execution](apps/api/app/services/orders/executor.py), [broker fills](apps/api/app/services/orders/order_sync.py) and [exits](apps/api/app/services/orders/position_manager.py) to verify a trade. The [options tool guard](apps/agents/trading_agents/options/tools/guard.py) has separate checks for direct tool calls.

## Run locally

Use Python 3.12, uv, Node 20+ and pnpm 9. For native iOS builds install Xcode and CocoaPods.

```sh
make install            # or make install-ios for the native workspace
make dev-agents         # synthetic smoke test in Quant mode
make dev-api            # FastAPI on port 8000
make dev-mobile         # Expo in another terminal
```

For a connected paper account, configure [Postgres and server secrets](docs/README.md), migrate with `make migrate` and start `make dev-api-postgres`. Keep live trading and auto-approval off during evaluation. Use `make test` for JS and Python tests.

## Evidence

The [historical evaluation](docs/PLAN_PLATFORM.md) found no reliable entry edge in the tested signals. The [evaluation suite](apps/agents/tests/eval/README.md) and recorded fixtures are kept for reproducibility. Ghost P&L estimates the outcome of skipped trades. Only broker fills establish executed trades.

Paper-trading results are hypothetical and do not represent actual trading. Options trading carries substantial risk. Nothing in this repository is investment advice.
