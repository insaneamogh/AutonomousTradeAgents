# Plan: Sterling Labs UX Learnings & iMessage Integration

> Research summary prepared for Morrow (`apps/api` FastAPI on Railway + `apps/mobile` Expo React Native/web).

---

## 1. What Sterling Labs (`sterlinglabs.co`) Does Well — and How Morrow Adapts It

### Verified Capabilities on `sterlinglabs.co`
- **Pods (natural-language strategy mandates):** Users describe an investment strategy or thematic book in plain language; autonomous agents handle idea generation, sizing, risk management, execution, and tax-loss harvesting end-to-end. Roadmap highlights creating new pods and trading from the phone.
- **Trading Pit (multi-agent market of ideas):** 50+ autonomous AI agent profiles debating live markets 24/7, explicitly positioned as a higher-signal replacement for noisy financial social media (FinTwit).
- **Custom Memos / Morning Brief:** Mobile-first scheduled memos (morning brief, market wrap, IPO deep dives, charts of the day) delivered at user-selected times.
- **Brokerage & Institutional Framing:** Positions institutional-grade quantitative/sector workflows (plus SnapTrade-style brokerage linking) for individual investors without hedge-fund overhead.

*(Note: Detailed internal onboarding steps, exact citation UI widgets, and visual tokens behind auth are not publicly indexed on `sterlinglabs.co`; the adaptation points below combine verified positioning with established investing UX patterns rather than unverified claims about their UI.)*

### How Morrow Adapts These Patterns (Without Copying)

Morrow already has stronger transparency primitives than most AI investing apps: a **Bull/Bear council** (`apps/api/app/services/council/`), the **Refusal Ledger / ghost P&L** (`eod_report.py`, `ghost_service.py`), an **autonomy readiness checklist** (`/api/v1/agent/autonomy`), **fail-closed env switches**, and the **Daybook calm tile design** (`#FAF9F5` warm paper theme noted in `apps/mobile/app.json` and `docs/PLAN_PRODUCT.md`).

| Pattern | Sterling Concept | Morrow Adaptation (Distinctive, Grounded in Existing Stack) |
|---|---|---|
| **Multi-agent debate** | 24/7 "Trading Pit" with 50+ personas | **Structured Council Transcripts** — keep Morrow's focused Bull / Bear / Risk / Fit debate per watchlist symbol (higher signal, lower LLM burn under `MAX_DAILY_LLM_CALLS`). Add a **Refusal Counterfactual** badge showing what *declined* ideas actually did (unique to Morrow). |
| **Natural-language rules** | "Pods" | **Saved Mandates / Playbooks** — compile a user's plain-language prompt into a **typed, reviewed config JSON** (universe, asset class, max position %, stop/target profile, `conservative` vs `aggressive_paper`). Never let raw prompt text bypass code-level risk caps. |
| **Morning brief & custom memos** | Scheduled morning brief, market wrap, chart of the day | **Daily Desk Brief** — extend `apps/api/app/services/council/eod_report.py` with a pre-market counterpart (US 08:30 ET / NSE 08:45 IST) + on-demand subject memos ("summarize my NVDA refusals", "risk exposure today") built strictly from deterministic DB reads + optional grounded LLM summary. |
| **Onboarding** | Instant mandate + broker link | **Progressive 3-Step Onboarding:** (1) Pick mode (`paper` default, zero risk) + market (`US`/`NSE`); (2) Choose 1 preset Mandate + watchlist tickers; (3) Bind notification channel (Web Push / Telegram / optional iMessage) and inspect the Autonomy readiness checklist so the desk never silently looks "dead". |
| **Source-grounded Q&A** | Research-backed memos | **Cited Ledger Q&A** — every answer attaches inline provenance chips linking to internal DB rows (`decision_id`, `ghost_mark`, market bar timestamp, filing/quote source, delay notice like "15m delayed indicative"). If no source exists, state uncertainty explicitly. |
| **Calm institutional aesthetic** | Editorial, low-noise research | Build on Morrow's existing **Daybook** palette (`#FAF9F5`, large tabular numerals, dot grids for counts, segmented controls, generous whitespace, strict live/paper mode badges). Avoid gamified confetti, countdown pressure, or social feeds. |

