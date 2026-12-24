# Operating Morrow

Start with the [Alpaca paper setup](MORROW.md) for current model routing, account checks, budgets and evaluation. See [trading modes](TRADING_MODE.md) for order routing and [options rules](OPTIONS_PLAYBOOK.md) for the option-specific checks. For Zerodha, Groww and INDmoney see [Indian brokers](INDIA_BROKERS.md).

The API resolves a feature provider before running a decision. Hosted runs, connected accounts and non-demo modes require market data. The local demo and CLI can use generated data. Keep provider and broker secrets on the server.

## Environment variables

### Required in production

| Var | Purpose |
|---|---|
| `ENV` | `production` |
| `USE_POSTGRES` | `1` — switches every store to Postgres |
| `DATABASE_URL` | Set automatically by the Railway Postgres plugin |
| `DEV_AUTH_BYPASS` | `0` — must be off in production |
| `JWT_SECRET` | Generate fresh, 32+ bytes |
| `BROKER_TOKEN_ENCRYPTION_KEY` | Fresh base64 Fernet key — encrypts broker tokens |
| `CORS_ORIGINS` | e.g. `exp://exp.host,https://exp.host` |

### Autonomy switches — every one fails closed (unset/malformed = off)

| Var | Default | Meaning |
|---|---|---|
| `LIVE_TRADING_ENABLED` | off | Any non-paper order is blocked with `live_trading_disabled`. Every check below is written to stay refused even if this were flipped by mistake — see `docs/OPTIONS_PLAYBOOK.md` §5.6 |
| `TRADING_MODE` | `paper` | Which Alpaca account is used: `paper` (default) or `live`. Real orders also need `LIVE_TRADING_ENABLED`. Nothing is simulated in-process; with no connected account an approval is refused and the proposal stays pending |
| `AUTO_APPROVE_ENABLED` | **off** | Operator master switch for the equity sweeper. Needs `auto_approve_consent` (below, a DB field not an env var) on top before anything executes |
| `AUTO_APPROVE_MAX_AGE_MIN` | `60` | A pending proposal older than this is never auto-approved |
| `AUTO_APPROVE_MAX_PER_DAY` | `5`, or none while the desk runs | Per user, per UTC day |
| `AUTO_TRADE_ENABLED` | **off** | Master switch for the options council's `open_option_trade` / `adjust_option_position` actually reaching the broker. Independent of `AUTO_APPROVE_ENABLED` — flipping one does not flip the other |
| `ALLOW_OPTIONS` | **off** | `1` = the council may consider options at all for a symbol. Off ⇒ `options_disabled` vetoes every option. Both this **and** a watchlist row's `asset_class='option'` are required |
| `USE_OPTIONS_AGENT` | off | `1` = eligible direct graph calls may use the Bull/Bear council. `0` returns options to the older single-drafter path (still human-approval-gated, no `AUTO_TRADE_ENABLED` involved) |
| `ALLOW_SHORTS` | **off** | `1` = the fit node scores short directions for an EQUITY pass. Does **not** gate a bearish OPTIONS thesis — a bought put never opens a short position, so an options-eligible pass scores "short" regardless of this flag (`docs/OPTIONS_PLAYBOOK.md` §1.2) |
| `RISK_PROFILE` | `conservative` | `conservative` or `aggressive_paper` (wider options premium caps, tighter stop — see `docs/OPTIONS_PLAYBOOK.md` §2-4). A reviewed, in-git choice between two profiles — never a raw number |
| `DRAWDOWN_HALT_THRESHOLD_PCT` | `-3.0` | Circuit breaker trip point. Does **not** move between risk profiles |
| `MAX_DAILY_LLM_CALLS` | unset | Optional cap per UTC day. Both modes default to spend limits only. Malformed or negative = `0` (no calls). Scheduled runs always use Hybrid, never Research |
| `AGENTS_REQUIRE_REAL_LLM` / `AGENTS_REQUIRE_REAL_DATA` | off | `1` = refuse to run on canned MOCK responses / synthetic features |

Two connection-level toggles are set from **inside the app**, not the environment,
and are not listed above for that reason: `auto_approve_consent` (per Alpaca
connection — the account owner's own key for the equity sweeper) and
`live_trading_consent` (the equivalent for live trading, unrelated to paper-only
autonomy).

### Options data-quality floors and exit tuning (env-tunable without a redeploy)

| Var | Default | Meaning |
|---|---|---|
| `OPTIONS_MIN_OPEN_INTEREST` | `100` | Real OI, from `/v2/options/contracts`. The actual liquidity gate |
| `OPTIONS_MIN_VOLUME` | `1` | **Not** daily volume — a last-trade-size proxy (alpaca-py's `OptionsSnapshot` drops the `dailyBar` block) |
| `OPTIONS_MAX_SPREAD_PCT` | `12.0` | `(ask-bid)/mid` — widened from 8 because the 15-min delayed indicative book reads wider than the one an order fills against |
| `OPTIONS_RATCHET_ENABLED` | **on** | The one flag here that fails OPEN, not closed — the trailing ratchet is the intended behavior. `0`/`false` reverts every open option to a flat take-profit/stop-loss |
| `OPTIONS_TRAIL_ARM_PCT` | `35.0` | Peak gain that arms the trail |
| `OPTIONS_TRAIL_GIVEBACK_PCT` | `30.0` | Percent OF THE PEAK given back before the trail closes, not percentage points |
| `OPTIONS_HARD_TAKE_PROFIT_PCT` | `150.0` | Backstop ceiling regardless of the trail |
| `OPTIONS_STOP_LOSS_PCT` | `50.0` (`conservative`) / `40.0` (`aggressive_paper`) | Read by both the ratchet's stop and the legacy flat exit |
| `OPTIONS_TAKE_PROFIT_PCT` | `60.0` | Read only when the ratchet is disabled |
| `OPTIONS_ESCALATION_COOLDOWN_S` | `900.0` | Minimum seconds between escalation consults for the SAME position |
| `OPTIONS_ESCALATION_MAX_PER_DAY` | `4` | Per position, per day |

The loss limits (`options_max_premium_pct`, `options_max_total_premium_pct`,
`max_position_pct`, `daily_drawdown_halt_pct`) are deliberately **code-level and not
env-tunable**: a cap that an unreviewed env var can widen is not a cap. Only
`RISK_PROFILE`, above, can move the first two, and only between two reviewed
profiles.

Mobile needs `EXPO_PUBLIC_API_URL` in `apps/mobile/.env`.

---

## Deployment

Railway uses [railway.toml](../railway.toml) and the [API Dockerfile](../apps/api/Dockerfile). The API serves the Expo web export. The [startup script](../apps/api/scripts/start.sh) runs migrations before starting the API. Set `EXPO_PUBLIC_API_URL` in the native app to the API origin.

Check `/health` for availability. Review the authenticated autonomy report and broker connection separately. Validate a paper decision against the ledger, approval history and broker fills before evaluating automation.
