# What we have tested, and what it showed

Updated 2026-12-22. **New one-year highs on heavy volume is the first setup ahead of SPY per trade in both halves. It is promising, not proven.**

Data: 2.47 million daily bars, 1,029 US listings, 2016-01 to 2026-12, from Alpaca. The
universe is the 300 most traded names as ranked in the quarter before use, funds removed,
so about 225 stocks a day. It includes 60 delisted names, but Alpaca is missing others, so
stock results still flatter slightly. Signals use a completed close and fill at the next
open. Costs 5 bps a side.

## New candidates

Chosen on 2017-2021 only.

| Candidate | Sharpe 2017-21 | Worst fall |
|---|---:|---:|
| SPY held | 0.94 | -34% |
| Low-volatility uptrend stocks, monthly | 0.62 to 1.27 by start day, median 0.81 | -24% |
| 12-month momentum | 0.51 to 0.93, median 0.69 | -32% |
| Trend-following ETFs | 0.47 to 1.02, median 0.82 | -14% |
| SPY scaled to volatility | 0.98 | -15% |
| Top 3 ETFs by momentum | 0.59 | -23% |
| RSI(2) pullback | 0.50 | -18% |
| Gap and go | 0.05 | -20% |
| **Steady trend (locked before the holdout)** | **1.13** | **-11.5%** |

Steady trend holds 15 low-volatility uptrend stocks and up to 10 ETFs above their 200-day
average, 4% each, with a 15% stop, checked daily. Pass mark set in advance: a higher Sharpe
than SPY and positive alpha.

| 2022-01 to 2026-12, run once | Return a year | Sharpe | Worst fall |
|---|---:|---:|---:|
| SPY | +10.5% | 0.44 | -24.5% |
| Steady trend | +5.4% | 0.24 | -9.2% |

**It fails.** It loses much less in a bad market and earns about half as much overall.

## Published strategies (Carm1ne6/quant-strategies)

Re-implemented from their stated rules.

| | Sharpe 2019-21 | Sharpe 2022-26 |
|---|---:|---:|
| SPY | 1.03 | 0.44 |
| All Weather | 1.14 | -0.07 |
| AQR 12-month trend | 0.29 | 0.40 |
| AQR 1/3/12-month trend | -0.35 | 0.05 |
| Betting against beta | 0.07 | -0.37 |
| Statistical arbitrage | 0.32 | -0.09 |

## Aggressive, switching with the market (2026-12-22)

Asked for by the owner instead of a defensive strategy. Tuned on 2017-2021, then the pick
was run once on 2022-2026. Mark set first: beat SPY's return and QQQ's Sharpe.

Switching between momentum stocks, dip buying, hedges and shorts: nine versions, returns of
-0.3% to +9.4% a year in 2017-21 against SPY's +18.0%. Dropped. Stock picking lost in every
ordinary year; the switching itself did not hurt.

**Nasdaq switch:** hold QQQ while it is above its 200-day average (2% band), sized to 30%
volatility and at most 2x. Below it, hold the top three rising of TLT, IEF, GLD, DBC, EFA and
EEM at 30% each.

| 2022-01 to 2026-12 | Return a year | Sharpe | Worst fall |
|---|---:|---:|---:|
| SPY | +10.5% | 0.44 | -24.5% |
| QQQ | +12.1% | 0.44 | -34.7% |
| Nasdaq switch, after borrowing costs | +15.0% | 0.51 | -29.0% |

It passes the mark but **not** the acceptance bar: t of its extra return is 0.7, and about
2 is needed. It trailed SPY in 2025 and 2026. QQQ was chosen knowing it led the decade, and
this was the pick of about 16 versions.

## The desk's setups (2026-12-22)

Each of the desk's own rules, entered at the next open, 5 bps a side, best two a day. "Extra" is
per trade against SPY over the same days.

