# Fable 5 Findings — Agent System Audit

> ## ⚠️ READ THIS FIRST — §1-§5 BELOW ARE A HISTORICAL SNAPSHOT
>
> **Everything from here to the `# Build log` heading was written on
> 2026-06-12 and has NOT been maintained since.** Several of its
> headline findings are now false. It is kept because the reasoning is
> still useful and because deleting an audit to make the project look
> better is the wrong instinct — but read it as history, not as status.
>
> Known to be out of date, verified against the code on 2026-09-02:
>
> | §3 "verified break" | Actual state today |
> |---|---|
> | Break 3 — "auto-approval doesn't exist; nothing executes server-side" | **Fixed.** Auto-approve shipped; the agent opens positions unattended. |
> | Break 2 — "orders are never persisted on execution" | **Fixed.** `order_store.py` persists on submit and reconciles on fill. |
> | Break 5 — "circuit breaker watches fake data, fixture user only" | **Fixed.** `ReconcilerFleet` ticks real broker connections every 30s. |
> | "100% synthetic features, even in the production cron" | **Stale.** Live Alpaca bars/chains feed the council. |
> | "Paper trading realism: in-memory book" | **Stale.** Real Alpaca paper fills; options fills are live. |
>
> Still true and still worth reading: §2 (architecture compliance),
> §4 (the determinism tiers), and the framing of §4.1's "a test that
> passes before your fix proves nothing".
>
> **For current status, read the newest entries under `# Build log`.**
> That section IS maintained, newest first.

**Date:** 2026-06-12 *(snapshot — see the banner above)*
**Scope:** Full audit of the agent council, deterministic engine, broker layer, API, data provenance, and the end-to-end "connect broker → agent auto-trades" loop.
**Method:** 3 parallel codebase exploration passes + direct line-level verification of every load-bearing claim. Everything in §3 (loop breaks) and §4 (determinism) was verified by reading the cited source directly, not just reported by exploration.

---

## 1. TL;DR

The one architectural rule — **"agents propose, deterministic code disposes"** — holds. Agents never touch the broker, never fetch data, never `eval()` anything, and the Risk Officer is pure Python. That foundation is real and tested.

But the product promise — *"connect Alpaca/Zerodha and the agent auto-trades for you"* — is **not implemented yet**, and the deterministic safety chain has one serious hole at exactly the moment it matters most: live order placement.

| Area | Verdict |
|---|---|
| Architecture rule (agents propose / code disposes) | ✅ Holds — verified, no violations found |
| Risk engine (14 named rules, ordered, first-veto-wins) | ✅ Solid, well-tested (~1,400 lines of tests) |
| Backtester + 5 reference strategies | ✅ Exists, shares live risk/sizing code |
| **Execution-time risk re-check (live path)** | 🔴 **Hollow context — most rules physically can't fire** |
| **Order persistence / audit chain at execution** | 🔴 **Orders never written to DB; PDT ledger can never populate** |
| **Auto-approval / server-side execution** | 🔴 **Doesn't exist — every trade requires a manual tap** |
| **Daily cron → user notification** | 🔴 **Cron proposals never push; they expire in 15 minutes, unseen** |
| **Circuit breaker data source** | 🔴 **Watches a mock poller with fake equity, fixture user only** |
| LLM determinism controls (temperature, timeout, schema) | 🟡 None set — unbounded variance, silent fallbacks |
| Council input data | 🟡 100% synthetic features, even in the production cron |
| Paper trading realism | 🟡 Fills at the proposal's own assumed price; in-memory book |
| Reflection loop | 🟡 Built, never scheduled — confidence priors never move |
| Observability (Sentry, conversation logs, prompt versioning) | 🟡 Not wired |
| Docs vs code (Zerodha, LiteLLM proxy) | 🟡 CLAUDE.md/PLAN.md are stale relative to the codebase |

**Bottom line:** the system is an excellent *propose-and-audit* machine today. It is not yet a *trading* machine. The five breaks in §3 are the gap between the two, and four of them are deterministic-plumbing work, not agent work.

---

## 2. What's working — architecture compliance

Verified across `apps/agents/`, `packages/engine/`, `packages/broker/`:

- **7-node LangGraph council** ([graph.py](apps/agents/trading_agents/graph.py)): Router (Haiku) → Technical/Fundamental/Macro analysts (Haiku/Sonnet) → Selector (Haiku) → Drafter (Sonnet) → **Risk Officer (no LLM at all** — [risk_officer.py](apps/agents/trading_agents/nodes/risk_officer.py)). Selector HOLD short-circuits to END. A plain-asyncio fallback mirrors the graph when LangGraph isn't installed.
- **Sizing is never the LLM's call.** The Drafter's qty is ignored; sizing is delegated to `engine.sizing.atr_position_size` — a deterministic vol-targeted formula ([atr.py](packages/engine/engine/sizing/atr.py)): risk dollars = `risk_pct × equity × confidence`, qty = risk dollars / (ATR × stop multiple), clamped to min/max % of equity.
- **14 named risk rules** in [packages/engine/engine/risk/rules/](packages/engine/engine/risk/rules/), evaluated in a fixed order (catastrophic → sizing trims → aggregate exposure), first veto wins: `drawdown_halt`, `forbid_short_phase_0`, `lot_size_block`, `min_council_confidence`, `min_specialist_avg_score`, `pdt_block`, `mis_square_off_block`, `max_open_positions`, `max_position_pct_trim`, `derivative_notional_cap`, `correlation_cap`, `sector_concentration`, `single_name_concentration`, `wash_sale_warning`. Every veto carries a named `veto_rule` for the audit log.
- **No boundary violations.** Zero broker imports in agent code; zero direct Alpaca/Kite HTTP calls outside `packages/broker`; no `eval`/`exec` of LLM output; all LLM JSON is parsed then validated against allow-lists (verdict ∈ BUY/SELL/HOLD, strategy ∈ registry).
- **Backtester shares the live code.** The event-driven backtester's `RiskGate` calls the same `engine.risk.evaluate` and the same sizing the live path uses, and 5 hand-coded reference strategies exist (SMA crossover, RSI mean-reversion, momentum, breakout, vol-regime switch).
- **Reflection is properly bounded.** The reflection agent can only nudge per-strategy confidence ±0.10 per cycle, double-clamped to [0.05, 0.95] — LLM output adjusts a prior, never a trade.
- **Audit-first schema.** `agent_decisions` captures the full council run (scores, narratives, proposal JSONB, risk verdict, user response, fills); `ghost_outcomes` tracks counterfactual P&L for vetoed/declined/expired picks; veto ledger, calibration scorecard, and decision-timeline endpoints all read from it.

This is the part of the codebase to protect. Nothing below requires weakening it.

---

## 3. The auto-trade loop — five verified breaks

### Intended flow vs. what actually runs

```
INTENDED (PLAN.md / CLAUDE.md)
  market calendar → real features → council → risk gate → push to user
   → approve (or auto-window) → execute via broker → persist order + fills
   → reconcile real account → circuit breaker on real drawdown
   → EOD ghost eval → reflection updates priors

ACTUAL (today)
  cron (any day, incl. holidays) → SYNTHETIC features → council (mock LLM
   unless key set) → risk gate (real ctx) → row in DB … ✖ no push
   → proposal expires in 15 min unseen
   → IF user happens to open app and taps approve → mobile calls execute
   → risk re-check with EMPTY positions/halt/PDT … ✖ most rules can't fire
   → order placed → ✖ never persisted to orders table
   → reconciler ticks against MOCK broker data, fixture user only
   → ghost eval ✓ → reflection: ✖ never runs
```

### Break 1 — Execution-time risk re-check runs on a hollow context (live path) 🔴

**Evidence:** [executor.py:336-354](apps/api/app/services/executor.py) — `_build_risk_context` fetches equity and buying power from the broker, then:

