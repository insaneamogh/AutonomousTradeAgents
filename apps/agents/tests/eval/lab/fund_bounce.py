"""The desk's fund setups over ten years, using the live scanner itself.

Needs Alpaca keys, reads prices only. Entry at the next open or at the signal's own close,
5 bps a side. Exit on the setup's rule, its stop, or ten sessions.
"""

import os
import sys
from datetime import UTC, datetime

import numpy as np
from alpaca.data.enums import Adjustment, DataFeed
from alpaca.data.historical import StockHistoricalDataClient
from alpaca.data.requests import StockBarsRequest
from alpaca.data.timeframe import TimeFrame

from engine.features.technicals import DailyBar
from trading_agents.desk import opportunities as opp


def load():
    client = StockHistoricalDataClient(os.environ["ALPACA_API_KEY"], os.environ["ALPACA_SECRET_KEY"])
    out = {}
    for i in range(0, len(opp.FUNDS), 10):
        raw = client.get_stock_bars(StockBarsRequest(
            symbol_or_symbols=list(opp.FUNDS[i : i + 10]), timeframe=TimeFrame.Day, adjustment=Adjustment.ALL,
            feed=DataFeed.SIP, start=datetime(2016, 1, 4, tzinfo=UTC), end=datetime(2026, 12, 21, 23, tzinfo=UTC)))
        for s, rows in raw.data.items():
            out[s] = [DailyBar(b.timestamp.date(), b.open, b.high, b.low, b.close, b.volume) for b in rows]
    return out


def main():
    bars = load()
    spy = {b.day: b for b in bars["SPY"]}
    rows = []
    for symbol, history in bars.items():
        busy = -1
        for t in range(220, len(history) - 12):
            if t <= busy:
                continue
            window = history[t - 210 : t + 1]
            found = opp.fund_setups(symbol, window, opp.Market(window[-1].day, "rising", 0, 0))
            for o in found:
                if o.kind not in ("bounce", "fade"):
                    continue
                way = -1 if o.kind == "fade" else 1
                for at in ("open", "close"):
                    entry = history[t + 1].open if at == "open" else history[t].close
                    q = t + 1
                    while True:
                        worst = history[q].low if way > 0 else history[q].high
                        stop = entry * (1 - way * o.rules.stop_pct / 100)
                        if way * (worst - stop) <= 0:
                            leave, last = stop, history[q].day
                            break
                        if q >= t + 10 or opp.exit_rule(o.kind, history[q - 20 : q + 1]):
                            leave = history[q + 1].open if at == "open" else history[q].close
                            last = history[q].day
                            break
                        q += 1
                    a, b = spy[history[t].day], spy[last]
                    gain = way * (leave / entry - 1) - 0.001
                    rows.append((o.kind, at, history[t].day, gain, gain - way * (b.close / a.close - 1), q - t))
                busy = q
    for kind in ("bounce", "fade"):
        for at in ("open", "close"):
            for lo, hi in ((2017, 2021), (2022, 2026)):
                r = [x for x in rows if x[0] == kind and x[1] == at and lo <= x[2].year <= hi]
                g = np.array([x[3] for x in r])
                weeks = {}
                for x in r:
                    weeks.setdefault(x[2].isocalendar()[:2], []).append(x[3])
                w = np.array([np.mean(v) for v in weeks.values()])
                print(f"FUND {kind:7}{at:6}{lo}-{hi} n {len(g):5} net {100 * g.mean():+.2f}% vs SPY "
                      f"{100 * np.mean([x[4] for x in r]):+.2f}% won {100 * (g > 0).mean():.0f}% "
                      f"days {np.mean([x[5] for x in r]):.1f} worst {100 * g.min():.0f}% t {w.mean() / w.std(ddof=1) * len(w) ** 0.5:+.1f}")


if __name__ == "__main__":
    sys.exit(main())
