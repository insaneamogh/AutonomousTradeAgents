# Morrow · Alpaca paper evaluation

Morrow is the app name. Daybook is the journal design. Existing app identifiers, deep links and the paper/live control are preserved. Deploy the matching API and client together. This branch does not change Railway variables or account permissions.

## Owner-only paper connection

Hosted accounts normally connect via OAuth. For server-managed Alpaca paper credentials, verify the Morrow user ID and Alpaca account number together. Set `ALPACA_ENV_CONNECTION_USER_IDS` to that one ID and `ALPACA_ENV_PAPER_ENABLED=1`. The scheduler identity alone grants no hosted access. Review auto-approval consent and outstanding orders before restoring access, as scheduled trading can resume immediately. Never put broker secrets in Expo configuration.

## First run

Use a migrated Postgres database and the existing auth, encryption and Alpaca OAuth configuration. For a no-model evaluation, set these values in the API environment before startup.

```dotenv
USE_POSTGRES=1
MORROW_MODE=quant
MAX_DAILY_LLM_SPEND_USD=0
TRADING_MODE=paper
LIVE_TRADING_ENABLED=0
AGENTS_REQUIRE_REAL_DATA=1
COUNCIL_SCHEDULER_ENABLED=1
COUNCIL_BASELINE_ENABLED=1
AUTO_APPROVE_ENABLED=0
```

1. Sign in and connect an Alpaca paper account. Keep Ask first selected. Check that the account and paper indicator agree. Wait for the reconciler to receive the first portfolio snapshot.
2. Add US equities to the watchlist. In Approvals, run one symbol. The ledger should show the price date, decision source and reason. A hold or veto is a valid result. Data access and market hours affect what can run. An empty watchlist produces no scheduled proposals.
3. Check System status and the authenticated GET /api/v1/agent/autonomy report. Confirm Quant, broker readiness, the scheduler and the next scan. Check the drawdown halt independently. A healthy /health response only establishes service availability.
4. Verify multiple scans with no paid calls before evaluating automation. In a dedicated paper deployment, the operator can separately enable AUTO_APPROVE_ENABLED. Each account still needs its own consent. The account must be paper, the global live switch off and the regular US session open. Turning off automatic approval stops new automatic submissions. It does not cancel existing orders or close holdings.
5. Trace proposal, risk check, order acknowledgement, actual fills and closes separately. Review legacy pending proposals and existing positions before rollout. Proposals without verifiable account and decision provenance require fresh analysis. Check protective orders directly at the broker for legacy positions.

## Model policy

- Quant uses no model calls. It supports Alpaca US equity analysis, checks daily market data, sizes from broker equity and uses the existing risk engine. Options and unsupported instruments hold in this mode.
- Hybrid drafts and risk-checks exactly like Quant, and only then, for an approved proposal with something to read (a headline in the last 48 hours, or earnings inside the holding horizon), asks one cheap-model event veto. It sees the symbol, direction, horizon, sanitised headlines (at most 12, 200 characters each, treated as untrusted data) and earnings timing, and no indicators or account data. It answers APPROVE or VETO with a fixed category. A veto can only turn the approval into HOLD (`event_veto`); it cannot change direction, size, price, stop, target or confidence. Malformed output, a failed news fetch, an unavailable model or a reached call cap also hold (`event_check_failed`). A risk veto never calls a model. The process-local cache is scoped by user and evidence for five minutes.
- Hybrid does not ask the analysts to approve an entry. From 2026-12-21 it required all three; none of the 37 entries that reached the vote passed, mostly because a report came back incomplete. The analysts remain in Research.
- An entry is held for the window its signal measures (5 to 60 sessions), not a flat 5 days. Stops, targets and exit signals still apply first.
- By default both modes use the shared dollar limits ($1 per UTC day and $20 per UTC month). MAX_DAILY_LLM_CALLS is an optional additional cap per UTC day. A malformed or negative value means zero calls. Scheduled runs never use Research; they use Hybrid.
- Research uses the extended analyst graph with proposal approval. Options market data may require shared provider credentials. Runtime proposals go through the approval boundary.
- On Railway, missing provider credentials or a zero spending limit selects Quant. With credentials and a positive budget, an unset mode selects Hybrid. Explicitly set Quant during evaluation. Local development without an explicit mode uses the legacy demo path. Run tests with provider and broker credentials removed.
- Paid model calls require Postgres outside demo. MAX_DAILY_LLM_SPEND_USD caps estimated admissions across workers per UTC day. Optional MORROW_USER_DAILY_USD restricts each user within that total and denies unattributed requests. Reservations are recorded before dispatch and reconciled with usage. Missing usage or an ambiguous timeout retains a conservative charge. Provider invoices can differ from estimates.

## Desk agent

`MORROW_DESK=agent` replaces the US watchlist sweep and the trigger loop with one autonomous desk. It runs only in paper mode with live trading off, on a paper Alpaca connection whose owner allowed automatic trades. Other accounts keep the watchlist sweep, and with the variable unset nothing changes.