| Setup | 2017-21 extra | 2022-26 extra | Verdict |
|---|---:|---:|---|
| New one-year high, volume above 1.5x | +0.32% | +1.07% | **Kept, the core** |
| Gap of 4 to 15% held to the close | +0.30% | +0.09% | Kept |
| QQQ or SPY with RSI(2) under 5 | +0.56%, +0.16% net | +0.99%, +0.75% net | Kept |
| New 55-day high | +0.17% | +0.64% | Replaced by the one-year high |
| 12-month leader | -0.15% | +0.09% | Dropped |
| Calm steady riser | +0.05% | -1.04% | Dropped |
| Sharp dip in an uptrend | -0.24% | -0.23% | Dropped, though it wins 58% of the time |
| Weak stock in a weak market (short) | -0.37% | -0.54% | Dropped |

360 variants of the breakout, gap and leader ideas: 24% beat SPY in 2017-21.

**New one-year highs alone**, 15 places of 5%, 20 sessions, 10% stop, out below the 50-day average:

| | Return a year | Sharpe | Worst fall | Invested |
|---|---:|---:|---:|---:|
| 2017-21 | +13.3% (SPY +18.2%) | 1.05 (0.95) | -12% (-34%) | 57% |
| 2022-26 | +12.7% (SPY +10.5%) | 0.73 (0.44) | -14% (-25%) | 45% |
| 2017-21, idle cash in SPY | +19.1% | 1.11 | -21% | 93% |
| 2022-26, idle cash in SPY | +11.8% | 0.53 | -20% | 85% |

Alpha t is 2.1 over the decade. Twenty changes (6 or 9-month highs, volume 1.2x or 2x, holds of 10
to 60, stops of 7 or 15%, other rankings, 15 bps a side, a day late) all kept positive alpha in both
halves. Against it: random uptrend stocks did as well in 2017-21, without the best 5% of trades the
average is negative, it trailed badly in 2019 and 2023, and 2022-26 had been looked at before. The
live scanner matched the lab on 2,943 of 2,943 sampled stock-days.

**Same day** (60 stocks, 2026, half-hour bars). A strong move bought and sold the same day: -0.04%
to -0.09%, t about -2 against SPY. A sharp fall sold short: -0.06% to -0.08%, t about -3.5. Strong
moves held five days: +0.38% against SPY, t 1.0.

**A strong move today, on ten years (2026-12-25).** Eight of the desk's first ten trades were this setup, so
`day_run.py` replayed the live trigger: bought as it crosses +2.5%, held five sessions, 8% stop. Rules and
mark (above zero in both halves, t of 2) were fixed first.

| | Trades | Net each | Against SPY | t |
|---|---:|---:|---:|---:|
| 2017-21 | 16,576 | +0.25% | -0.12% | -3.0 |
| 2022-26 | 17,416 | +0.12% | -0.19% | -2.9 |
| Choppy market only | 2,553 | -0.46% | -0.44% | -2.0 |

**Fails, and is no longer offered.** It beat SPY in 3 of 10 years, and did no better than buying any stock
above its 50-day average on the same days (-0.17%). A higher trigger (+3%, +4%) also trailed. The +0.38%
above came from 60 stocks in one year. Daily bars do not give the time of the crossing, so SPY is priced
midway through the day. Bought at SPY's close instead, the result is still -0.08%.

**A daily limit on the other setups** (1, 2, 3, 5 or none) moved the whole desk by less than its own luck:
+13.9% to +17.0% in 2017-21 and +13.2% to +14.6% in 2022-26, in no order. None was added.

**Options** (Black-Scholes at 1.1x realised volatility, 2% of premium each way, so approximate).
Stock calls 30 days out mostly lost, up to 12% of premium a trade. At 52 days, only new highs came near break-even (-0.5%
and +4.5%). Bought puts on SPY or QQQ lost in 15 of 16 versions. In-the-money index calls 3 to 6 months out gained,
but one contract is over the premium limit at this account's size.

### One to five days (2026-12-22)