```python
# PDT / drawdown halt / wash-sale state lives in our DB, not the
# broker. Phase 3.5 follow-on wires them; for the smoke we use
# conservative defaults (no halt, no PDT count).
return RiskContext(
    ...
    open_positions=tuple(),  # broker positions DTO → PortfolioPosition mapping is a follow-on
)
```

**Impact:** the comment says "conservative defaults" but empty positions are the *permissive* direction for most rules. At the exact moment a real order is placed:
- `max_open_positions`, `single_name_concentration`, `sector_concentration`, `correlation_cap` **pass trivially** (no positions to count).
- `drawdown_halt` **cannot fire** (no halt state loaded) — the circuit breaker is invisible to the executor.
- `pdt_block` **cannot fire** (day-trade count always 0).
- `forbid_short_phase_0` inverts: with no positions visible, **every SELL is blocked**, including legitimate position exits.

The council-time check (Risk Officer) *does* use a real context via `PostgresRiskContextProvider`. So the first gate is real and the last line of defense is hollow — backwards from what you want, since proposals age between drafting and approval.

**Fix:** reuse the existing `PostgresRiskContextProvider` pattern inside the executor: map broker positions → `PortfolioPosition`, load `circuit_breaker_state` + `pdt_ledger` from the DB, and **fail closed** (refuse to execute) if context assembly fails. This is pure deterministic plumbing — no agent changes.

### Break 2 — Orders are never persisted on execution 🔴

**Evidence:** [executor.py:192](apps/api/app/services/executor.py) returns `OrderResponse(id=str(uuid.uuid4()), ...)` with the module docstring stating: *"Real Postgres `orders` persistence — for the Postgres backend this lands in a follow-on; today we return the in-memory `Order` DTO."* No fill polling exists ("Phase 4 hardening").

**Impact:**
- The audit chain `agent_decision → order → order_fills → realized P&L` — the core compliance story of the product — is broken at its most important link. The tables exist (migration 0001); nothing writes them from the live path.
- `pdt_ledger` derives from orders, so it can never populate — which means **even after Break 1 is fixed, `pdt_block` would still have nothing to count.** These two breaks compound.
- `agent_decisions.fill_qty / fill_avg_price / realized_pnl` stay empty → strategy performance, review queue, and calibration scorecard are computing over incomplete data for any executed trade.

**Fix:** in `execute_proposal`, write the `Order` row (status `pending_submit` → broker response) inside the same transaction scope as the decide() call, link `agent_decision_id`, and add a fill-poller job that updates `orders`/`order_fills` and appends to `pdt_ledger` on same-day round trips.

### Break 3 — Auto-approval doesn't exist; nothing executes server-side 🔴

**Evidence:** `approval_mode` appears exactly once in the entire API — hardcoded `"ask"` at [postgres_store.py:190](apps/api/app/services/postgres_store.py). The only execution entry point is `POST /api/v1/orders/execute/{proposal_id}` ([orders.py](apps/api/app/routers/orders.py)), called by the mobile app after a manual approve.

**Impact:** CLAUDE.md's v1 scope line — *"Self-approval per trade + auto-window"* — is half-built. The "agent auto-trades for the user" promise is currently: agent proposes → user must notice, tap approve, and the app triggers execution. If the user does nothing, nothing ever trades. There is no worker, no queue, no window check anywhere.

**Fix (this is the product feature):** an `approval_mode='auto'` per-user setting with an explicit auto-window (e.g., market hours), a server-side executor worker that picks up risk-approved proposals inside the window, re-runs risk (with Break 1 fixed), executes with per-trade and per-day notional caps, and pushes a *"the agent bought 12 NVDA"* notification after the fact. Manual mode stays the default.

### Break 4 — Daily cron proposals silently die in 15 minutes 🔴

**Evidence:**
- [daily_cron.py](apps/agents/scripts/daily_cron.py) calls `run_council` directly and then ghost-eval. It never calls the notification service and never executes.
- Push fan-out (`schedule_proposal_pending_notification`) is wired **only** in the API route ([agent.py:99](apps/api/app/routers/agent.py)) — the path the cron does not use.
- Proposals carry `DEFAULT_APPROVAL_TTL = timedelta(minutes=15)` ([runtime.py:40](apps/agents/trading_agents/runtime.py)).

**Impact:** the one scheduled producer of trade ideas (13:15 UTC cron over a 10-symbol watchlist) creates proposals that expire by 13:30 unseen, unless the user coincidentally has the app open. In production this looks like "the agent never does anything." Ghost outcomes then dutifully record them all as `expired` — the regret tiles will mostly be measuring this plumbing gap, not user judgment.

**Fix:** (a) have the cron fan out the push after each approved proposal (import the notification service, or route the cron through the API), and (b) set a swing-trade-appropriate TTL — e.g., expire at market close rather than 15 minutes. 15 minutes is an intraday TTL on a product whose v1 scope is 1–10 day holds.

### Break 5 — The circuit breaker watches fake data, for one fixture user 🔴

**Evidence:** [main.py:101](apps/api/app/main.py) — `Reconciler(poller=MockBrokerPoller(), ..., user_id=_DEFAULT_USER_ID)` with the comment "Phase 0/1 default; Phase 2 swaps to AlpacaBrokerPoller". No `AlpacaBrokerPoller` exists yet in [engine/reconciler/](packages/engine/engine/reconciler/).

**Impact:** the drawdown halt — the system's only deterministic kill-switch, and the thing DESIGN.md gives a persistent acknowledgement-required banner — is currently evaluating synthetic equity. A real account could draw down 10% and the breaker would never know. It also only runs for the fixture user, not per connected user.

**Fix:** implement `AlpacaBrokerPoller` against the existing `BrokerInterface` (equity, positions, day-trade count are already on the protocol), and run one reconciler loop per user with an active broker connection. Combined with Break 1's fix, the breaker becomes real end-to-end: reconciler trips it from real data → executor refuses orders because it loads real halt state.

---

## 4. Determinism audit

Direct answer to "is everything deterministic?": **the disposal side is; the proposal side isn't and never will be — but today its non-determinism is unbounded and occasionally leaks into decisions in unintended ways.**

### Tier 1 — Deterministic and verified ✅

| Component | Why it's deterministic |
|---|---|
| Risk engine (all 14 rules) | Pure functions of `(proposal, context, caps)`; no randomness; `mis_square_off` takes injectable `now_utc` |
| Position sizing | Pure formula; rounding fixed (2dp notional, 4dp prices) |
| Backtester | Same inputs → same fills/vetoes/equity curve; sim broker fills market orders only (loud `NotImplementedError` otherwise) |
| Ghost evaluator | Same decision + same price source + same day → identical `ghost_pnl` |
| Synthetic providers | Hash-seeded per (symbol, day); fully reproducible |
| Mock LLM | Keyed on prompt role line; canned JSON |
| Graph routing | Conditional edges read state dict keys only |
| Cost ledger math | Pure pricing table |

### Tier 2 — Acceptable non-determinism (LLM proposals), but currently unbounded 🟡

The architecture *intends* LLM variance to exist only in proposal content. Fine. But nothing bounds it:

- **No `temperature`, no `top_p`, no seed** on real calls — [llm.py:93-98](apps/agents/trading_agents/llm.py) passes only model/max_tokens/system/messages, so generation runs at the API default (~1.0). The same symbol + identical features can produce a different regime, different analyst scores, and a different strategy on consecutive runs. *Fix: set `temperature=0` (or ≤0.2) explicitly; document the choice.*
- **No timeout** on `client.messages.create()` — a hung API call hangs the council. *Fix: construct `AsyncAnthropic(timeout=...)` or pass per-call timeout.*
- **No structured-output enforcement** — prompts say "Return strict JSON ONLY", parsing is a lenient fence-strip + `json.loads` ([llm.py:114-120](apps/agents/trading_agents/llm.py)). *Fix: tool-use forced schema (or Pydantic validation + re-ask), so malformed output is retried instead of absorbed.*

### Tier 3 — Non-determinism leaking into decision paths (needs correcting) 🔴