---

## 2. iMessage & Messaging Integration Options for Morrow

Target workflows: **morning brief**, **trade proposal / chart cards**, **custom subject memos**, **lightweight onboarding**, and **two-way read-only Q&A**.

### Option A: Third-Party iMessage Bridge APIs (Sendblue, Linq, LoopMessage, Photon)
Unofficial commercial bridges running managed macOS/Mac mini infrastructure logged into dedicated Apple IDs, exposed as REST APIs + webhooks to FastAPI.

| Provider | 2026 Pricing Snapshot | Outbound / Cold Pacing | Dev & Webhook Highlights |
|---|---|---|---|
| **Sendblue** | Free sandbox (10 inbound contacts); AI Agent ~$100/mo per dedicated line (inbound-first, up to 1,000 inbound/day); Enterprise ~$1,000+/mo | Bulk outbound requires Enterprise | Mature REST + webhooks, Python/TS/Go SDKs, RCS/SMS fallback, SOC 2 |
| **Linq** (formerly Linq Blue) | Free hobby (20 lifetime contacts); Business/Pro from ~$260/mo per line; Enterprise custom | Built-in with pacing caps | Rich cards/carousels/tapbacks, Python/TS/Go SDKs, zero-data-retention options, SOC 2 |
| **LoopMessage** | Free sandbox (5 contacts); Light $59.99/mo (300/day); Regular $99.99/mo (1,000/day) + add-ons (+$15 number, +$15 SMS/RCS, +$30 outbound) | Add-on gated | Omnichannel webhooks (iMessage + SMS + WhatsApp) |
| **Photon 2.0** | Free (25 shared users); Pro $25/mo (100 shared); Business $250/line/mo | ~50 new outbound contacts/line/day | Unified iMessage/WhatsApp/Telegram API, rich media & mini-apps |

- **Pros:** Fastest path to real blue-bubble two-way chat + image cards; no MSP approval lag; works on iOS with zero app install required.
- **Cons & Risks:**
  - **Apple ToS violation:** Automated business messaging over consumer Apple IDs / Mac mini farms violates Apple's iCloud/iMessage Terms of Service.
  - **Ban / disruption risk:** High outbound bursts, rapid sends, or heavy link density in initial texts can permanently ban the sender Apple ID / line; Apple protocol updates (like the Beeper Mini crackdown) can break bridges abruptly.
  - **Cost floor:** $60–$260+/mo per line even during low-usage beta.
- **Mitigation if used:** **Inbound-first opt-in** (user texts Morrow first from onboarding link), strict per-user daily caps, human-paced queuing, avoid cold links in message #1, and always keep a fallback channel (Option D).

### Option B: Apple Messages for Business (AMB) — Official Route
Apple's sanctioned business messaging channel, connected via an Apple-approved **Messaging Service Provider (MSP)** (e.g., Zendesk, Twilio Flex, Bird/MessageBird, Genesys, Infobip, Sinch, Quiq, Blooio).

- **Pricing:** **$0 from Apple**; MSP charges apply (boutique MSPs ~$45–$199+/mo; CPaaS ~$0.02–$0.05/Monthly Active Contact; enterprise suites ~$49–$55+/agent/mo).
- **Requirements:** Verified business entity in **Apple Business Register**, approved MSP contract, mandatory intent-based routing + continuous conversation + live-agent escalation console, and a **two-phase Apple Experience Review** (config review + final launch review).
- **Key Limitation:** Strictly **customer-initiated / support-oriented**. Unsolicited proactive morning briefs violate Apple policy (only limited brand-initiated invitation pilots exist).
- **Verdict:** Best **production-scale official route** once Morrow has a legal entity, revenue, and verified compliance posture — **not** the right v1 integration for proactive daily briefs.

### Option C: Native iOS iMessage App Extension (`Messages.framework` / `MSMessagesAppViewController`) + Push
A Swift extension bundled inside `apps/mobile/ios` alongside the existing Expo app.

