"""Strategy lab. Rules fixed 2026-12-22 before the data was seen.

Universe: top 300 US listings by median dollar volume, sampled the quarter BEFORE it is
used, delisted names included. Prices adjusted for splits and dividends.
Signals use completed closes; trades fill at the NEXT OPEN. 5 bps a side.
Selection window 2016-2021. Holdout 2022-2026, touched once, by what selection picks.
"""

import csv, gzip, json, re, sys, os
import numpy as np

D = os.environ.get("LAB_DATA", "lab_data") + "/"
ETF = ["SPY", "QQQ", "IWM", "EFA", "EEM", "TLT", "IEF", "GLD", "DBC", "VNQ"]


def load():
    f = D + "panel.npz"
    if not os.path.exists(f):
        sy = {}
        da = {}
        rows = []
        for s, d, o, h, l, c, v in csv.reader(gzip.open(D + "h_bars.csv.gz", "rt")):
            rows.append((sy.setdefault(s, len(sy)), d, o, h, l, c, v))
        days = sorted({r[1] for r in rows})
        di = {d: i for i, d in enumerate(days)}
        A = np.full((5, len(days), len(sy)), np.nan, np.float32)
        for s, d, *x in rows:
            A[:, di[d], s] = [float(z) for z in x]
        np.savez(f, A=A, days=np.array(days), syms=np.array(list(sy)))
    z = np.load(f)
    A = z["A"].astype(np.float64)
    days = z["days"]
    syms = [str(x) for x in z["syms"]]
    spy = syms.index("SPY")
    keep = ~np.isnan(A[3][:, spy])
    A = A[:, keep]
    days = days[keep]
    return A, days, syms, json.load(gzip.open(D + "h_meta.json.gz", "rt"))


FUND = re.compile(
    r"\b(ETF|ETN|Fund|Trust|ProShares|Direxion|iShares|SPDR|Vanguard|Invesco|2X|3X|Bull|Bear|Index|Shares ETF|WisdomTree|Ultra|VanEck|ARK|Global X|Bitcoin|Acquisition)\b",
    re.I,
)


def roll_mean(x, n):
    v = np.nan_to_num(x)
    c = np.cumsum(np.vstack([np.zeros(x.shape[1]), v]), 0)
    ok = np.cumsum(np.vstack([np.zeros(x.shape[1]), ~np.isnan(x)]), 0)
    r = np.full(x.shape, np.nan)
    s = c[n:] - c[:-n]
    k = ok[n:] - ok[:-n]
    r[n - 1 :] = np.where(k == n, s / n, np.nan)
    return r


class M:
    def __init__(s):
        A, s.days, s.syms, meta = load()
        s.O, s.H, s.L, s.C, s.V = A
        T, N = s.C.shape
        s.ix = {x: i for i, x in enumerate(s.syms)}
        for x, d in (("RTX", "2020-04-03"), ("NVS", "2019-04-09"), ("DLPH", "2017-12-05"), ("AA", "2016-11-01"), ("MPU", "2021-04-01")):
            t = int(np.where(s.days == d)[0][0])
            j = s.ix[x]
            k = s.O[t, j] / s.C[t - 1, j]
            for P in (s.O, s.H, s.L, s.C):
                P[:t, j] *= k
        stock = np.array(
            [not (meta["assets"].get(x) and FUND.search(meta["assets"][x][0] or "")) and x not in ETF + ["SHY", "BIL", "LQD", "HYG"] for x in s.syms]
        )
        s.uni = np.zeros((T, N), bool)
        q = sorted(meta["member"])
        for k, d0 in enumerate(q):
            d1 = q[k + 1] if k + 1 < len(q) else "9999"
            # sample window d0..d0+5; usable ten days later
            m = (
                (s.days > np.datetime_as_string(np.datetime64(d0) + 10)) & (s.days <= np.datetime_as_string(np.datetime64(d1) + 10))
                if d1 != "9999"
                else s.days > np.datetime_as_string(np.datetime64(d0) + 10)
            )
            for x in meta["member"][d0]:
                if x in s.ix and stock[s.ix[x]]:
                    s.uni[m, s.ix[x]] = True
        s.uni &= ~np.isnan(s.C)
        s.F = s.C.copy()
        for t in range(1, T):
            s.F[t] = np.where(np.isnan(s.F[t]), s.F[t - 1], s.F[t])
        s.R = np.zeros((T, N))
        s.R[1:] = np.nan_to_num(s.C[1:] / s.F[:-1] - 1)
        s.ON = np.zeros((T, N))
        s.ON[1:] = np.nan_to_num(s.O[1:] / s.F[:-1] - 1)
        s.ID = np.nan_to_num(s.C / s.O - 1)
        s.sma = {n: roll_mean(s.C, n) for n in (5, 20, 50, 100, 200)}
        lr = np.where(np.isnan(s.C), np.nan, s.R)
        s.vol = np.sqrt(np.maximum(roll_mean(lr**2, 63) - roll_mean(lr, 63) ** 2, 1e-12) * 252)
        s.vol20 = np.sqrt(np.maximum(roll_mean(lr**2, 20) - roll_mean(lr, 20) ** 2, 1e-12) * 252)
        s.bil = s.R[:, s.ix["BIL"]]
        s.spy = s.ix["SPY"]
        s.T = T
        s.N = N
        s.risk_on = s.C[:, s.spy] > s.sma[200][:, s.spy]