1. **Silent neutral fallbacks change decisions.** On any parse failure: Router falls back to `analyst_subset=["technical"]` ([router.py:32](apps/agents/trading_agents/nodes/router.py)), analysts return score 50 / confidence 0.2, Selector/Drafter fall back to HOLD. No retry, no flag on the decision row. A transient formatting hiccup silently produces a different (and unexplained) decision. *Fix: retry once; if it fails again, mark the run `degraded=true` on `agent_decisions` so downstream calibration can exclude it.*
2. **The two risk gates use different definitions of the same trade.** Council gate: real proposal confidence + real last price. Execution gate ([executor.py:357-376](apps/api/app/services/executor.py)): `confidence = conviction_level / 5.0` and `last_price = estimated_notional / qty`. Identical world state can pass one gate and fail the other (e.g., council confidence 0.55 passes `min_council_confidence=0.50`, conviction 2 → 0.40 fails it at execution). *Fix: carry the original `RiskProposal` fields through the DTO so both gates evaluate the same object.*
3. **`wash_sale.py` reads the wall clock internally** (`datetime.now(timezone.utc)` to build the 30-day boundary) instead of taking `now` from context like `mis_square_off` does. Minor today (rule is informational and silent on the Postgres path anyway), but it's the one rule whose output isn't a pure function of its inputs. *Fix: inject `now` via `RiskContext`.*
4. **Silent mock flip in production.** No `ANTHROPIC_API_KEY` (or a blanked one) → mock LLM with only a log warning ([llm.py:61-62](apps/agents/trading_agents/llm.py)). A misconfigured prod cron would happily emit canned MOCK theses into real users' approval inboxes. *Fix: an explicit `AGENTS_REQUIRE_REAL_LLM=1` guard that hard-fails the cron in mock mode.*
5. **Calendar-day, not market-day.** Cron idempotency keys on UTC calendar date; PDT/wash-sale lookbacks use calendar days; the GitHub Actions schedule fires on market holidays. Documented Phase 1.5 deferral, but it belongs on the fix list. *Fix: `pandas_market_calendars` gate at the top of the cron + business-day lookbacks.*

Float-for-money is used throughout the engine (DB columns are exact `Numeric`). Comparisons are broad thresholds with no accumulation, so this is acceptable for now — worth a documented note, not a rewrite.

---

## 5. Data provenance — where every data point actually comes from

Direct answer to "where do our data points come from?": **today, almost everywhere that matters, they come from a hash function.**

| Data point | Source today | Source needed (v1) | Consumer |
|---|---|---|---|
| Technical features (price, ATR, RSI, DMA, volume) | `synthetic_features()` — deterministic hash seed per symbol ([features/synthetic.py](apps/agents/trading_agents/features/synthetic.py)); **the only provider wired, including in the daily cron** | Alpaca IEX daily bars → computed indicators | Analysts, Drafter, **sizing (qty + stops!)** |
| Fundamental features (quality, earnings power) | Synthetic | FMP or similar (PLAN.md §8) — or remove the node's inputs until sourced | Fundamental analyst |
| Macro features (VIX, 10y, DXY, sector RS) | Synthetic | FRED (free) | Macro analyst |
| Ghost-outcome marks | `AlpacaPriceProvider` (real IEX closes) if `ALPACA_API_KEY` set, else synthetic walk ([prices/select.py](packages/engine/engine/prices/select.py)) | Same (already real-capable) | Ghost evaluator, regret tiles |
| Account equity / positions (reconciler) | **`MockBrokerPoller` — fake** ([main.py:101](apps/api/app/main.py)) | `AlpacaBrokerPoller` per user | Circuit breaker, snapshots |
| Account equity / positions (executor) | Real broker call, but positions discarded (Break 1) | Full mapping + DB halt/PDT state | Execution risk gate |
| Paper fill prices | The proposal's own `estimated_notional / qty` — **the agent grades its own homework** | Real last quote ± slippage model | Paper P&L, Phase 4 validation |
| LLM responses | Anthropic SDK direct (or mock) — **not the LiteLLM proxy the stack table specifies** | Decide: either wire LiteLLM proxy or update CLAUDE.md | Council nodes, cost ledger |
| News / sentiment | Nothing | Out of v1 unless prioritized | — |
| Bar storage / TimescaleDB hypertables | Nothing stored | Needed once real bars flow (backtests, features) | Backtester, feature pipeline |

Two compounding consequences worth stating plainly:

1. **Position sizing is currently fiction.** Qty and stop-loss derive from synthetic `last_price`/`atr_14`. The first real-money order would be sized off numbers that have nothing to do with the actual market.
2. **Phase 4 "paper validation" as currently wired would validate nothing.** Synthetic features → (likely mock) LLM → paper fills at assumed prices, on an in-memory book that resets on restart. The decision data accumulating in `agent_decisions`/`ghost_outcomes` is structurally great and substantively meaningless until real features + real marks flow.

---

## 6. Where workflows fit

Direct answer to "where can workflows be used?": **the daily trading pipeline is the workflow.** It currently exists as scattered fragments — a GitHub Actions cron, a FastAPI lifespan thread, a manual mobile step, and a CLI nobody schedules. It should be one explicit, resumable, observable state machine:

```
market-calendar gate → account sync (per user) → feature compute
  → council (per symbol; skip-if-decided) → push notify
  → approval wait │ auto-window execute → persist order + poll fills
  → reconcile → EOD: ghost eval → reflection → daily ops report
```

Concrete gaps this closes:

| Job | Today | Should be |
|---|---|---|
| Council run | GH Actions cron, runs on holidays, fixture user | Calendar-gated stage, per user |
| Proposal notification | Only via API route | Stage after every approved proposal |
| Execution | Manual mobile tap only | Auto-window stage (Break 3 fix) |
| Fill polling | Doesn't exist | Post-execution stage |
| Reconciler | Lifespan thread, mock data, single instance | Per-user stage / worker |
| Ghost eval | Tacked onto cron (✓ works) | EOD stage |
| **Reflection** | **CLI exists, never scheduled — priors frozen at 0.5 forever** | EOD stage after ghost eval |
| Proposal-expiry sweep | Implicit filter | Explicit stage that records `expired` + reasons |
| Ops alerting | Nothing (a failed cron is silent; mock-mode-in-prod is a log line) | Failure/degraded-mode alerts per run |

Recommendation: don't reach for Temporal yet. A single worker process owning all scheduled jobs (APScheduler or a simple asyncio loop driven by a `pipeline_runs` state table) gets you resumability and a per-stage audit row with the stack you already have. The LangGraph council is already the right shape for the *intra-decision* state machine — this is about the *inter-stage* orchestration around it.

(Dev-side, secondarily: this audit itself was a fan-out/verify multi-agent workflow; the same pattern works as a recurring CI review on the risk-engine and executor paths.)

---

## 7. Prioritized roadmap

### P0 — Close the deterministic execution chain (before any real-money order)

1. **Real `RiskContext` in the executor** — map broker positions to `PortfolioPosition`, load `circuit_breaker_state` + `pdt_ledger` (reuse the `PostgresRiskContextProvider` pattern), **fail closed** on context-fetch failure. *(Break 1)*
2. **Persist orders + fills** — write `orders` row linked to `agent_decision_id` at execution; add fill polling; populate `pdt_ledger` from same-day round trips. *(Break 2)*
3. **`AlpacaBrokerPoller` + per-user reconciler** — circuit breaker watches real equity for every connected user. *(Break 5)*
4. **Cron → push + sane TTL** — notify on every cron proposal; TTL = end of market day, not 15 minutes. *(Break 4)*
5. **Real technical features** — Alpaca IEX daily bars → ATR/RSI/DMA provider wired into `run_council` and the cron; sizing finally sees real prices. Add `AGENTS_REQUIRE_REAL_LLM` + a "features must be real" guard for production runs.

### P1 — Agent hardening (determinism + auditability)