- **What it CANNOT do:**
  - **Not a bot / no proactive send:** Apple forbids programmatically sending an `MSMessage` or injecting text without the user physically tapping Send.
  - **No background execution:** Runs only when the user opens the extension or taps a bubble.
  - **Push isolation:** APNs notifications sent to the host app (`expo_push.py`) **cannot** insert messages into an iMessage transcript.
  - **Sandboxed visibility:** Cannot read other threads or arbitrary user messages.
- **What it CAN do well:**
  - Render compact, shareable **interactive trade/decision cards** (`MSMessageTemplateLayout` + chart PNG + URL payload) so users can share paper trade setups or council verdicts into chats with friends/co-founders.
  - Pair with existing host-app push notifications (`expo_push.py`) to alert proactively and deep-link into the Morrow app.
- **Trade-off:** Adds a custom native Xcode target / Expo config plugin to maintain inside EAS builds. Best treated as an optional **Phase 3 sharing feature**, not the messaging backbone.

### Option D: Pragmatic Multi-Channel Fallback Sharing One Interface (Recommended Foundation)
Build **one** provider-agnostic backend interface — `MessengerService` in `apps/api/app/services/messenger/` — complementing the existing `apps/api/app/services/notifications/` package (`iphone.py` Web Push, `expo_push.py` Expo Push, `email.py` Resend/SMTP, `ops_alerts.py`).

| Channel | 2026 Cost | Proactive Briefs? | Two-Way Chat + Charts? | Best Role for Morrow |
|---|---|---|---|---|
| **Telegram Bot API** | **$0** (free API, unlimited standard bots) | Yes | Yes (images, inline buttons, webhooks) | **Best v1 MVP** for testing briefs, charts, Q&A, zero ToS risk |
| **Expo Push / Apple Web Push** *(already built)* | **$0** | Yes (lock-screen safe) | Tap → deep-link | Primary low-latency trade alert |
| **Email** *(already built: `email.py`)* | Resend/SMTP tier | Yes (rich HTML/charts) | No | Morning/EOD full digest archive |
| **Twilio WhatsApp Business** | $0.005/msg + Meta template fee (~$0.0034+/msg, country-dependent) | Yes (approved utility templates) | Yes | High adoption for **NSE / India** users |
| **Twilio SMS (US 10DLC)** | ~$0.012–$0.020/segment delivered + $1.15/mo number; ~$4.50 brand + ~$41.50 campaign vetting | Yes (opt-in) | Text + MMS (US) | Reliable non-iMessage fallback; slower A2P vetting |
| **iMessage Bridge (Option A)** | ~$60–$260+/mo/line | Yes (opt-in, paced) | Yes (blue bubble + images) | Premium opt-in US channel behind the same interface |

**Recommendation:** Ship **Telegram + existing Web/Expo Push** first behind `MessengerService` (Phase 1, $0/mo, zero ToS risk), add **one inbound-first iMessage bridge** (Sendblue or LoopMessage sandbox → dedicated line) once UX is proven (Phase 2), and defer AMB / native iMessage extension until entity/scale justifies them (Phase 3).

---

## 3. Minimal Phased Implementation Blueprint

### Architecture & File Layout
```text
apps/api/app/
  routers/
    messaging.py              # FastAPI webhooks + account-linking endpoints
  services/
    messenger/
      __init__.py
      base.py                 # MessengerService Protocol + NormalizedInbound/Outbound models
      registry.py             # Env-gated provider resolution (fail-closed if unconfigured)
      intent_router.py        # Deterministic commands + bounded read-only Q&A
      cards.py                # PNG chart/brief renderer (matplotlib Agg / Pillow)
      adapters/
        telegram.py           # Phase 1: Bot API webhook adapter ($0)
        sendblue.py           # Phase 2: iMessage bridge adapter (swappable w/ Linq/LoopMessage)
        twilio_sms_wa.py      # Phase 2/3: SMS/WhatsApp fallback adapter
      safety.py               # HMAC verify, replay guard, idempotency, OTP bind, deep-link signer
```
Reuse (do not duplicate):
- `apps/api/app/services/broker/crypto.py` (`encrypt_for_storage` / `decrypt_from_storage`) for storing encrypted phone/chat handles.
- `apps/api/app/services/council/eod_report.py` & `decisions_list.py` for brief content.
- `apps/api/app/routers/approvals.py` (`POST /api/v1/approvals/{proposal_id}/decision`) — remains the **sole** execution entry point, guarded by `require_real_auth`.

