# Indian brokers: Zerodha, Groww, INDmoney

A user connects **one** of the three. All trade NSE/BSE. **Nothing has run
against a live account of any of them, and none has a sandbox.** Groww and
INDmoney are cash equity (CNC delivery) only: F&O, brackets, GTC and IOC are
refused.

## Paper with no broker: `nse_paper`

Settings, Broker connections, **Start with paper money**. One tap, no login, nothing to renew each day.
It is a fourth "Indian broker" whose only job is prices, so the executor, exits, charges and reports
are the ones the paper book below already uses. `broker/nse_paper.py` has no order methods, and the
connection is paper whatever `INDIA_PAPER` says.

- Quotes and daily candles: Yahoo's chart feed, 2 to 11 seconds old when checked on 2026-12-24. It is
  unofficial and can change or stop. A price older than five minutes is refused, not filled. BSE quotes
  came 15 minutes late, so BSE stocks do not fill.
- Stock list: NSE's own `EQUITY_L.csv`. The app's symbol search shows NSE stocks once an Indian account
  is connected.
- No bid or ask in the feed: buys fill 0.05% above the last price and sells 0.05% below.
- Cash equity only, bought and sold, no shorts. You approve every trade. There is no scheduled Indian
  scan and no automatic approval: the desk's US setups were tested on Indian stocks and failed
  (`docs/STRATEGY_RESULTS.md`).

## What the owner needs

| | Zerodha (Kite) | Groww | INDmoney (INDstocks) |
|---|---|---|---|
| Cost of API access | Kite Connect plan | Trading API subscription (groww.in/trade-api lists Rs 499 + taxes a month) | Free; Rs 10 per order |
| What to paste | nothing: login redirect (server holds `KITE_API_KEY` / `KITE_API_SECRET`) | API key + secret, or TOTP token + current code | the day's access token |
| Where | developers.kite.trade | groww.in/trade-api/api-keys | indstocks.com/app/api-trading/access-tokens |
| Daily | log in again (token dies ~06:00 IST) | approve the key, connect again (~06:00 IST) | new token, connect again (07:00 IST) |
| Static IP (live orders only) | yes | yes | yes, changeable once a week |
| NSE daily bars for analysis | yes | yes | yes |
| Option chains, India VIX | yes | no | no |

Only the day's access token is stored, encrypted. API secrets and TOTP codes
are used once and dropped. No MPIN or password is ever asked for; INDmoney's
TOTP token endpoint needs the MPIN, so it is deliberately not used.

Connect: `POST /api/v1/broker/connect/{groww|indmoney}/credentials` with
`{"credentials": {...}}`; the field list is in `GET /api/v1/broker/catalog`.
Connecting a second Indian broker returns 409 until the first is disconnected.

## Paper

Set `INDIA_PAPER=1` (`ZERODHA_PAPER=1` still works) and connect. Orders go to
our Postgres book, priced from that broker's live quotes, with that broker's
brokerage and the statutory charges (`engine/backtester/costs_india.py`).
No order request reaches any broker in this mode (`broker.india.refuse_if_paper`
is the single check). If a quote cannot be read the order is refused. No static
IP or live key is needed. `PAPER_STARTING_CASH_IN` sets the cash. Each broker
has its own book: switching brokers starts a new one.

## Live: locked

A real order needs all three keys in [TRADING_MODE.md](TRADING_MODE.md).
Connecting leaves `live_trading_consent` off. For Groww and INDmoney the
adapter checks the switch and consent itself too, so an exit or a manual close
cannot skip them. There are no broker-side stops for them (no GTT / smart
order adapter); only the app's own monitor would protect a live position.

## Analysis

A decision records the broker whose candles it read (`feature_source`: `kite`,
`groww` or `indmoney`), and it can only be executed on that broker's account.

**Scheduled scans cover NSE equities on a paper account only.** A live Indian
account is analysed by hand (`POST /api/v1/agent/run {"symbol": "NSE:RELIANCE"}`
in research mode). Automatic approval is Alpaca paper only, so every Indian
proposal waits for a tap. The server still needs its Alpaca data keys: they are
what turn real features on.

**Split and bonus adjustment of Groww and INDmoney daily candles is unknown:**
neither documentation states it. An unadjusted split reads as a crash. Check a
stock with a recent split against the broker's chart before relying on them.

## Unclear in the brokers' docs

- Groww: `OPEN` appears in example responses but not in the status list. The
  TOTP token is called "no expiry" on one page and "daily approval" on another.
  Holdings carry no exchange (read as NSE), and it is not stated whether
  today's CNC positions also appear in holdings. Daily candles: the current
  endpoint allows 180 days a request (used); the 1080-day figure belongs to the
  deprecated one.
- INDmoney: API pages say Rs 10 per order; the app's pricing page says 0.1% or
  Rs 20 (minimum Rs 2). We charge Rs 10. It is not stated whether `total_qty`
  already excludes shares sold today, or whether a dashboard token expires at
  07:00 IST like a TOTP one. There is no broker-side order de-duplication. The
  index file gives NIFTY 50 one id and the WebSocket page another; historical
  data is asked with the index file's.

## Not in scope: INDmoney US ("Global Markets") API

The same token reaches `https://api.indmoney.com/global`: US stocks and ETFs
and LSE UCITS ETFs (instruments, quotes, place/cancel, portfolio, wallet),
with no static IP. Every order there is a live order. It would allow a US
broker beside Alpaca for an Indian resident; it is not built.