def simulate(m, target, cost=5e-4, maxgross=1.0):
    """target(t)->weights after close t, or None to leave holdings alone. Fills next open."""
    w = np.zeros(m.N)
    out = np.zeros(m.T)
    turn = np.zeros(m.T)
    gross = np.zeros(m.T)
    pend = None
    for t in range(1, m.T):
        g = 1 + (w * m.ON[t]).sum() + (1 - w.sum()) * 0
        w = w * (1 + m.ON[t]) / g
        tr = 0.0
        if pend is not None:
            tgt = np.where(np.isnan(m.O[t]), w, pend)
            tr = np.abs(tgt - w).sum()
            w = tgt
        cash = 1 - w.sum()
        r2 = (w * m.ID[t]).sum() + cash * m.bil[t]
        out[t] = g * (1 + r2 - tr * cost) - 1
        w = w * (1 + m.ID[t]) / (1 + r2)
        # delisted: last price is final, move to cash
        dead = (w != 0) & np.isnan(m.C[t])
        w[dead] = np.where(np.arange(m.N)[dead] >= 0, w[dead], 0)
        if t + 5 < m.T:
            gone = (w != 0) & np.isnan(m.C[t : t + 5]).all(0)
            w[gone] = 0
        turn[t] = tr
        gross[t] = np.abs(w).sum()
        pend = target(t, w)
    return out, turn, gross


def stats(m, r, lo, hi):
    k = (m.days >= lo) & (m.days <= hi)
    x = r[k]
    e = x - m.bil[k]
    b = m.R[k, m.spy]
    W = np.cumprod(1 + x)
    dd = (W / np.maximum.accumulate(np.maximum(W, 1)) - 1).min()
    beta = np.cov(e, b - m.bil[k])[0, 1] / np.var(b - m.bil[k])
    a = e - beta * (b - m.bil[k])
    n = len(x) // 5 * 5
    aw = a[:n].reshape(-1, 5).sum(1)
    return dict(
        cagr=W[-1] ** (252 / len(x)) - 1,
        sharpe=e.mean() / e.std() * 252**0.5,
        dd=dd,
        vol=x.std() * 252**0.5,
        beta=beta,
        alpha=a.mean() * 252,
        t_alpha=aw.mean() / aw.std(ddof=1) * len(aw) ** 0.5,
    )


def line(n, s):
    return f"{n:26} CAGR {s['cagr']:+6.1%} Sharpe {s['sharpe']:+.2f} maxDD {s['dd']:+6.1%} vol {s['vol']:5.1%} beta {s['beta']:+.2f} alpha {s['alpha']:+5.1%} t {s['t_alpha']:+.2f}"