6. `temperature=0`/explicit timeout on all LLM calls; one retry on parse failure; `degraded` flag on fallback decisions; structured outputs via forced tool-use schema.
7. Unify the two risk gates: carry the council's `RiskProposal` (confidence, last_price) through the DTO so execution re-checks the same object.
8. Inject `now` into `wash_sale`; implement its Postgres `recent_losing_closes` (TODO at [postgres_context.py:103](packages/engine/engine/risk/postgres_context.py)); market-calendar gating + business-day lookbacks.
9. **Schedule reflection** (EOD, after ghost eval) — it's built and tested; it just never runs.
10. Conversation logging (prompts/responses → S3 or DB, per PLAN.md §8) + prompt content-hash recorded on each `agent_decisions` row — without this there's no eval dataset and no way to attribute behavior changes to prompt changes.

### P2 — Productize auto-trade + operations

11. **`approval_mode='auto'` + auto-window server-side executor worker** with per-trade/per-day notional caps and post-trade push — this is the actual product promise. *(Break 3)*
12. Paper realism: fill at real last quote ± slippage model; Postgres-backed paper book (survives restarts) so Phase 4 numbers mean something.
13. Wire Sentry (dependency already declared), structured logs, cron-failure + mock-mode-in-prod alerting; basic API rate limiting.
14. Truth-up docs vs code: CLAUDE.md/PLAN.md say Zerodha is out of v1 and LLM calls go through LiteLLM — both false in the codebase. Either change the code or change the docs. Delete dead legacy dirs (`backend/`, `frontend/`, root `mobile/` — verified unreferenced). Minor: `_already_decided_today` scans all decisions (O(n) forever-growing) — add a date-indexed query.

---

## 8. Open questions (yours to decide, not mine)

1. **Zerodha in v1 — yes or no?** It's fully built (broker impl, OAuth routes, India risk rules) despite the docs excluding it. If yes: note that Zerodha has **no paper mode** — every Zerodha order is real money behind a single global `LIVE_TRADING_ENABLED` env var. That deserves a per-user, per-session consent step, not just an operator env flag. If no: quarantine it behind a feature flag so v1 surface area stays US-only.
2. **Auto-window semantics** — what does the user actually configure? (window hours, max notional per trade/day, symbol allow-list, halt-on-first-loss?) This shapes the P2 worker and the mobile settings screen.
3. **When to flip the cron to real LLM + real features** — both flips cost money (Anthropic + data) and both are currently silent-fallback. Recommend flipping them together with the P0 guards, so "running" always means "running real."
4. **Wash-sale**: keep informational-only, or promote to a blocking rule once the Postgres path is implemented?

---

*Audit fidelity note: §3 and §4 claims were verified line-by-line in source during this audit ([executor.py](apps/api/app/services/executor.py), [daily_cron.py](apps/agents/scripts/daily_cron.py), [llm.py](apps/agents/trading_agents/llm.py), [main.py](apps/api/app/main.py), [agent.py](apps/api/app/routers/agent.py), [approvals.py](apps/api/app/routers/approvals.py), [store.py](apps/api/app/services/store.py)). Inventory-style claims (rule list, schema, screens, endpoints) come from exhaustive exploration passes over `packages/engine`, `packages/broker`, `apps/api`, `apps/agents`, `apps/mobile`, and `infra/migrations`.*

---

## Technical debt & follow-ups (as of the 2026-08-25 session)

Everything below was found and *deliberately not fixed* during today's Railway/
bug-fix/cleanup session (full narrative in the Entries below) — flagged rather
than done, either because it's out of this session's scope or because the
investigation that found it came back lower-confidence-of-a-clean-fix. Listed
here once, in one place, instead of only as inline asides inside each entry.

1. ~~**`eslint` and `jest` are declared but non-functional, repo-wide.**~~
   **Resolved 2026-08-25 (`938821c2`).** Root `eslint.config.mjs` (flat
   config) + `jest-expo`/`ts-jest` per package now actually run; see the
   build-log entry below for exact lint/test counts left open by design.