Every `DESK_INTERVAL_MINUTES` (default and minimum 5) while the US market is open, except the first and last ten minutes:

1. Code scans the 300 most traded stocks and a few index, bond and gold funds on completed daily bars, plus today's quotes. It offers four setups: new one-year high on heavy volume, fund fade (a short, only with `ALLOW_SHORTS=1`), strong gap, and rising macro fund. In the last 30 minutes, fund setups are judged on today's prices as if the day were done. SPY against its 200-day average sets the market state. Within 2% either way counts as choppy. Below that, no stock setup is offered.
2. Code repeats this every run. The model is asked only when something new appears, or hourly while trades are open, at most 24 times a day, 6 of them kept for the last hour. One call sees up to 24 setups, the open desk trades, the desk's own closed-trade record and recent headlines. It picks as many as are worth it, and for each the form (shares, or a bought call on a new high) and the hold, from five minutes to the setup's limit (up to two years). It can also close an open desk trade. It also sees how long each open trade was meant to run and why it turned a setup down earlier that day. An exit that does not go through is shown in the app and tried again on the next look.
3. Each pick goes through the normal drafting, risk, news veto, automatic approval and execution path. The model cannot set a symbol outside the list, a direction, a size, a price or a stop. An unreadable reply opens and closes nothing.

Puts, single-stock dips and short-dated calls lost in ten years of tests and were removed. Calls are chosen 35 to 60 days out, at or in the money, and held at most 20 sessions. `DESK_CASH_FUND=SPY` keeps idle cash in SPY and 10% of the account in cash (`services/orders/cash_fund.py`). When SPY closes more than 2% below its 200-day average, all of it is sold and idle money stays in cash until SPY is back above that line. The desk sells SPY when trades need the money. SPY is the only symbol allowed past the per-position limit, only on that path, and it does not use up a trade's place. A drawdown halt stops it buying. On this paper desk a halt ends by itself at the next session. Elsewhere the owner must acknowledge it. A share trade is sold when a day closes past its setup's stop. An emergency stop twice as far away rests at the broker for the day. A trade meant to end the same day keeps the near stop at the broker instead. Only options are paused after a losing run. Fund bounces and strong moves of the day are no longer bought. Open ones still leave on their own rules. A short is offered only while the 10% limit on shorts has room for a full one. One the broker does not lend is left out before the model is asked. `DESK_RECORD_START` (2026-12-24, the start of the six-month paper trial) is the first day the scorecard counts. A pick that waited over three minutes is not bought if its price has moved more than 2.5%. Trades keep every existing risk cap. There is no limit on the number of new trades a day unless `AUTO_APPROVE_MAX_PER_DAY` is set. While the desk runs, only its own trades are approved automatically: any other scan's proposals wait for a tap.

**Scorecard.** Every setup the model is asked about is saved with its price (`desk_setups`), taken or refused. `trading_agents/desk/scorecard.py` follows each one by the setup's own exit, stop and typical hold, and compares taken, refused and every setup with SPY. The verdict compares chosen with refused setups of the same kind, counts each day as one piece of evidence, and waits for 20 finished setups on 20 different days on each side. Real dollars are shown apart, because there the model also chose the form, the hold and some exits. An option pick is scored on its stock. It updates twice a session and shows on the Agents tab.

A setup and form with 20 closed trades and a negative average return rests for 28 days, then gets five trial trades.

`GET /api/v1/agent/desk` returns the latest run. `python -m trading_agents.desk.dry_run [--agent]` scans the real market and places nothing.

What each setup did in tests is in [STRATEGY_RESULTS.md](STRATEGY_RESULTS.md) and is shown to the model. The model's own judgement cannot be backtested, so the paper record is the test.

## Trade grades

`GET /api/v1/review/report` grades every finished US trade from prices: against SPY over the same days (40), timing (20), exit (40). A is 80 and up, B 65, C 50, D 35. An option left to expire or exercise scores zero for its exit. Without prices, a trade is graded on result and exit alone. The user's own verdict stays separate.

## Research and rollback

GET /api/v1/strategies/research/AAPL requires an authenticated, verified Alpaca paper account. It runs five reference strategies on completed daily bars with 260 warm-up and 60 evaluation bars per window. Results are reference simulations. The paired shadow comparison examines only completed Hybrid reviews, measuring directional change from the next session open to the fifth close. A review veto contributes zero to Hybrid. These gross signal returns exclude fees, slippage, portfolio constraints and fill uncertainty. They are separate from realized and Ghost P&L.

Optional MORROW_STRATEGY_PAUSES=1 pauses new Quant and Hybrid paper proposals when both of the last two groups of ten closed trades for that account and strategy have negative total realized P&L within 90 days. The pause lasts seven days after the latest close. This heuristic is off by default. It does not close positions or change strategy code. The research report returns current pauses. New strategies are never promoted by this endpoint.