Asked for by the owner: short trades in stocks that are not at a high, both ways.

**Single stocks:** 28 ideas in 168 versions (falls and jumps of twice the normal move, gaps, down
streaks, weak closes, month end, panics, and ten shorts). 26% beat SPY in 2017-21, and only 21% of
those did again in 2022-26. The best, shorting three up days in a downtrend, went from +0.25% to
+0.01% a trade. None used.

**Funds**, live scanner, 34 funds, exit above the 5-day average, 8% stop, ten sessions at most:

| | 2017-21 | 2022-26 |
|---|---:|---:|
| Bounce, bought next open | +0.28%, 68% won | +0.32%, 65% won |
| Bounce, bought at the close | +0.20%, 69% won | +0.52%, 70% won |
| Fade (short), next open | +0.80%, 61% won, 142 trades | +0.41%, 65% won, 181 trades |

Bounces are 4,237 trades, t 3 to 4 against zero, but level with SPY over the same days. The fade's t is
near 1: weak.

**From GitHub:** Gatev pairs on this universe, 20 pairs: -0.1% and +0.2% a year. Not used.

### Idle cash

One-year highs, with the rest of 90% of the account in SPY and 10% in cash:

| A year | 2017-21 | Worst fall | 2022-26 | Worst fall |
|---|---:|---:|---:|---:|
| SPY | +18.2% | -34% | +10.5% | -25% |
| No SPY | +13.3% | -12% | +12.7% | -14% |
| SPY only above its 200-day average, less 2% | +18.1% | -18% | +11.6% | -18% |
| **SPY always (in use)** | **+22.5%** | -27% | **+15.9%** | -18% |

**That row is flattering.** It used simpler rules than the app and one lucky order of picks. See
the next section before quoting it.