2. **3 mypy nits in `apps/api/app/services/auth/postgres_auth_store.py`**
   (lines ~129, 181, 237) — a `User | None` assigned into a
   narrower-inferred `User` slot across two branches, and `.rowcount` read
   off a `Result[Any]`. Runtime-safe (guarded by an `assert`/the calling
   code's own handling), not bugs — just newly *visible* after this
   session added the missing `py.typed` marker to `engine`/`broker`/
   `trading_agents`, which had been silently hiding them.
3. ~~**Store-selector duplication not collapsed.**~~ **Resolved
   2026-08-25 (`9d938eef`).** Six modules under `apps/api/app/services/*/`
   (`auth_store`, `broker_store`, `notification_store`, `review_store`,
   `store`, `watchlist_store`) each hand-rolled the identical
   in-memory-vs-Postgres singleton-selector pattern. Collapsed into
   `app/core/singleton.py::LazyEnvSingleton`. `broker_store.py`'s second
   singleton (`PendingOAuthCache`) turned out exactly as anticipated here
   — it doesn't fit the helper's shape (no Postgres/Mock split), so it
   kept its own small hand-rolled wrapper, reset alongside the
   shared-helper-based store rather than forced into the abstraction. See
   the build-log entry below for the full shape.
4. **`executor.py` and `order_store.py` still mix concerns internally.**
   Moving them into `services/orders/` (this session) didn't touch their
   insides. `executor.py` has five separable jobs in one file (live-trading
   gate, risk re-evaluation, broker placement, a second parallel
   paper-mode execution path, response-DTO assembly). `order_store.py` has
   four (generic utils, a risk-input read path that's arguably
   risk-domain not persistence, a compare-and-swap concurrency primitive,
   and the order-row CRUD the filename actually promises). Splitting
   either is a deeper behavior-preserving refactor than a file move —
   real, but higher risk, left for a dedicated pass.
5. ~~**`watchlist_store.py`'s new home (`services/council/`) is a
   judgment call, not a clean fit**~~ **Resolved 2026-08-25
   (`9d938eef`).** It had no real coupling to anything else in `council/`
   or any other existing bucket, so it moved to a new `services/watchlist/`
   bucket of its own — the better home this note invited revisiting for.
6. **Product-level open questions are unchanged** — see §8 above
   (Zerodha in/out, auto-window semantics, when to flip cron to
   real-LLM/real-data, wash-sale promotion). Still the user's calls, not
   touched this session.
7. **`docs/architecture/`, `docs/reference/`, `docs/runbooks/` are still
   empty** (`.gitkeep` only) — harmless scaffolding, not a problem, just
   noting they exist unused.
8. **Process note, not a code issue:** this session's 10 commits carry
   `Co-Authored-By: Claude Fable 5` — the wrong model name (the assistant
   is Sonnet 5). Caught by the user mid-session; left uncorrected in
   already-pushed history per their choice (fixing forward, not rewriting
   `main`). Future commits in this repo should say `Claude Sonnet 5`
   unless whichever model is running at the time is actually different.

---

# Build log

### 2026-12-25 — fix(desk): stop buying strong moves of the day
- The owner asked why eight of ten trades were the same bet. Three causes: in a choppy market this was nearly the only setup found, it fires on any stock up 2.5% while SPY is up, and the model is asked as each one appears, so it said yes eight times. No rule limits trades of one kind.
- Its evidence was 60 stocks in one year, t 1.0. `lab/day_run.py` replays the live trigger on ten years: 33,992 trades, 0.15% behind SPY each, t -4.1, behind in both halves. A second method gave -0.17%. `offered=False`, like bounces. Open trades keep their stop, time limit and hourly review.
- Tried and not added: a daily limit on the remaining setups. 1 to unlimited made no consistent difference.
- Consequence: fewer trades in choppy markets, and more of the money in SPY.
- VERIFIED: all Python groups. New tests cover the lab, the setup not being offered, and an open one still being sold on a bad close.

### 2026-12-25 — fix(desk): size and stop come from the price now, not yesterday's close
- First session of the trial: ten AI trades, all filled, all with a stop. Checking them showed every broker stop was measured from the day before's close. `last_price` in the features is the last finished daily bar, and `day_run` buys stocks already up 2.5 to 3%, so stops sat about 18.6% under the fill instead of 16%.
- The desk now passes its live quote as `last_price`. Size, stop, risk checks and an option's spot use it. It also corrects `_moved_away`, which compared a waiting pick with yesterday's close and would have refused a stock for the very rise it was picked for.
- The close-based stop was never affected: it uses the broker's average price.
- The ten stops already at the broker were left as they are.
- VERIFIED: all Python groups except the replay evals. The new test fails when the quote is not passed on. Not yet seen on a live order: the market is closed until 2026-12-28.

### 2026-12-24 — f08d16230 feat(desk): leave out what cannot be shorted, and start the six-month record
- The first unattended picks on the flat account were two shorts. XLB filled. IYT was refused by `shortable_check` after the model had spent a choice on it. The desk now asks the broker first and leaves such funds out (`cannotShort`). A lookup that fails changes nothing: the risk check still decides.
- `DESK_RECORD_START=2026-12-24` on Railway: the owner's six-month paper trial starts that day. Earlier setups and trades are kept but not scored.
- Desk calls were logged with the role "unknown". They now say "desk".
- Decided, no code: options keep the same order as shares, model first and then the order. The owner suggested buying first and reviewing after. One call covers every new idea and costs about a cent, while a reversed option pays its spread twice, and calls only broke even in tests. Open trades are already reviewed at most hourly.
- VERIFIED: all Python groups except the replay evals, 238 app tests. Both new rules were broken once and their tests failed.

### 2026-12-24 — feat(desk): idle money goes to cash in a falling market
- The owner's decision. `cash_fund.rebalance(falling=...)` sells all SPY when the desk's market state is "falling" (SPY closed over 2% under its 200-day average) and buys it back when it is not. Trades are left alone, and a drawdown halt does not stop the sale.
- It costs return: 8.0% a year against 9.7% since 1994, with a worst fall of 23% against 51%. Table in `docs/STRATEGY_RESULTS.md`.
- VERIFIED: all Python groups pass, and the desk test fails when the market state is not passed on.

### 2026-12-24 — fix(desk): the record was checked against outside sources, and eight faults fixed
- **Checked and right.** All 87 filled orders match Alpaca in quantity and price, and every profit since 2026-12-15 recomputes from fills. A separate implementation on Yahoo prices found the same setups 59 times in 60 over 7,480 stock-days. All nine scorecard rows match a hand calculation. Strong moves on IEX prices matched the full tape 33 times, with 5 missed and none invented.
- **Found by the check.** "The money in SPY" used whole-day moves: IEF, sold two minutes after the open, credited SPY with $32. It now uses SPY at the minutes each trade opened and closed. Shorts were offered with no room under the 10% limit. The app did not say whether a pick was placed.
- **Found by a blind review** (another Opus agent, given a description and no code): a held stock that left the list lost its exit rule; 24 calls could run out before the close; a waiting pick was bought at any price; same-day setups counted as independent; the verdict mixed kinds of setup. Fixed.
- **Raised and already handled:** stops are GTC and rest overnight, half days, duplicate orders, option expiry, Flatten all, the two SPY loops.
- VERIFIED: all Python groups and 238 app tests. Each new rule was broken once and a test failed.
- OPEN, owner's choice: idle cash stays in SPY in a falling market, and SPY's own fall counts toward the 3% halt. Late exits judge 3:30 prices as the close, so a few will differ from the scorecard.

### 2026-12-24 — test(india): the desk's setups do not beat NIFTY
- `lab/fetch_nse.py` (4,434 sessions, keyless) and `lab/nse_highs.py`. Rules and mark fixed first. New highs: +0.16% a trade, t -0.2. Gaps: -0.51%, t -0.7. **No Indian automatic trading was added.**
- After the first run I found that one split correction also erased two real one-day crashes (Infibeam 2018, 63 Moons 2013). I narrowed it and ran again. New highs did not change; gaps went from +0.90% to -0.51%. Both runs failed.
- VERIFIED: prices agree with Yahoo within 5 points on all but 139 of 773,000 stock-days. 5 tests cover entry, exit, circuit days, splits and crashes.

### 2026-12-24 — feat(india): a paper account that needs no broker; fix false alarms on the status screen
- **Audit.** The status screen read other accounts: it showed the old operator account's -3.01% halt and its last run a week ago, and "never used", which nothing has ever recorded. All three now read the signed-in user. Yesterday's "limit used up" no longer shows today.
- A refused order now keeps the broker's reason. 17 rejected rows had none, including six exits on 2026-12-21 whose cause cannot be recovered.
- "ADOPTED orphaned fill" was logged as a warning for every normal entry. It is a warning only when a fill stayed unrecorded for five minutes.
- **India.** Paper mode was on, but it needed a connected broker with a token renewed daily, and none was connected. `nse_paper` needs none. See `docs/INDIA_BROKERS.md`.
- VERIFIED: all Python groups and 237 app tests pass. On real NSE prices at 13:15 IST, in a throwaway database: connected, analysed 12 stocks, approved TCS, filled 17 at 2,472.94, equity 999,947.70 after charges.
- OPEN: `positions_snapshot` is 647 MB (a row every 30 seconds, never removed). Removing old rows needs the owner's yes. Autonomous Indian trading needs a backtest on NSE data first; NSE's daily archive is readable back to 2017.

### 2026-12-24 — test(desk): trading after earnings surprises does not pass
- Owner asked for the backtest. Rules and mark were written into `lab/earnings_surprise.py` before any return was seen. Result in `docs/STRATEGY_RESULTS.md`: long t 1.6, short t 0.3 on 2022-26, mark 2.9. **Nothing added to the desk.**
- `lab/fetch_results.py` reads SEC release times and profits, keyless, including companies that have gone. This replaces the 50-stock test of 2026-12-15, which had 35 trades.
- One bug was fixed after the rules were locked and before any return was seen: large profits overflowed when squared (Apple showed a surprise of 22; it was 1). A test covers it.
- VERIFIED: shares move 4.7% on results days against 1.4% nearby, so the calendar is right. 8 tests cover the calendar, fourth quarter, entry, stop and SPY comparison.
- OPEN: analyst-forecast surprises are untested (paid data).

### 2026-12-24 — fix(desk): only the desk's picks trade by themselves, with no count limit
- **What happened on 2026-12-23.** Flatten all switched auto off at 11:36 UTC, so the older scan served the account and queued about 40 proposals. The owner switched auto on at 16:58. The sweeper then traded five of those (PLUG, WULF, BA, PG, LQD) and used up the day's five, so the desk's own pick, XLU, never went in.
- While the desk runs, only `desk_*` decisions are approved automatically. Others wait for a tap.
- The owner asked for no limit on the number of trades. `AUTO_APPROVE_MAX_PER_DAY` unset now means no count limit while the desk runs (5 otherwise). The four-picks-per-look limit is gone too, and the prompt says no number is a target. Position size, 15 positions, correlation, sector, stops and the 3% halt are unchanged.
- **Found by the new test:** a pick refused by a risk rule stayed first in line and blocked every later pick for up to an hour. The least-tried now goes first, still one attempt per tick.
- VERIFIED: every Python group passes (agents 1416, api 755, e2e 176, eval 121), app 236, types and lint clean. Each new rule was broken once and a test failed.
- OPEN: not yet seen in a live session. The prompt changed, so earlier replays describe the old one. The five older-scan trades are still open with their own stops and targets.

### 2026-12-23 — docs(desk): the AI's choosing did not repeat, so nothing live changes

- Repeat on 392 other stocks: -1.17 points, random did as well 91%. Both runs pooled +0.72, range -0.8 to +2.2.
  The live prompt is unchanged. Scores and outcomes are in tests/eval/fixtures/ai_rating_2026-12-23.jsonl.
- Free by-product: a wider list of new highs averages nothing over SPY, so the 1,000-stock scan is off the list.
- All three runs cost $2.10. MAX_DAILY_LLM_SPEND_USD is still 5 on Railway and must go back to 1 after
  00:00 UTC on 2026-12-24 (a one-shot reminder is set in the session, which dies with it).
- VERIFIED: 121 eval tests pass. NOT covered: the model's exits, forms and holds, and a repeat on one-year highs.

### 2026-12-23 — test(desk): the scoring run passed; repeat it on other stocks

- First run, 128 mornings, 612 stocks, $0.89: higher half less lower half +1.92 points the same morning (95% range
  -0.2 to +4.1), random did as well 2.5%, volume order +0.14. It passes the mark.
- DOUBT: sorting by one-month gain gave +2.42 on the same mornings. That sort gives +0.14 over 1,211 mornings of
  2017-25, so it was luck in 2026, and the model leans partly the same way. With momentum and volatility taken
  out the model keeps +1.2 (standard error 1.6), which alone proves nothing.
- So a second run, fixed before any answer: same instructions and mark, 392 other stocks on 99 mornings.
- VERIFIED: the first run's questions rebuild byte for byte; 12 rules broken one at a time were each caught.

### 2026-12-23 — test(desk): ask the model to score every new high, mark fixed first

- `tests/eval/ai_rating.py`: 128 mornings and 612 stocks from February to November 2026, a wider list than
  the live desk's, each stock once. The model scores all of them. Pass: its higher half beats its lower half on
  the same morning past 95% of random splits, and by more than volume order does. Committed before any answer.
- The owner approved MAX_DAILY_LLM_SPEND_USD=5 on Railway for two days. It goes back to 1 AFTER a UTC
  midnight: lowering it on a day that already spent more would block the desk's model.
- VERIFIED: 13 tests; a random scorer lands within 1.9 points, so an edge under that will not show.

### 2026-12-23 — docs(desk): the replay says the AI mostly follows the list

- 46 real-name mornings, $0.63 of model calls through the normal ledger, stopped by its own limit. The AI's
  choice equals "first four on the list" on 36 of them. It fails the mark; 14 mornings with both a pick and
  a refusal are too few to rule skill in or out. docs/STRATEGY_RESULTS.md has the table.
- Not run: 62 mornings with one setup, and the hidden-name part. Neither is worth paying for until the
  instructions ask for a judgement. A replay call costs 1.4 cents, more than a live one.
- TIME LIMIT: Sonnet 4.6 retires no sooner than 2027-02-17 and newer Sonnet and Opus models know 2026, so
  the real-name test only works on the current model.
- VERIFIED: seven rules of the replay broken one at a time were each caught, control passed.

### 2026-12-23 — test(desk): replay past mornings to the model, rules fixed first

- `tests/eval/ai_replay.py` shows the desk's model past mornings through the live scanner, prompt and
  headlines, and scores its picks with the live scorecard. 108 mornings from February 2026 with real names
  (its training data ends in January 2026) and 1,330 from 2017 to 2025 with names hidden.
- The mark is in the file's docstring and was committed before any answer was seen.
- VERIFIED: 4,074 of 4,077 stock setups match the earlier backtest, 3 are extra, none missing. 82 sampled
  headlines all predate their morning. Seven tests cover look-ahead, hidden names, repeats and the statistics.

### 2026-12-23 — fix(desk): the dry run crashed on a removed name

- `python -m trading_agents.desk.dry_run` raised AttributeError on `opp.INDEX_ETFS`, removed on 2026-12-22.
  Nothing tested it. It now uses `opp.FUNDS`, as the live desk does. The live desk was never affected.
- Measured with the live scanner, 22 sessions from 2026-11-20: 18 stock setups on 6 days, none on the
  other 16. SPY was more than 2% under its 200-day average on 6 of them, when no stock is offered.
  Earlier sessions have too little history loaded to count.
- VERIFIED: the new test fails without the fix; 862 agent tests pass. Broker, saved orders and breaker
  read back in production and agree. NOT done: flatten-all, which is the owner's tap.

### 2026-12-23 — test(desk): rehearse flatten-all on the owner's book

- The owner plans to flatten and start clean. New scenario: a desk short, a desk long, SPY held as cash and
  unowned GILD shares all close, no order is left resting, automatic trades go off, and the desk trades
  again once they are allowed. No product code changed.
- VERIFIED: it fails when consent is kept. It does NOT catch the short-cover veto of 2026-12-22, which
  `test_a_short_can_be_closed_while_idle_cash_sits_in_spy` covers. NOT verified: the real button on Alpaca.

### 2026-12-23 — feat(desk): score the AI against simple choices, end a halt at the next session

- Owner asked for both. `desk_setups` (migration 0028) keeps every setup the model answered on, with its
  price. `desk/scorecard.py` follows taken and refused setups by the same rules. `desk_score.py` saves the
  result twice a session, `GET /agent/desk` returns it as `score`, and the Agents tab shows it.
- `reconciler.breaker.start_session` ends a halt at the first session on a later New York day, only on a
  paper account that lets the desk trade. A day already down 3% at that point halts again.
- BUG found on the way: an acknowledged halt stayed `manual_override` for good and `evaluate_breaker` skips
  every status but `normal`, so the owner's breaker could not latch since 2026-12-14. New trades were
  still refused on a day down 3%. It is now armed again at the next session, for every account.
- VERIFIED: 2,434 Python and 236 app tests pass; 22 rules broken one at a time were each caught; both screens
  checked in a browser at phone size with sample data.
  NOT verified: a real halt and restart, and a score made from a live session.

### 2026-12-23 — fix(risk): let a short be bought back, and show the desk its own plans

- At 20:33 UTC on 2026-12-22 the desk tried to close its 2-share QQQ short and `sector_concentration`
  refused: the BUY counted as adding to `etf_broad`, already 36% because idle cash sits in SPY.
  Only `drawdown_halt` exempted covers. `position_size_cap` could also have trimmed one. A BUY that only
  reduces a short now skips every entry limit; `pdt_block` still applies.
- The desk logged "closing QQQ" although it was refused, then would not have asked again for an hour. A
  refused exit is now logged as NOT closed, shown in the app and retried on the next look.
- The model ended that four-session trade after five hours because the prompt never showed the planned
  hold and "trades closed the same day lost" read as "exit now". It also took QQQ an hour after turning
  it down as too similar to XLK. It now sees `planned_hold` and `passed_earlier`.
- Log noise: a disconnected account is reported once, not as a traceback every five minutes;
  split-adjusted option symbols are skipped quietly; a quiet look logs one line.
- Day result: equity $92,493 to $93,098 (+$605). GILD +$1,216, SPY +$71, the model's trades -$5.
- VERIFIED: 2,400 tests pass; ten fixes broken one at a time were each caught.
  NOT verified: a live buy-back of a short past the old limit (market closed).

### 2026-12-22 — fix(exits): watch a trade whose broker stop was cancelled, keep keys out of logs

- `_close_position` cancels every resting order on a symbol. Closing one lot of AVGO and DRAM at 14:31
  UTC therefore cancelled the stop and target of the other lot (10 and 65 shares), and the software stop
  ran for Indian stocks only. It now runs for US shares too, but only when every leg of the entry's
  bracket was cancelled or expired unfilled. Anything unclear holds.
- httpx logged full request URLs, and FRED takes its key in the URL. httpx now logs warnings only.
  The FRED key is in older Railway logs, so the owner should replace it.
- First working desk run, 14:44 UTC: 340 scanned, 4 offered, model bought IEF and shorted XLK, passed on
  QQQ and VNQ. Cash fund bought 46 SPY. All filled, with stops resting at the broker.
- VERIFIED: 2,386 tests pass; three rules broken one at a time were caught. Real brackets read back as
  cancelled for AVGO and DRAM only. NOT verified: a live software-stop sale.

### 2026-12-22 — fix(desk): the first live run crashed before asking the model

- At 14:40 UTC the first real desk run raised `TypeError: SweepTally.__init__() missing
  'capped_breakdown'`. Only the scheduler passes `on_tally`, and every test called `run_desk`
  without it, so 35 green tests never built that object. No pick or SPY order was made.
- Added a scenario that runs `CouncilScheduler._run_desk_accounts`. VERIFIED it fails without the fix.
- The eight closes at 14:31 to 14:36 UTC were the older position manager's time stops, not the model.

### 2026-12-22 — feat(desk): drop bounces, stop pausing shares, judge stops at the close

- Owner approved the three fixes from the whole-desk backtest. Median a year goes from +13.4% to
  +15.4% (2017-21, SPY +18.2%) and +9.2% to +13.1% (2022-26, SPY +10.5%). Chosen in-sample.
- `Kind.offered=False` stops new bounces; open ones still leave on their rule. `record.resting` skips
  shares. `opp.closed_past_stop` runs in the last half hour, and on the next look if that was missed;
  the broker holds a stop `EMERGENCY_STOP` (2x) as far away. Same-day trades keep the near stop there.
- The entry price comes from the broker's average, because history is split-adjusted and fills are not.
- The model's instructions no longer favour bounces or tell it to avoid recent losers.
- VERIFIED: 2,380 tests pass. Nine rules broken one at a time, all caught, control passed. NOT
  verified: a real close-of-day stop sale.

### 2026-12-22 — test(desk): backtest the whole desk as one account

- Owner asked for the combined backtest. `tests/eval/lab/whole_desk.py` uses the live scanner, sizing,
  caps, pause and SPY order rule. **The desk as built trails SPY**: median +13.4% a year against
  +18.2% (2017-21) and +9.2% against +10.5% (2022-26), over 40 orders of taking the same setups.
- CORRECTION: the +22.5% / +15.9% reported earlier for new highs plus idle SPY used simpler rules and
  a lucky pick order. The same rules give a median of +17.4% / +14.3% here.
- Bounces, the losing-run pause (`desk/record.py`) and the intraday stop are what cost it. No live
  rule was changed: that is the owner's call.
- VERIFIED: 3,355 of 3,355 sampled stock signals match the live scanner; SPY-only run matches plain
  arithmetic (12.90% against 12.86% a year); same rules in the old engine give +14.5% against +14.3%
  for 2022-26, +19.0% against +17.4% for 2017-21. NOT covered: options, day_run, the model's judgement.

### 2026-12-22 — feat(desk): five-minute scans, fund bounces, a short, and idle cash in SPY

- Owner asked for idle cash in SPY with 10% always in cash. `services/orders/cash_fund.py` does it
  through the risk engine. SPY alone may pass the per-position cap, only there.
- Code scans every 5 minutes; the model is called only for something new, or hourly for open
  trades, at most 24 times a day. Same budget caps as before.
- Added fund bounce (4,237 past trades, 67% won) and fund fade (a weak short). 168 versions of 1 to 5
  day single-stock trades and Gatev pairs were tested and not used. docs/STRATEGY_RESULTS.md.
- Production: DESK_INTERVAL_MINUTES=5, DESK_CASH_FUND=SPY, ALLOW_SHORTS=1.
- VERIFIED on Postgres and SimBroker, and 14 rules broken one at a time: 12 caught, one has a second
  guard, one was dead code and removed. NOT verified: a live SPY order.

### 2026-12-22 — feat(desk): setups chosen by test, automatic trade grades, Home Screen bar

- Ran every desk setup through ten years (docs/STRATEGY_RESULTS.md "The desk's setups"). Dropped dips,
  breakdown puts, leaders and steady risers. New one-year highs on heavy volume is now the core.
- Calls: 35 to 60 days out, at or in the money, held at most 20 sessions. No puts.
- Every closed trade gets an automatic A to F with a reason (`/review/report`, Review tab).
- Five options that expired worthless ($5,103) had no result recorded, so learning never saw them.
  `_settle_unexplained_options` corrects them from the broker's activities.
- GILD: the app's own two September calls, never sold because closes were stuck, were exercised into 200 shares.
- Home Screen app: the tab bar was cut in half because index.html forced a height taller than the
  area iOS draws. Reproduced and fixed on an iPhone 17 Pro simulator, iOS 26.3. Inputs are now 16px on
  touch screens, which stops iOS zooming in and staying there.
- VERIFIED: live scanner equals the lab on 2,943 of 2,943 stock-days; grader run on the real account.
- NOT verified: a live desk fill.

### 2026-12-22 — feat(app): show the desk's choices and fix what the iPhone run found

- Agents tab opens with "The desk": next look, market view, picks with form, hold and
  reason, trades being closed, and what it passed on. `GET /agent/desk` returns the state too,
  and the autonomy card's next run follows the desk.
- The desk runs only for accounts that allowed automatic trades. Production has a second
  paper account without that; it keeps the watchlist sweep.
- Fixed: Journal sky cut off mid-card on iOS (an Svg keeps its first size), a blocked state
  drawn in green, uneven margins on Trade review.
- VERIFIED on an iPhone 17 Pro simulator with Expo Go 58.0.9, light and dark. SDK 58 does not
  compile on Xcode 26.3, but Expo Go is prebuilt, so no downgrade is needed. Simulator has
  no Face ID, so approving a trade there is not tested.

### 2026-12-22 — feat(agents): autonomous desk that picks the trade, its form and its hold

- New `trading_agents/desk/` (scanner, data, one-call agent, trade memory) and
  `services/council/desk.py`, on with `MORROW_DESK=agent`. See docs/MORROW.md "Desk agent".
- Fixed on the way: an approved option trade from the deterministic path could never be
  saved (`expiry_date` was a `date`, not JSON), so it vanished with only a log line.
- Market state has a 2% band. The first dry-run called SPY "falling" at 0.1% under its
  200-day average and hid every long stock.
- VERIFIED: scan, agent, buy, exit end to end on Postgres and SimBroker for shares, a call
  and a put; 14 rules broken one at a time, all caught against a passing control; dry-run in the
  production container on real data (300 stocks, 38 setups, 1 paid call, nothing placed).
- NOT verified: a live fill from the desk, today's-move setups on live quotes (market
  closed), and any edge. No setup passed the backtest bar. Indian brokers are not on the desk yet.