To stop generating new scheduled proposals, disable COUNCIL_SCHEDULER_ENABLED. Keep the reconciler and protective exit manager running. A separate paper soak, restart drill, performance comparison and connected-account verification are still required before any further release decision.

## Model diagnostics and failover

Set server secrets on the API service only. Never put a key in Expo configuration. Each provider uses its own key. Configure any subset of these three.

| Provider | Secret | Default model |
| --- | --- | --- |
| Anthropic | ANTHROPIC_API_KEY | Claude by council tier, normally Sonnet 4.6 |
| Gemini | GEMINI_API_KEY | gemini-3.1-flash-lite |
| OpenAI | OPENAI_API_KEY | gpt-4.1-mini |

With LLM_PROVIDER=auto or unset, Hybrid prefers Gemini for its event veto. Research prefers Gemini for routing and technical analysis and OpenAI for macro, fundamental analysis and reflection. Remaining candidates follow Anthropic, Gemini, OpenAI order. Set LLM_PROVIDER to anthropic, gemini or openai to put that provider first. Other configured providers can receive the same prompt and tool history on failover. To restrict traffic to a single provider, select it explicitly and set LLM_FALLBACK_ENABLED=0. The legacy glm and jev selections remain separate.

Use MORROW_MODE=hybrid and a positive MAX_DAILY_LLM_SPEND_USD with Postgres to enable selective paid review. Keeping Quant or a zero budget disables calls even with keys installed. Rejected credentials cause that worker to skip the key until it changes or the process restarts. A rate limit or temporary outage pauses the route for at least one minute. Only explicit pre-generation rejections release the cost reservation. Timeouts can incur charges. The next provider needs its own reservation. An unavailable required review holds the current trade. New runs use Quant if all routes are unavailable.

Open System status to inspect each provider. Configured means a key exists. Healthy means a successful call was observed in the last 15 minutes. This is worker-local history. Different replicas and a separate CLI process can show different observations. Reading the report makes no billable requests.

For a configuration-only check, run `python -m trading_agents.provider_check --provider gemini` in the API environment. Substitute openai or anthropic to inspect the other keys. The optional --live flag sends a synthetic direction request and a tool request and may incur charges. The probe pins the selected provider and places no orders. Keep live trading off during validation.

## Data sources and paper comparison

A connected Alpaca account supplies account information, daily bars, snapshots, company actions, news and borrow checks, subject to entitlements. Shared ALPACA_API_KEY and ALPACA_SECRET_KEY can supply market reads. Asset eligibility stays account-specific. ALPACA_STOCK_FEED defaults to iex. Only choose sip with consolidated access. A denied request does not silently switch feeds. The engine caches common indicators by identical input bars. Account state and execution permissions remain separate.

Server data configuration

- Set SEC_USER_AGENT to the operator name followed by a monitored email address to enable EDGAR company facts. No SEC API key is required. Use SEC_FORM4_ENABLED=1 for 30-day filing counts. Counts do not establish purchase or sale direction. Use the same cutoff for financial statement comparisons. Each worker allows up to two SEC requests per second. Coordinate limits across replicas before scaling.
- FRED_API_KEY enables US rates, volatility, dollar, unemployment, yield curve and CPI series.
- FINNHUB_API_KEY enables earnings dates and reported EPS surprises subject to access. Missing dates are unknown.
- Under System status, expand Autonomy to see configured sources and the last recorded coverage for the connection. Open a new Ledger decision and expand Inputs to check its ten data categories. Coverage is independent of the risk verdict. Financial, macro and earnings inputs inform selective reviews. They do not automatically override the strategy.

In Agents, use Paper comparison with a US ticker. The matched simulation uses recorded, completed reviews on that paper connection. It enters at the following open and exits at the fifth close, excludes overlapping windows and compares against continuous SPY exposure. It evaluates reviewed signals before risk checks and excludes dividends, financing and model fees from returns. Estimated model spending is separate. Costs default to 1 basis point in fees and 5 in slippage per side. Use feeBps and slippageBps on the research endpoint to change assumptions. Fewer than 20 samples is flagged. A new Quant-only account will have no paired evidence until Hybrid reviews mature. No orders are placed by this study.

## Ask Morrow

Type `Approve AAPL` or `Decline AAPL` for a pending equity proposal, or `Close AAPL` for a full managed equity exit. These commands and “What needs my approval?” work without a paid model call. Broker actions require a separate confirmation tap. One short-lived preview per user is valid at a time. The server consumes it once and checks the paper account and trade again before using the usual execution and risk checks. Confirmation means submission can proceed. Check the Ledger for the actual fill. The existing automatic paper consent is independent of chat.

Ask for daily setups, long-term candidates, bearish names or an individual company analysis. These screens use daily price history. A result is not an order. Options previews require an existing eligible long limit proposal and show the contract and total premium. A drawdown percentage requires clarification of the maximum premium in dollars.

Ask Morrow cannot create arbitrary orders, close partial positions or switch on live trading. Chat questions and model-assisted trade checks use the same dollar budgets. Agents shows the latest usage estimates.
