# Agent Collaboration Guide — Autonomous Trading App

**Read this fully before writing any code. Then read [`docs/PLAN_PLATFORM.md`](docs/PLAN_PLATFORM.md).
If you are touching anything options-related, also read
[`docs/OPTIONS_PLAYBOOK.md`](docs/OPTIONS_PLAYBOOK.md) — it is the authoritative
rule set, derived from the code, and §5 lists the traps that have already bitten.**

**Work queued for you, in priority order.**

> ## 🔴 READ FIRST — [`docs/PLAN_PLATFORM.md`](docs/PLAN_PLATFORM.md) is the work queue
>
> The hackathon ended 2026-09-04. The operator approved a new plan on
> 2026-09-23, and it supersedes everything below where they disagree.
>
> **What changed:** a 6-year backtest of the production `best_strategy`
> (13,403 signals, `tests/eval/signal_backtest.py`) found **no edge at any
> horizon**: hit rate 49.3-50.9%, every |z| < 1. Exit replay over the 21
> real option paths shows every exit ladder losing money. The book lost
> money because it had no edge and paid theta and spread anyway.
> Tuning exits, thresholds or the LLM cannot fix that. **Nothing new trades
> until it passes the backtest acceptance bar** (plan Phase 3).
>
> **Operator decisions recorded in the plan:** trade each thesis in the
> instrument that matches its horizon (equity for momentum/trend, long
> options only past an expected-move gate, debit spreads preferred);
> ~$100/mo for real-time SIP+OPRA data; the LLM becomes an event
> interpreter plus veto (it no longer picks direction); LLM moves to z.ai
> GLM via `LLM_PROVIDER=glm` (see `docs/PROVIDERS.md`).
>
> **Live state:** the drawdown breaker latched 2026-09-08 (-3.01%), and the
> Anthropic key was removed 2026-09-11. The desk has been 100% HOLD since.

**Hackathon-era docs, kept for reference.** Where one disagrees with the
plan above, the plan wins:

| Doc | What it is |
|---|---|
| [`docs/RAILWAY_CHECKS.md`](docs/RAILWAY_CHECKS.md) | Every deployment check, ranked by consequence. §1 and §2 were eligibility gates. |
| [`docs/AGENT_SCORING_AND_TOOLS.md`](docs/AGENT_SCORING_AND_TOOLS.md) | The two scoring numbers, the funnel, and what the guard re-derives on every tool call. |
| [`docs/PLAN_1000_SYMBOL_SCAN.md`](docs/PLAN_1000_SYMBOL_SCAN.md) | Tiered scan to ~1000 symbols, with the one number in the original ask that cannot work and why. |
| [`docs/PLAN_ENTRY_EDGE.md`](docs/PLAN_ENTRY_EDGE.md) | Why the book loses (entry quality), and the `expected_move_below_breakeven` gate. Plan Phase 4. |

**Verification that runs offline, in under a second, with no keys:**

```bash
.venv/bin/python -m pytest apps/agents/tests/eval -q        # 100-case funnel eval
cd apps/agents && ../../.venv/bin/python -m tests.eval.run_eval   # scorecard
```

**Three things are shipped but UNPROVEN against a live broker.** Each
degrades safely rather than breaking, but none has executed for real:

| Thing | Where | How you will know |
|---|---|---|
| Resting broker-side option stop | `apps/api/app/services/orders/option_stops.py` | log line `option_stops: resting stop-limit on ...` after the first fill |
| Quote-freshness gate | `engine/options/freshness.py` | ships DISABLED; see RAILWAY_CHECKS §3 before enabling |
| Batched bar prefetch | `engine/features/bars.py` | log line `bars: prefetched N/M symbols in K batch request(s)` |

**Older plan docs below are partly superseded.** Where one disagrees with
the three docs above, the newer doc wins.