### 2026-12-22 — feat(app): motion pass and Groww/INDmoney connect screens

- Rolling figures, finger-tracked deck and sheets, chart scrubbing, a sun that
  follows the US session, an agent pipeline with real counts, and order buttons
  that show only what the server said. Rebuilt in Reanimated so iPhone and web
  match; the linked libraries are web only, and motion.dev FX is paid.
- Event veto and submitted counts now come from the API.
- Credentials for Groww and INDmoney are sent once and cleared.
- **Verified:** tsc, lint, jest, web export, and the main screens in a browser at
  phone and desktop width. **Not verified:** gestures and haptics on a phone.
  `apps/mobile/ios` is still an SDK 54 project (ignored by git); the app is SDK 58.

### 2026-12-22 — feat(brokers): Groww and INDmoney beside Zerodha

- Cash equity adapters, connect flow, one India paper book priced from the
  connected broker, and that broker's own daily bars for analysis.
- Paper (`INDIA_PAPER=1`) refuses every real order request at one check. Live
  needs all three keys; Groww and INDmoney check them in the adapter too.
- Scheduled scans now accept NSE equities on a paper account only.
- **Verified:** connect, analyse, approve, paper fill and close for both brokers
  on mocked HTTP with documented payload shapes; no order endpoint called.
- **Not verified:** any real Groww, INDmoney or Kite response. Whether their
  candles are split-adjusted is not documented. See `docs/INDIA_BROKERS.md`.