### Exact FastAPI Routes (`apps/api/app/routers/messaging.py`)
Mount in `apps/api/app/main.py` under `/api/v1`:

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `POST` | `/api/v1/messaging/link/start` | `require_real_auth` | Generates 6-char/OTP bind code (TTL 10 min) + deep link (`t.me/<bot>?start=<code>` or `sms:<num>&body=LINK <code>`) |
| `POST` | `/api/v1/messaging/link/verify` | `require_real_auth` | Confirms pending handle bind & persists encrypted channel binding |
| `DELETE` | `/api/v1/messaging/channels/{channel_id}` | `require_real_auth` | Unlinks handle + stops all outbound briefs |
| `GET` / `PUT` | `/api/v1/messaging/preferences` | `require_real_auth` | Per-channel schedule (`morning_brief_time`, `tz`, `market`), subject memo topics, `show_balances` (default `false`) |
| `POST` | `/api/v1/messaging/webhooks/telegram` | Telegram secret header (`X-Telegram-Bot-Api-Secret-Token`) | Inbound Telegram update → normalize → enqueue intent router |
| `POST` | `/api/v1/messaging/webhooks/imessage` | HMAC/provider signature + timestamp check | Inbound Sendblue/Linq/LoopMessage event → normalize → enqueue |
| `POST` | `/api/v1/messaging/webhooks/twilio` | `X-Twilio-Signature` validation | Inbound SMS/WhatsApp + delivery status callbacks |
| `GET` | `/api/v1/messaging/cards/{card_id}.png` | Short-lived signed token (`exp`, HMAC) | Serves rendered proposal/brief PNG without exposing auth session or user IDs |

### `MessengerService` Interface (`base.py`)
```python
class OutboundMessage(BaseModel):
    channel: Literal["telegram", "imessage", "sms", "whatsapp"]
    recipient_ref: str           # opaque encrypted-at-rest handle
    text: str
    media_url: str | None = None # short-lived signed card URL
    idempotency_key: str

class NormalizedInbound(BaseModel):
    provider: str
    provider_message_id: str     # dedupe key
    sender_handle: str           # raw phone/chat_id (never logged raw)
    text: str
    received_at: datetime

class MessengerService(Protocol):
    async def send(self, msg: OutboundMessage) -> str: ...
    def verify_webhook(self, headers: Mapping[str, str], body: bytes) -> bool: ...
    def parse_inbound(self, payload: dict[str, Any]) -> NormalizedInbound | None: ...
```

### Message Intent Router (`intent_router.py`)
Always respond `200 OK` fast from the webhook route; process asynchronously with per-message idempotency (`provider_message_id` unique constraint) and per-user rate limit:

1. **`LINK <code>`** → bind handle to pending challenge (expires 10 min, single-use, brute-force locked after 5 tries).
2. **`STOP` / `PAUSE`** → immediately disable outbound messaging for that handle (carrier/CTIA compliance).
3. **`BRIEF` / `EOD` / `STATUS`** → deterministic read from `eod_report`, autonomy checklist, open positions count, breaker state (zero LLM call).
4. **`MEMO <topic>`** → bounded read-only memo using cached bars + internal decision/refusal rows + cited sources (respects `MAX_DAILY_LLM_CALLS`).
5. **`EXPLAIN <symbol>`** → latest Bull/Bear council summary, refusal reason, ghost P&L delta, source timestamps.
6. **`PASS <short_ref>` / `DECLINE`** *(optional, paper-safe)* → decline pending proposal only if user handle is verified & bound.
7. **Trade-execution intent (`BUY`, `SELL`, `YES`, `APPROVE`, `EXECUTE`, free-form order text)** → **NEVER executes.** Replies with summary + single-use signed review link opening Morrow's proposal screen behind `require_real_auth` + `BiometricGate`.
8. **General free-form Q&A** → read-only tool-restricted LLM response with citation chips; refuses order placement, setting changes, or key/credential queries.

