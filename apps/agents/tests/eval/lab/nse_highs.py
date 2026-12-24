"""Do the desk's two US stock setups work on Indian stocks? Rules fixed 2026-12-24, before any result.

DATA      NSE's own daily files, companies that have gone included (`fetch_nse.py`). Prices are
          corrected for splits and bonus shares. No dividends on either side.
UNIVERSE  The 200 most traded stocks by median value in the quarter before, no funds, over Rs 20.
SETUPS    The live desk's, unchanged, so no Indian result chose them:
            high_year  close above the last 252 highs, volume above 1.5x, above the 200-day average
            gap_run    opens up 4 to 15%, volume above 2.5x, closes in the top 35% of its range,
                       above its open and its 50-day average
          None while NIFTY 50 is over 2% below its 200-day average. The best two a day, by volume.
TRADE     Bought at the next open, unless that day never traded away from one price (a circuit
          limit nobody could buy at). Sold at the next open after the hold (20 or 15 sessions), a
          close 10% or 8% under the purchase, or, for high_year, a close under the 50-day average.
COST      0.40% a round trip: 0.1% tax each way, stamp and exchange charges, and 0.09% slippage a side.
EXTRA     Return less NIFTY 50 over the same sessions.
MARK      Over 2010-26, all of:
            t of at least 2.3 (two setups tried), from weekly returns of a book holding every
            open trade equally,
            at least +0.30% a trade after costs,
            above zero in both halves (to 2018-06, and after),
            better than buying random stocks of the universe on the same days, which shows
            whether it is the setup or just smaller, faster stocks.

    LAB_DATA=<folder> python nse_highs.py check     (data only, no result)
    LAB_DATA=<folder> python nse_highs.py run
"""

import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
import warnings
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

warnings.filterwarnings("ignore")
D = Path(os.environ["LAB_DATA"])
TOP, COST = 200, 0.0040
RULE = {"high_year": (20, 0.10), "gap_run": (15, 0.08)}
HALVES = (("2010-01-01", "2018-06-30"), ("2018-07-01", "2026-12-31"))
FUND = re.compile(r"BEES|ETF|GOLDSHARE|LIQUID|^NIFTY|NIFTY$")
STEPS = sorted({a / b for a in range(1, 11) for b in (*range(2, 13), 20, 25, 50, 100) if a / b <= 0.75})


def mean(x, n):
    """Average of the last n sessions, only where all n exist."""
    ok = ~np.isnan(x)
    c = np.cumsum(np.vstack([np.zeros(x.shape[1]), np.nan_to_num(x)]), 0)
    k = np.cumsum(np.vstack([np.zeros(x.shape[1]), ok]), 0)
    out = np.full(x.shape, np.nan)
    out[n - 1:] = np.where(k[n:] - k[:-n] == n, (c[n:] - c[:-n]) / n, np.nan)
    return out


def yahoo(ticker):
    path = D / "nse_yahoo" / f"{ticker.replace('/', '_')}.json"
    path.parent.mkdir(exist_ok=True)
    if not path.exists():
        url = f"https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(ticker)}?period1=1230768000&period2=1798700000&interval=1d&events=split"
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=30) as r:
                body = json.loads(r.read())["chart"]["result"][0]
        except urllib.error.HTTPError as exc:
            if exc.code not in (400, 404):
                raise
            body = None
        path.write_text(json.dumps(body))
    return json.loads(path.read_text())


def dated(body):
    stamps = np.array(body["timestamp"], "datetime64[s]") + np.timedelta64(19800, "s")
    return [str(x)[:10] for x in stamps]


def load():
    """days, names, O H L C V value [T, N], raw prices with one column per company."""
    cache = D / "nse_panel.npz"
    if cache.exists():
        z = np.load(cache)
        return [str(x) for x in z["days"]], [str(x) for x in z["names"]], z["A"].astype(float), z["isin_new"]
    files = sorted((D / "nse_days").glob("*.json"))
    data = [(f.stem, json.loads(f.read_text())) for f in files]
    data = [(d, r) for d, r in data if len(r) > 500]
    totals = np.array([sum(x[8] for x in r) for _, r in data])
    # Festival evening sessions last an hour.
    data = [x for i, x in enumerate(data) if totals[i] > 0.25 * np.median(totals[max(0, i - 20):i + 1])]
    parent = {}

    def root(x):
        parent.setdefault(x, x)
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    last = {}
    for _, rows in data:
        for sym, _, isin, *_ in rows:
            if isin.startswith("INE"):
                parent[root("I" + isin)] = root("S" + sym)
                last[root("S" + sym)] = sym
    col, names, grid = {}, [], {}
    for t, (_, rows) in enumerate(data):
        for sym, _, isin, *x in rows:
            if (isin and not isin.startswith("INE")) or FUND.search(sym):
                continue
            j = col.setdefault(root("S" + sym), len(col))
            if j == len(names):
                names.append(sym)
            names[j] = sym
            if (t, j) not in grid or grid[t, j][0][5] < x[5]:
                grid[t, j] = (x, isin)
    A = np.full((6, len(data), len(names)), np.nan)
    codes, isin_new = {}, np.zeros((len(data), len(names)), bool)
    for (t, j), (x, isin) in sorted(grid.items(), key=lambda kv: kv[0]):
        A[:, t, j] = x
        if isin:
            isin_new[t, j] = j in codes and codes[j] != isin
            codes[j] = isin
    A[:4][A[:4] <= 0] = np.nan
    days = [d for d, _ in data]
    np.savez(cache, days=days, names=names, A=A.astype(np.float32), isin_new=isin_new)
    return days, names, A, isin_new