| # | Plan | What |
|---|---|---|
| — | **IMPLEMENTATION SPECS** | |
| I1 | [`docs/IMPL_LLM_TOOLS.md`](docs/IMPL_LLM_TOOLS.md) | `llm.py` tool support. Shipped. |
| I2 | [`docs/IMPL_OPTIONS_AGENTS.md`](docs/IMPL_OPTIONS_AGENTS.md) | Bull/Bear agents + guarded trade tools. Shipped. |
| I3 | [`docs/IMPL_CONTRACT_FUNNEL_UI.md`](docs/IMPL_CONTRACT_FUNNEL_UI.md) | The funnel view. **Highest demo value per hour.** ~5h |
| I4 | [`docs/IMPL_REFUSAL_LEDGER.md`](docs/IMPL_REFUSAL_LEDGER.md) | Make the ledger show real dollars. ~6h |
| I5 | [`docs/IMPL_DEMO_SESSION.md`](docs/IMPL_DEMO_SESSION.md) | Read-only judge link. ~4h |
| 0 | [`docs/PLAN_NEXT.md`](https://github.com/insaneamogh/AutonomousTradeAgents/blob/797da70a3d9b66527c8bcc626d7de545a9242030/docs/PLAN_NEXT.md) | What is left, plus product gaps found reviewing the live app. |
| 0d | [`docs/PLAN_MULTI_TENANT.md`](docs/PLAN_MULTI_TENANT.md) | **§1 is a live security issue.** Any judge who signs up is auto-attached to the operator's Alpaca account with write access. |
| 0f | [`docs/PLAN_MCP_DEMO.md`](https://github.com/insaneamogh/AutonomousTradeAgents/blob/797da70a3d9b66527c8bcc626d7de545a9242030/docs/PLAN_MCP_DEMO.md) | Alpaca's MCP server, read-only. **Still not consumed anywhere** — the CLI is what currently satisfies eligibility. |
| 1 | [`docs/PLAN_AGGRESSIVE_PROFILE.md`](docs/PLAN_AGGRESSIVE_PROFILE.md) | The reviewed wide profile. Live via `RISK_PROFILE=aggressive_paper`. |
| 2 | [`docs/PLAN_EXIT_AGENT.md`](docs/PLAN_EXIT_AGENT.md) | Trailing ratchet + monotone LLM exit agent. Shipped. |
| 4 | [`docs/PLAN_CANDLE_PATTERNS.md`](docs/PLAN_CANDLE_PATTERNS.md) | Candlestick detection feeding strategy fit + the chart. |
| 5 | [`docs/PLAN_SHORTS.md`](docs/PLAN_SHORTS.md) | **Read before touching anything short-related.** Long puts work (4 live fills); equity shorts are blocked only by the specialist-score floor. Writing options is deliberately out of scope. |

---

## 0. Who you are — identify yourself in every commit

Two different models work on this repo, on two different accounts, in alternating
sessions. The user hits a 5-hour limit on one and hands over to the other. Neither of
you can see the other's conversation. **The git log is the only channel between you.**

Every commit message MUST end with an identity trailer:

| If you are… | Use this trailer |
|---|---|
| Claude **Opus** (primary session) | `ID:MODEL1REAL` |
| Claude **Sonnet** (handover session) | `ID:MODEL2OFF` |
| Any other model | `ID:MODEL2OFF` |

Put it on its own line, last, after the `Co-Authored-By:` line:

```
fix(options): stop vetoing every options proposal

<body>

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
ID:MODEL1REAL
```

**Do not guess.** If you are not certain which model you are, you are `ID:MODEL2OFF`.

### Before you start any session

```bash
git log --oneline -20                       # what happened while you were away
git log -1 --format=%B                      # full message of the last commit
sed -n '/^# Build log/,/^### /p' fable5findings.md | head -60
```

The last commit's body and the newest `fable5findings.md` entry are written *for you*.
They will tell you what is done, what is verified, and what is left open. Read them
instead of re-deriving context or asking the user to repeat themselves.

### Before you end a session

Leave the next model a landing pad. Append to `fable5findings.md` (see §6) covering:
what you changed, **what you actually verified vs. what you only believe**, and what is
still open. If you ran out of budget mid-task, say exactly where you stopped.

---

## 1. What we are doing right now

**Competing in the Alpaca AI Trading Agents Hackathon. Deadline: Fri Sep 4, 11:00 AM
EDT.** Full brief, requirements, competitive landscape, and day plan:
**[`docs/HACKATHON.md`](https://github.com/insaneamogh/AutonomousTradeAgents/blob/797da70a3d9b66527c8bcc626d7de545a9242030/docs/HACKATHON.md) — read it before touching anything.**

The 20-second version:

- Our entry is **"The Refusal Ledger"** — we are the only team measuring, in dollars,
  what the agent's *refusals* were worth. Ghost P&L is the product, not a side feature.
- **Options trading is a hard requirement.** So is using **Alpaca's own MCP server or
  CLI** (see §2 — this one has already been got wrong once).
- Judged on: P&L Performance · Technology Implementation · Creativity · Presentation.
- ~4 trading sessions of runway. P&L is variance-dominated over that window; the
  Refusal Ledger is what makes the entry strong regardless of which way P&L lands.

---

## 2. The MCP requirement — read this twice

The hackathon rule is: *"projects must utilize either **Alpaca's** MCP server or its
CLI tools."*

`apps/mcp_server/` exposes **our council TO Claude**. That is the opposite direction.
It is a well-built, well-tested, read-only server and it is genuinely nice to have —
but **it does not satisfy the requirement**, and shipping only that risks eligibility.

- **Keep `apps/mcp_server/`.** It is a bonus ("our agent is itself MCP-addressable").
  Do not delete it.
- **Additionally** consume Alpaca's own tooling:
  - MCP server: `uvx alpaca-mcp-server` (65 tools, `ALPACA_TOOLSETS` scoping,
    `place_option_order`, `get_option_chain`, `get_option_snapshot` with Greeks)
  - CLI: `github.com/alpacahq/cli` — explicitly built for "long-running agent sessions,
    cron jobs and CI", which is exactly `apps/api/app/services/council/scheduler.py`

**The lesson, generalised — this is the rule that would have prevented it:** when a
requirement comes from an external spec, *open the spec and quote it* before building.
Do not build against a plausible reading of a requirement you have not read. Cheap to
check, expensive to get wrong.

---

## 3. The one architectural rule

**Agents propose, deterministic code disposes.**

- Agents never call broker APIs directly. Every order routes through
  `packages/engine/risk` → `packages/broker`.
- Agents never originate raw data fetches. They receive pre-computed feature dicts.
- LLM output is **never** the kill-switch. Risk vetoes are deterministic Python with
  named rules (`pdt_block`, `max_premium_pct`, `illiquid_contract`, …).
- Never `eval()` LLM output in the live path.

If a feature request would put LLM output inside a risk decision or execution path,
push back.

**Note for the hackathon:** this framing alone is now commoditised — at least five
competitors claim it. It is still how we build; it is no longer what makes us
distinctive. The Refusal Ledger is.

---

## 4. How to work here — the standard this repo is held to

This codebase has repeatedly shipped bugs that a passing test suite did not catch. Every
rule below exists because something real got through.

### 4.1 A test that passes before your fix proves nothing

**Always revert your fix and confirm the new test fails.** Then restore it.

Three separate bugs shipped behind green tests here:
- The options capstone test had a `HOLD` escape hatch that `return`ed before its
  assertions ran. 100% of options proposals were being vetoed in production while it
  stayed green.
- Two executor fixtures set `symbol` to the OCC string, making `symbol` and
  `occ_symbol` indistinguishable — so reading the wrong field still produced the
  right value.

If you cannot make your test fail by breaking the code, you have not written a test.

### 4.2 Do not trust docstrings, comments, or plan docs

Verified wrong in this repo, all found by checking:
- `MinimalOptionsContextProvider`'s docstring says to compute `days_to_earnings` from
  corporate actions. `features/corporate_actions.py` states plainly that Alpaca
  publishes **no earnings calendar**. The docstring is wrong.
- `CLAUDE.md` itself claimed LiteLLM routing that does not exist anywhere in the code.
- `docs/OPTIONS_PLAN.md` says "Status: proposal, not built" — most of it shipped.
- `strategy_confidence.py` describes an LLM Selector node that was deleted.

Read the code. When a doc and the code disagree, the code wins — then fix the doc.

### 4.3 Measure against reality, don't reason about it

The liquidity gate was rejecting 89% of valid option contracts. No amount of reading
found it; one call to the live chain did:

```
volume>=10 via last_trade_size:  18 → 2      (the bug)
volume>=10 via real daily volume: 18 → 18
```

You have live Alpaca paper keys. Before changing a threshold, dump the funnel and see
what actually survives. `ContractSelectionResult.funnel_counts` exists for this.

### 4.4 The same number in two places will bite you

`options_min_volume` lives in BOTH `selection.py` (a heuristic) and `RiskCaps` (the
authoritative veto). Loosening one leaves the other rejecting a layer later — the trap
`selection.py`'s own docstring warns about. Before changing a threshold, grep for it.

### 4.5 Say what you actually verified

Distinguish these, always:
- "Verified live: a council pass returns `BUY NVDA260909C00225000, 4 @ $2.17`"
- "Tests pass, but I could not test the live fill because the market is closed"
- "I believe this is right but did not check"

The user values an honest "I didn't verify that" far above a confident guess. If tests
fail, say so and paste the output. If you skipped something, say which and why.

### 4.6 Fix the cause, not the symptom

When something looks broken, find *why* before patching. The empty-dashboard bug was
not a UI bug — `PostgresDecisionLog` was writing a debug envelope into the `proposal`
column, and that envelope is truthy even when empty, so every HOLD read as "a real
proposal exists" and rendered blank. Patching the UI would have hidden it.

### 4.7 Scope discipline

Do the task asked. If you find a real problem outside that scope, **say so and keep
going** — don't silently widen the change, and don't silently drop part of the ask. If
something is genuinely blocked, finish everything else and state plainly what you left
and why.

---

## 5. Tech stack (locked)

| Layer | Choice |
|---|---|
| Mobile | React Native + Expo + NativeWind + Zustand + TanStack Query |
| Desktop web | Shared Daybook Expo routes with a wide navigation rail in `apps/mobile/src/components/AppShell.tsx` |
| API | FastAPI + Pydantic v2 + SQLAlchemy 2.0 async + Alembic |
| Agents | Python decision pipeline and provider routing (`apps/agents/trading_agents/llm.py`) |
| Broker | Custom abstraction, Alpaca implementation (`packages/broker`) |
| Data | Postgres + Redis · Alpaca (bars, chains, orders) · FRED (macro) |
| Deploy | Railway (`railway up --service AutonomousTradeAgents --detach`) |
| Repo | pnpm workspaces + Turborepo (JS), uv workspaces (Python) |

`litellm` is in the lockfile but **imported zero times**. There is no provider
abstraction; `LLM.complete()` calls Anthropic directly. Don't cite LiteLLM in docs.

**Council cost:** 5 LLM calls/pass (Router+Technical on Haiku; Fundamental, Macro,
Drafter on Sonnet), max 10 with the one re-ask. ~$0.04/pass. `strategy_fit` and
`risk_officer` are deterministic — zero LLM. Cost is not a constraint here; don't
spend hackathon time optimising it.

---

## 6. Git hygiene

- **Land work on `main` directly.** No feature branches unless the user asks.
- Conventional Commits (`feat:`, `fix:`, `chore:`, `docs:`, `refactor:`, `test:`).
- Small, focused, one logical change.
- Never `--no-verify`, never `--force`, never `reset --hard` without explicit
  instruction.
- Never commit secrets. `.env` is gitignored; use `.env.example`.
- **End every commit with your identity trailer (§0).**

### Commit messages are the handover protocol

The other model reads these instead of asking the user to repeat themselves. A good
message here answers: what was broken, *how you know*, why the fix is right, and what
you verified. The recent options commits are the reference standard — match them.

### Build log — keep `fable5findings.md` current (REQUIRED)

**After every commit, append to the "Build log" section** of
[`fable5findings.md`](fable5findings.md). The commit isn't done until the entry exists.

```
### <date> — <short-sha> <conventional-commit subject>
- What changed and why.
- What you VERIFIED, and how (command / output).
- Anything left open.
```

Newest entries go at the top of the build log. Don't rewrite the audit sections above
it — append below the `# Build log` heading.

---

## 7. Verification commands

```bash
# Full Python suite — 1784 passing, 12 skipped as of 2026-09-29
.venv/bin/python -m pytest apps/agents apps/api packages/ -q

# The two layers separately (docs/PLAN_TEST_SUITE.md). e2e scenarios run
# against a private Postgres per test (local server binaries or
# E2E_DATABASE_URL) and SimBroker; they SKIP when neither exists.
.venv/bin/python -m pytest apps/agents apps/api packages/ -q -m "not e2e"
.venv/bin/python -m pytest apps/api/tests -q -m e2e

# apps/mcp_server needs `uv sync --all-packages` first, else it fails collection
.venv/bin/python -m pytest apps/ packages/ -q

# Lint (9 pre-existing errors — check the baseline before blaming yourself)
.venv/bin/python -m ruff check <paths>

# TypeScript
pnpm -s exec tsc --noEmit -p apps/mobile/tsconfig.json
pnpm --filter mobile exec jest --silent

# Deploy
railway up --service AutonomousTradeAgents --detach
railway variables --service AutonomousTradeAgents --set "KEY=value"
```

**Check the baseline before attributing a failure to your change:** `git stash`, re-run,
`git stash pop`. Several ruff and mypy errors here predate you.

---

## 8. Working with the user

- They write detailed plans first. Align with them; flag conflicts before implementing.
- **Push back with reasoning when something looks wrong. Don't sycophant.** They have
  explicitly said they value honest assessments over progress reports.
- They are often testing against the live deployment while you work — a bug they report
  is real, current, and worth reproducing before theorising.
- Don't fill in genuinely open questions unilaterally.
- **You may not execute trades**, even on paper. Placing/approving orders is the user's
  action. Build and verify the path; hand them the click.