### 2026-12-22 — trading path: why nothing traded, and what is now measured

- **2026-12-21 opened nothing:** 178 evaluations, 118 spent on options this mode
  cannot trade, 37 reached the new rule that all three analysts must approve,
  0 passed. The rule is removed. Risk runs first, then one event veto.
- **Four positions could not exit from 2026-09-08.** Their close orders never
  reached Alpaca, but the rows stayed `pending` and read as "a close is in
  flight". Order sync now asks the broker by client id and settles them. The
  same fault left a GILD call unsold; it was exercised into 200 shares (about a
  third of the account) that no decision owns. Only the owner can close those.
- **Holding period:** entries are held for the strategy's own window, not 5 days.
- **Strategy research:** 14 ideas on 10 years, none beats SPY. See
  `docs/STRATEGY_RESULTS.md`. The live signals have no edge at any hold length.
- **Web:** the content policy blocked the page's own inline script, so the saved
  theme and the installed-iPhone fit never ran in production. Allowed by hash.
- Includes the previous session's uncommitted shadow ranking (records only),
  analyst accountability and the Sonnet 5.6 fallback.
- **Verified:** agents, eval, API and e2e suites. The stuck exit was reproduced
  end to end before the fix. Not yet seen live.

### 2026-12-22 — fix(council): complete directional reviews and verify paper exits