class Nse:
    def __init__(self):
        self.days, self.names, A, isin_new = load()
        self.T, self.N = A.shape[1:]
        value = A[5]
        q = np.array([d[:4] + str((int(d[5:7]) - 1) // 3) for d in self.days])
        self.uni = np.zeros((self.T, self.N), bool)
        order = list(dict.fromkeys(q))
        for before, now in zip(order, order[1:], strict=False):
            rows = q == before
            typical = np.nanmedian(np.where(np.isnan(value[rows]), 0, value[rows]), 0)
            self.uni[np.ix_(q == now, np.argsort(-typical)[:TOP])] = True
        self.fix_splits(A, isin_new)
        self.O, self.H, self.L, self.C, self.V = A[:5]
        self.uni &= (A[3] > 0) & (self.raw_close > 20)
        self.F = self.C.copy()
        for t in range(1, self.T):
            self.F[t] = np.where(np.isnan(self.F[t]), self.F[t - 1], self.F[t])
        n = yahoo("^NSEI")
        quote = n["indicators"]["quote"][0]
        nifty = {d: (o, c) for d, o, c in zip(dated(n), quote["open"], quote["close"], strict=True) if o and c}
        self.nc = np.array([nifty.get(d, (np.nan, np.nan))[1] for d in self.days])
        self.no = np.array([nifty.get(d, (np.nan, np.nan))[0] for d in self.days])
        self.no_nifty = int(np.isnan(self.nc).sum())
        for t in range(1, self.T):
            if np.isnan(self.nc[t]):
                self.nc[t] = self.no[t] = self.nc[t - 1]
        lo = np.argmax(~np.isnan(self.nc))
        self.nc[:lo], self.no[:lo] = self.nc[lo], self.no[lo]

    def fix_splits(self, A, isin_new):
        """Yahoo's split list where it matches the gap; otherwise a new ISIN, or a gap that is a
        clean fraction on ordinary turnover. The twenty overnight gaps left over 28% read
        as demergers, rights or odd splits, not crashes, so the gap itself is taken out. A fall
        during the day is always kept: Infibeam lost 71% that way in 2018."""
        used = np.where(self.uni.any(0))[0]
        self.raw_close = A[3].copy()
        with ThreadPoolExecutor(8) as pool:
            found = list(pool.map(lambda j: yahoo(self.names[j] + ".NS"), used))
        at = {d: t for t, d in enumerate(self.days)}
        self.fixed, self.unexplained = [], []
        for j, body in zip(used, found, strict=True):
            O, C, W = A[0, :, j], A[3, :, j], A[5, :, j]
            seen = np.where(~np.isnan(C))[0]
            known = {}
            for s in ((body or {}).get("events") or {}).get("splits", {}).values():
                d = str(np.datetime64(int(s["date"]) + 19800, "s"))[:10]
                if s["numerator"] and s["denominator"]:
                    known[at.get(d, -1)] = s["denominator"] / s["numerator"]
            for a, b in zip(seen, seen[1:], strict=False):
                gap = O[b] / C[a]
                near = [k for t, k in known.items() if a < t <= b + 3 and t >= 0]
                k = None
                if near and abs(np.log(gap / near[0])) < 0.22:
                    k = near[0]
                elif gap < 0.72:
                    best = min(STEPS, key=lambda s: abs(np.log(gap / s)))
                    calm = W[b] < 4 * np.nanmedian(W[max(0, b - 20):b])
                    if abs(np.log(gap / best)) < 0.07 and (calm or isin_new[max(0, a):b + 1, j].any()):
                        k = best
                    else:
                        k = gap
                        self.unexplained.append((self.days[b], self.names[j], round(float(gap), 3)))
                elif (self.days[b], self.names[j]) == ("2015-06-03", "ADANIENT"):  # Demerged, opened at its old price.
                    k = C[b] / C[a]
                    self.unexplained.append((self.days[b], self.names[j], round(float(k), 3)))
                if k and k != 1:
                    A[:4, :b, j] *= k
                    A[4, :b, j] /= k
                    self.fixed.append((self.days[b], self.names[j], round(k, 3), bool(near)))


def signals(m):
    C, O, H, L, V = m.C, m.O, m.H, m.L, m.V
    before = np.vstack([np.full(m.N, np.nan), C[:-1]])
    usual = np.vstack([np.full(m.N, np.nan), mean(V, 20)[:-1]])
    surge = V / usual
    high = np.full_like(C, np.nan)
    for t in range(252, m.T):
        high[t] = H[t - 252:t].max(0)
    ma50, ma200 = mean(C, 50), mean(C, 200)
    n = mean(m.nc[:, None], 200)[:, 0]
    ok = m.uni & (m.nc >= 0.98 * n)[:, None]
    gap, where = O / before - 1, (C - L) / np.where(H > L, H - L, np.nan)
    top = ok & (C > high) & (surge > 1.5) & (C > ma200)
    jump = ok & ~top & (gap >= .04) & (gap <= .15) & (surge > 2.5) & (where > .65) & (C > O) & (C > ma50) & ~np.isnan(high)
    return {"high_year": top, "gap_run": jump}, surge, ma50, ok & ~np.isnan(high)


def trades(m, sig, order, kind, ma50, per_day=2):
    """[(bought, sold, stock, paid, got)]"""
    hold, stop = RULE[kind]
    out, busy = [], np.full(m.N, -1)
    for t in range(252, m.T - 2):
        js = np.where(sig[t] & (busy < t))[0]
        for j in js[np.argsort(-order[t, js])][:per_day]:
            a = t + 1
            if np.isnan(m.O[a, j]) or m.H[a, j] == m.L[a, j]:
                continue
            paid, b = m.O[a, j], min(a + hold, m.T - 1)
            for d in range(a, b):
                if m.F[d, j] <= paid * (1 - stop) or (kind == "high_year" and m.F[d, j] < ma50[d, j]):
                    b = d + 1
                    break
            got = m.O[b, j] if not np.isnan(m.O[b, j]) else m.F[b, j]
            out.append((a, b, j, paid, got))
            busy[j] = b
    return out


def score(m, done, lo, hi):
    total, count, extra = np.zeros(m.T), np.zeros(m.T), []
    for a, b, j, paid, got in done:
        if not lo <= m.days[a] <= hi:
            continue
        mine = np.array([paid, *m.F[a:b, j], got])
        idx = np.array([m.no[a], *m.nc[a:b], m.no[b]])
        r = np.diff(mine) / mine[:-1] - np.diff(idx) / idx[:-1]
        r[0] -= COST / 2
        r[-1] -= COST / 2
        total[a:b + 1] += r
        count[a:b + 1] += 1
        extra.append(got / paid - m.no[b] / m.no[a] - COST)
    n = m.T // 5 * 5
    weeks = np.where(count > 0, total / np.maximum(count, 1), 0)[:n].reshape(-1, 5).sum(1)
    weeks = weeks[count[:n].reshape(-1, 5).sum(1) > 0]
    t = weeks.mean() / weeks.std(ddof=1) * len(weeks) ** .5 if len(weeks) > 20 else np.nan
    return np.array(extra), t


def random_picks(m, sig, pool, seed):
    """As many stocks on the same mornings, from the whole universe."""
    rng, out = np.random.default_rng(seed), np.zeros_like(sig)
    for t in np.where(sig.any(1))[0]:
        js = np.where(pool[t] & ~sig[t])[0]
        out[t, rng.choice(js, min(2, sig[t].sum(), len(js)), replace=False)] = True
    return out


def show(name, extra, t):
    print(f"{name:26} trades {len(extra):5}  extra {extra.mean():+7.2%}  middle {np.median(extra):+7.2%}  won {np.mean(extra > 0):4.0%}  t {t:+.2f}")


def main(what):
    m = Nse()
    sig, surge, ma50, pool = signals(m)
    if what == "check":
        print(m.days[0], m.days[-1], m.T, "sessions", m.N, "companies", int(m.uni.any(0).sum()), "ever in the universe;", m.no_nifty, "days without NIFTY")
        gone = [m.names[j] for j in np.where(m.uni.any(0))[0] if np.isnan(m.C[-20:, j]).all()]
        print(len(gone), "of them have stopped trading:", gone[:12])
        print("splits fixed", len(m.fixed), "from Yahoo", sum(x[3] for x in m.fixed), "; inferred", [x[:3] for x in m.fixed if not x[3]])
        print("gaps taken out as they were", m.unexplained)
        print({k: int(v.sum()) for k, v in sig.items()})
        return
    for kind in RULE:
        print("\n" + kind)
        mine = trades(m, sig[kind], surge, kind, ma50)
        for lo, hi in (("2010-01-01", "2026-12-31"), *HALVES):
            show(f"{lo[:7]} to {hi[:7]}", *score(m, mine, lo, hi))
        luck = [score(m, trades(m, random_picks(m, sig[kind], pool, s), surge, kind, ma50), "2010-01-01", "2026-12-31")[0].mean() for s in range(40)]
        real = score(m, mine, "2010-01-01", "2026-12-31")[0].mean()
        print(f"random stocks, same mornings, same exits: {np.mean(luck):+.2%} on average, {np.min(luck):+.2%} to {np.max(luck):+.2%}; {np.mean(np.array(luck) >= real):.0%} did as well")


if __name__ == "__main__":
    if sys.argv[1:] not in (["check"], ["run"]):
        raise SystemExit(__doc__)
    main(sys.argv[1])