**Cash in a falling market** (2026-12-24, the owner's choice). 90% in SPY, moved to cash after a close more
than 2% under the 200-day average and back when it is above that line. Dividends in, 5 bps a switch, no interest
on the cash.

| | Always in SPY | Worst fall | Cash when falling | Worst fall | Switches |
|---|---:|---:|---:|---:|---:|
| 1994-2026 | +9.7% a year | -51% | +8.0% a year | -23% | 182 |
| 2010-2026 | +12.4% | -31% | +7.9% | -21% | 92 |
| 2008-2009 | -9.4% | -48% | +4.1% | -12% | 16 |
| 2022 | -16.4% | -22% | -19.7% | -20% | 19 |

It is insurance: it halves the worst falls and costs return in most other years. It does not help in a market that
falls and bounces, such as 2022.

### The whole desk as one account

`whole_desk.py` runs every setup together with the app's own sizing, stops, limits, losing-run
pause and SPY orders. The model's judgement, options and the same-day setup cannot be replayed:
a fixed policy that follows the model's instructions stands in. More setups appear than fit, so each row is 40
random orders of taking them. Two caveats: the 40 share one market history, so they show luck in
picking, not confidence about the future, and both halves have now been looked at.

| A year, median | 2017-21 | Beat SPY | 2022-26 | Beat SPY |
|---|---:|---:|---:|---:|
| SPY | +18.2% | | +10.5% | |
| SPY and 10% cash, no trades | +16.4% | | +9.6% | |
| Whole desk as first built | +13.4% | 0% | +9.2% | 20% |
| **Whole desk as it trades now** | **+15.4%** | 0% | **+13.1%** | 100% |
| New highs only | +14.4% | 0% | +10.7% | 52% |
| New highs, no pause, stop checked at the close | +15.9% | 2% | +13.7% | 100% |
| Rules of `cash_in_spy.py` | +17.4% | 40% | +14.3% | 100% |

**The desk as first built did not beat holding SPY.** Its worst fall was smaller: 27% against 34%, and
19% against 24.5%. What costs it, each measured over the 40 orders:

- **Bounces.** They win often but earn less than the SPY sold to pay for them, and they fill places.
- **The losing-run pause.** New highs lose often and win big, so pausing after 20 weak trades
  misses the recovery: -0.2 points a year in 2017-21, -2.6 in 2022-26.
- **The stop inside the day** rather than at the close: about -0.5 and -1 points a year together
  with the other two changes.

All three were changed on 2026-12-22 at the owner's request. Bounces are no longer bought, only
options can be paused, and the setup's stop is judged at the close with an emergency stop twice as
far away resting at the broker. Emergency stops of 1.5, 2, 2.5 and 3 times gave +15.0% to +15.5% and
+12.8% to +13.1%, so the width hardly matters. **It still trails SPY in 2017-21**, and the changes
were chosen after seeing both halves, so only new paper trades can confirm them.

The -3% halt tripped 23 times in ten years. Cleared by the next day it costs nothing. Never
cleared, the first one (February 2018) leaves +5.6% and +3.2% a year.

**This account**, 2026-09-02 to 12-22: 13 closed options, 1 winner, -$9,055. Shares +$1,245
with open positions. Total -$7,812.

### Does the AI choose well? (2026-12-23)

`ai_replay.py` showed the desk's model 46 mornings from February to November 2026 that had at least two
stock setups, with the live prompt, real names and that morning's headlines. Its training data ends in
January 2026. Results are against SPY over the same days, by the live scorecard's rules.

| Choice | Taken | Against SPY | Refused | Against SPY |
|---|---:|---:|---:|---:|
| The AI | 109 | +1.01% | 20 | -2.26% |
| First four on the list, no AI | 107 | +1.01% | 22 | -1.96% |
| Every setup | 129 | +0.50% | 0 | |

**It fails the mark set beforehand.** Taken less refused on the same morning is +1.8 points, 95% range -5.1 to
+9.2, and random choices did as well 35% of the time. Only 14 mornings had both, so skill is not ruled out
either. The clearer finding needs no statistics: **on 36 of 46 mornings the AI chose exactly the first four on
the list.** It took 136 of 158 new highs and mostly refused for lack of room. Its instructions tell it to take
the available ones. Trades it was more confident in did no better (4 and 5 of 5: -0.4%; 3 of 5: +3.8%; few
trades, so weak evidence).

"First four" is itself unproven: in 2017-25 it gave +0.5 points on the same morning, range -0.9 to +1.9.
The hidden-name part was not run, because with these instructions it would mostly measure that list order.
Telling a one-point edge from luck needs about 840 mornings.

### Can it choose, when asked to? (2026-12-23)

`ai_rating.py` gave the same model new instructions: score every stock at a new high from 0 to 100, from its
numbers and that morning's headlines. Mornings from February to November 2026. The mark, set beforehand: the
higher-scored half beats the lower half on the same morning past 95% of random splits, and by more than volume
order does.

| Run | Mornings | Stocks | Higher less lower half | Random did as well | |
|---|---:|---:|---:|---:|---|
| New one-year highs | 128 | 612 | +1.9 points | 2.5% | Passed |
| Repeat: new three-month highs, other trades | 99 | 392 | -1.2 points | 91% | **Failed** |
| Both | 227 | 1,004 | +0.7 points, range -0.8 to +2.2 | 15% | Not shown |

**The first pass did not repeat, so the live instructions stay as they are.** The second list is a different setup,
so skill limited to one-year highs is not ruled out, but nothing here is strong enough to act on.

Sorting by the last month's gain looked better than the model in 2026 (+2.4 and +1.5). Over 2017-25 it gave +0.1 on
1,211 mornings, so do not use it either. Volatility, volume and 12-month gain also gave about +0.1.

Two results that cost nothing to learn:

- **A longer list of new highs has no edge.** One-year highs on 1.2x volume in the wider list, each counted once,
  averaged 0.0% against SPY in 2026 and -0.1% over 5,704 trades in 2017-25. The live list is the 300 most
  traded on 1.5x volume. This is evidence against scanning 1,000 stocks for the same setup.
- New three-month highs that are not one-year highs averaged -2.1% against SPY in 2026. Do not add them.

## After an earnings surprise (2026-12-24)

8,998 results releases, 2016-26, by the 300 most traded stocks of the time. Release times are SEC
8-K filings. "Price" is the stock's move on results day less SPY's. "Profit" is net income against
the same quarter a year before, in units of its usual change; free analyst forecasts do not exist.
Bought or shorted at the next open, 5 bps a side, less SPY. 24 long and 24 short versions were
compared on 2017-21 and only the best of each went to 2022-26, once.

| Pick | 2017-21 | t | 2022-26 | t | Verdict |
|---|---:|---:|---:|---:|---|
| Long: profit up strongly, 60 sessions | +0.65% | 1.4 | +1.28% (769 trades) | 1.6 | **Fails** |
| Short: price down 4% and profit down, 20 sessions | +2.51% | 2.3 | +1.14% (131 trades) | 0.3 | **Fails** |

The mark was t of 2.9. The median long trade made nothing (-0.06%, -0.08%), so the average rests on
a few big winners. Buying a stock because it jumped on results earned about nothing: a 4% jump made
-0.13% to +0.78% in 2017-21, t under 0.5. Short results leave out the cost of borrowing.

Limits: a true edge of 1% a trade could be missed, since the long rule needed about 2.4% to pass.
Foreign companies that do not file 8-Ks are left out (8% of stock-days, such as BABA and TSM). The
t counts weeks and the averages count trades, so they can disagree in size.

## The desk's setups on Indian stocks (2026-12-24)

The two US stock setups, unchanged, on the 200 most traded NSE stocks of each quarter, 2010-26. Prices are
NSE's own daily files, including 134 traded names that have since gone, corrected for splits. 0.40% a round
trip. "Extra" is against NIFTY 50. The rules were not chosen on Indian data, so all sixteen years are a fair test.

| Setup | Trades | Extra a trade | 2010 to mid-18 | mid-18 to 2026 | t (2.3 needed) | Verdict |
|---|---:|---:|---:|---:|---:|---|
| New one-year high on volume | 3,257 | +0.16% | -0.30% | +0.59% | -0.2 | **Fails** |
| Strong gap held to the close | 138 | -0.51% | +0.37% | -1.01% | -0.7 | **Fails** |

New highs did beat random stocks bought on the same mornings (-0.16% on average; none of 40 draws did as well),
so the signal picks better than chance, but not by enough to beat NIFTY after costs. Without its best 5% of trades
it loses 1.32% each. 139 of 773,000 stock-days differ from Yahoo's prices by over 5 points, mostly demergers.
Not tried: other holds, stops or volume levels. Trying them now would be choosing on this data.

## The signals trading on paper before the desk

23,350 signals, 57 symbols, against holding the same basket, net of 10 bps a round trip:

| Hold | Long | Short |
|---|---:|---:|
| 5 sessions | -6.8% a year (t=-1.91) | -3.2% a year |
| 20 sessions | -2.4% a year | -2.3% a year |
| 60 sessions | -2.6% a year | -1.3% a year |

They have no edge at any length. A flat 5-day hold was the worst choice because it pays the
spread most often, so entries are now held for the window each signal measures.

## Rules for the next attempt

- 2022-2026 has now been looked at for these 14 ideas. A new one needs t of about 2.9 there,
  or fresh forward data on paper.
- Report every start day for anything rebalanced on a calendar. One lucky day turned 0.81
  into 1.27.

Scripts: `apps/agents/tests/eval/lab` (`whole_desk.py`, `desk_setups.py`, `desk_book.py`, `short_term.py`, `fund_bounce.py`, `pairs.py` and `cash_in_spy.py` for the desk). `fetch_nse.py` and `nse_highs.py` are the Indian test and need no key. `fetch_history.py` needs Alpaca keys and writes the
data; set `LAB_DATA` to its folder.