- Scheduled equity reviews now exclude unsupported options before allocating
  trigger slots. The scanner still sees all underlyings. No option is converted
  into a share order.
- Hybrid reports use the shared specialist ceiling. Reject incomplete reports
  immediately since a retry could never authorize an entry. Label event costs
  and name missing reviewers. Score fundamentals for the proposed side.
- Recheck Alpaca paper quantities after canceling resting orders, before a
  managed exit. Verify reserved, partially released and reversed positions in tests.
- Agent, API, broker and simulated end-to-end suites passed. The five-session
  historical replay did not validate fit as a win probability. Keep the current
  thresholds and measure review completion and rejected exits next session.

### 2026-12-17 — Daybook follow-up

- Tested Journal, Ledger, Portfolio and Settings in Chrome with an isolated
  test account. Checked broker, risk and notification routes at 1350 and
  390 px. Fixed the desktop rail and removed the temporary HTTP release exception.
- Split Settings, added FlashList for position history and expo-image for
  bundled logos. Kept ledger pagination. Daybook uses two fonts and SVG
  gradients. See [motion and navigation](docs/daybook/README.md#navigation-and-feedback).
- The local browser used a mock store, so Postgres-only vetoes were unavailable.
  A phone viewport does not verify native iOS behavior. Native QA, populated
  list performance and existing mobile lint failures remain open.
- Offline strategy evaluations remain research only. No strategy was activated.

### 2026-12-15 — HANDOVER: stopped on a usage limit, audit partly done

- **Done:** 5c943a6e4 one Expo Router tree for web and iOS plus `/admin`
  (3f76d0831 backend); aa07acdea earnings drift; 70e65c74e risk before model;
  and, in this commit, the in-memory paper broker is deleted. With no
  connected account an approval is now refused and stays pending.
- **Verified:** 2043 Python tests (with `ANTHROPIC_API_KEY` unset), 198 jest,
  tsc clean, web and iOS exports build.
- **NOT verified:** nobody has looked at the merged UI in a browser or
  simulator. `apps/mobile/.env` points at the LIVE Railway API: override
  `EXPO_PUBLIC_API_URL` to localhost before clicking anything.
- **Left:** split `settings.tsx` into sub-screens; the five motion patterns;
  drop the Onest font; replace the jpg textures; FlashList and expo-image;
  archive superseded docs; fix references to `src/desktop` in CLAUDE.md,
  DESIGN.md and docs/daybook/README.md; README step 4 still describes the old
  hybrid review.
- **Kept on purpose:** `bars.json.gz` (the verdicts depend on it, and removing
  it does not shrink git history), `apps/mcp_server` (CLAUDE.md section 2).

### 2026-12-15 — feat(admin): five-panel operator console

- `GET /admin/operations` returns runtime, safety, paper, funnel and spend. A
  panel that cannot be read is null and named, never zero or healthy. Screen:
  `/admin`.
- Heartbeats persist in `platform_settings` (at most one write a minute).
- `POST /circuit-breaker/reset`: admin only, own breaker only, needs a
  10-character note, audit row in the same transaction.
- **Verified:** e2e on real Postgres, with deliberate breakages.
- **Open:** Redis is not used by the app; the check runs only if `REDIS_URL`
  is set and was not tried against a real server.

### 2026-12-15 — feat(eval): post-earnings drift, not shown

- `EarningsDrift` buys strong results gaps. Release times come from SEC 8-K
  item 2.02 filings (`fetch_earnings.py`, keyless).
- **Result: FAIL**, t=-0.39 against the basket, but only 35 trades. The size it
  could detect (about +4% a trade) was worked out before the run, so this is
  "not shown", not "disproved". It needs several hundred stocks, so Alpaca keys.
- The model veto on a release cannot be backtested here: the model was trained
  after these events.
- **Verified:** opening gaps average 4.1% on reaction days and 0.8% either side,
  so the calendar is aligned. 13 deliberate breakages each fail a test.

### 2026-12-15 — 70e65c74e feat(agents): risk before the model, and the model only vetoes

- Hybrid now drafts, risk-checks, then asks one event veto. A risk veto never
  reaches a model. The bull/bear review and its two indicator triggers are gone.
- The veto reads 48h headlines and earnings timing and answers APPROVE or VETO.
  It cannot change any proposal field. Anything malformed, a failed news fetch
  or an exhausted budget holds (`event_check_failed`).
- `MAX_DAILY_LLM_CALLS` (5 in hybrid) is enforced under the budget lock. The
  nightly reflection call counts against it too.
- Scheduled runs never use the research council. The image defaults
  `LIVE_TRADING_ENABLED`, `ALLOW_OPTIONS` and `ALLOW_SHORTS` to 0; a Railway
  variable still overrides them.
- **Verified:** nine racing callers get exactly five slots on real Postgres;
  each guarantee was broken on purpose and a test failed. No live model call.

### 2026-12-15 — 7acb13e23 Two equity sleeves, and a split bug in the backtest

- **Data bug.** `fixtures/bars.json.gz` was fetched without
  `adjustment=split`: 13 splits read as crashes (NVDA -90%, GE +704%). Live
  bars are split-adjusted, so the backtest judged different data from the one
  that trades. `_load` now restates them and `fetch_bars` asks for adjusted
  bars. Every recorded verdict was re-run: none flipped (shipped signal
  |z| <= 1.43 at all horizons).
- **Sleeves.** `strategies/equity_sleeves.py`: dual momentum and RSI(2)+IBS
  pullback as `AlphaModel`s, NOT registered in `_SCORERS`.
  `tests/eval/sleeve_backtest.py` trades them as a portfolio.
- **Result: both FAIL.** On absolute return both pass (t=+4.10, +2.78). Against
  the same basket at the same moments neither does (t=-0.29, +0.25). The
  earlier PASS lines from `us_equities` have the same flaw.
- **Verified.** A perfect-foresight picker passes the harness (t about +27) and
  random picks show no gross excess, so a FAIL is not a blind harness. 18
  deliberate breakages of the models, loader and harness each fail a test.
- **Departures from the brief.** Exits fill at the next open, not the signal
  close. No VIX in the fixture, so the SPY 200-day gate stands alone. T-bill
  yields (FRED TB3MS) stand in for BIL. The $50M volume floor is scaled to
  the IEX feed.
- **Open.** Post-earnings drift is untested: there is no historical earnings
  data here. No live path, admin, UI or cleanup work was done.

### 2026-12-15 — Simplify the decision pipeline

One async runner handles scheduled and interactive runs. Pricing, risk and
broker checks remain separate. Run `make core` to review the five main modules.
The [earlier build log](https://github.com/insaneamogh/AutonomousTradeAgents/blob/797da70a3d9b66527c8bcc626d7de545a9242030/fable5findings.md#build-log)
is also available offline with `git show 797da70a3:fable5findings.md`.
