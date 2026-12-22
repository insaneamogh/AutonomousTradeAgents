# What we have tested, and what it showed

Updated 2026-12-22. **No strategy tested so far beats holding SPY after costs.**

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

## The signals trading on paper today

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

Scripts: `apps/agents/tests/eval/lab`. `fetch_history.py` needs Alpaca keys and writes the
data; set `LAB_DATA` to its folder.