### Chart Image Rendering (`cards.py`)
- Render clean static PNGs (2× retina, ~1080×720) in pure Python using **`matplotlib` (Agg backend)** — avoid headless Chromium inside `apps/api/Dockerfile` on Railway to keep memory footprint and image size low.
- Palette matches Morrow Daybook (`#FAF9F5` warm paper background, muted slate text, subtle gridlines, crisp mono numerals, clear **`PAPER`** or **`LIVE`** corner pill).
- Card types (v1): **Morning Brief Card** (regime/equity delta or %, open count, breaker status, top 3 watchlist movers), **Proposal Card** (symbol sparkline, entry/target/stop, R-multiple, Bull vs Bear 1-liner), **Refusal Ledger Card** (dot grid of skipped setups vs realized outcome).
- Serve via `/api/v1/messaging/cards/{card_id}.png?sig=...&exp=...` (short TTL e.g. 15 min) or direct multipart upload where provider supports it (Telegram `sendPhoto`).

### Non-Negotiable Safety Rules
1. **No raw-text trade execution:** Never call `execute_proposal()` or broker order APIs from a webhook handler. Every approval/execution requires a signed deep link (`autotrader://approvals/{proposal_id}` or HTTPS universal link) opening the app through `require_real_auth` + `BiometricGate` (`LocalAuthentication`) and hitting `POST /api/v1/approvals/{proposal_id}/decision`.
2. **Fail closed & verify webhooks:** Constant-time HMAC/signature validation on every webhook; reject stale timestamps (>5 min); deduplicate by `provider_message_id`. Unconfigured provider keys disable the route cleanly (503/no-op).
3. **Zero account-takeover via spoofed SMS:** Linking requires an authenticated in-app session to create the short-lived challenge token; raw sender phone number alone never grants access.
4. **Lock-screen / thread privacy:** Reuse Morrow's existing rule from `notifications.py` & `eod_report.py` — no broker tokens, API keys, proposal UUIDs, or sensitive credentials in messages. Dollar equity/P&L is **off by default** (`show_balances=false`) on SMS/iMessage threads.
5. **Respect existing kill switches & budgets:** Messaging respects `LIVE_TRADING_ENABLED`, `AUTO_APPROVE_ENABLED`, circuit breaker halt alerts, and `MAX_DAILY_LLM_CALLS` (deterministic commands stay free when budget is exhausted).
6. **Audit trail:** Persist inbound/outbound metadata (`channel`, `intent`, `latency_ms`, `card_id`, `outcome`, redacted handle hash) in Postgres — never log raw phone numbers, chat tokens, or full webhook secrets.

### Phased Rollout
- **Phase 1 — MVP Foundation ($0/mo, zero ToS risk):** DB migration (`messaging_channels`, `messaging_link_challenges`, `messaging_events`), `MessengerService` interface, `telegram.py` adapter, deterministic commands (`LINK`, `STOP`, `STATUS`, `BRIEF`, `EXPLAIN`), Daybook-styled PNG cards via `matplotlib` Agg, deep-link approval handoff, scheduled pre-market + EOD briefs.
- **Phase 2 — iMessage Pilot (opt-in, inbound-first):** Add `sendblue.py` (or `loopmessage.py`) behind `MESSAGING_IMESSAGE_PROVIDER` env flag; start on sandbox (5–10 contacts) before paying for a dedicated line; add strict pacing, fallback to Telegram/Web Push, and cited `MEMO <topic>` Q&A.
- **Phase 3 — Production Scale & Sharing:** Optional `twilio_sms_wa.py` (A2P 10DLC for US SMS; WhatsApp utility templates for NSE/India), evaluate **Apple Messages for Business** once entity/volume warrants MSP onboarding, and optionally add a native Swift `MSMessagesAppViewController` extension for user-initiated sharing of proposal/refusal cards.

---

### Existing Files Referenced in Repo
- `apps/api/app/services/notifications/iphone.py`, `expo_push.py`, `email.py`, `notifications.py`
- `apps/api/app/services/council/eod_report.py`
- `apps/api/app/services/broker/crypto.py`
- `apps/api/app/routers/approvals.py`
- `apps/api/app/main.py`
- `apps/mobile/src/components/BiometricGate.tsx`, `apps/mobile/app.json`
- `docs/PLAN_PRODUCT.md`, `docs/README.md`
