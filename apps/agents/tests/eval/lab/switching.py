from candidates import *

"""Aggressive, regime-switching book. Rules written 2026-12-22 before any result.

RISING  (SPY above 200-day, calm):   momentum leaders, long hold; dips in strong stocks, short hold
CHOPPY  (SPY above 200-day, stormy): fewer leaders, more dip buying
FALLING (SPY below 200-day):         no momentum longs; optional short SPY; best rising ETFs
                                     (bonds, gold, commodities, foreign); panic-bounce buys of QQQ
Checked daily, so there is no start day to be lucky with. Fills next open. No borrowing (gross<=1).
"""
np.seterr(all="ignore")
HEDGE = [m.ix[x] for x in ("TLT", "IEF", "GLD", "DBC", "EFA", "EEM")]
QQQ = m.ix["QQQ"]


class Dyn:
    def __init__(s, n=10, keep=30, mslot=0.08, dips=4, dslot=0.05, short=0.0, storm=0.25, bounce=0.3, hedge=3, hslot=0.2, sel="raw", stop=0.20):
        s.__dict__.update(locals())
        s.mo = {}
        s.di = {}
        s.he = set()
        s.bo = None
        s.mode = []

    def __call__(s, t, w):
        if t < 253:
            s.mode.append(-1)
            return None
        up = m.risk_on[t]
        calm = m.vol20[t, m.spy] < s.storm
        md = 0 if up and calm else 1 if up else 2
        s.mode.append(md)
        r = F[t - 21] / F[t - 252] - 1
        sc = r if s.sel == "raw" else r / m.vol[t]
        ok = m.uni[t] & (C[t] > m.sma[100][t]) & (r > 0) & np.isfinite(sc)
        ix = np.where(ok)[0]
        ix = ix[np.argsort(-sc[ix])]
        rank = {i: q for q, i in enumerate(ix)}
        n = s.n if md == 0 else s.n // 2 if md == 1 else 0
        for i in list(s.mo):
            if md == 2 or rank.get(i, 9999) >= s.keep or not np.isfinite(C[t, i]) or C[t, i] < s.mo[i] * (1 - s.stop):
                del s.mo[i]
        while len(s.mo) > max(n, 0) and md == 1:
            del s.mo[max(s.mo, key=lambda i: rank.get(i, 9999))]
        for i in ix[:n]:
            if len(s.mo) >= n:
                break
            if i not in s.mo and i not in s.di:
                s.mo[i] = C[t, i]
        nd = 0 if md == 2 else s.dips if md == 0 else s.dips * 2
        for i, t0 in list(s.di.items()):
            if md == 2 or t - t0 >= 7 or not np.isfinite(C[t, i]) or C[t, i] > m.sma[5][t, i]:
                del s.di[i]
        if nd:
            e = pb_e(t)
            for i in np.argsort(-e)[:20]:
                if len(s.di) >= nd or not e[i] > 0:
                    break
                if i not in s.di and i not in s.mo:
                    s.di[i] = t
        x = np.zeros(N)
        for i in s.mo:
            x[i] += w[i] if w[i] > 0.5 * s.mslot else s.mslot
        for i in s.di:
            x[i] += w[i] if w[i] > 0 else s.dslot
        if md == 2:
            q = [(F[t, i] / F[t - 63, i] - 1, i) for i in HEDGE if C[t, i] > m.sma[100][t, i]]
            top = {i for g, i in sorted(q, reverse=True)[: s.hedge + 1] if g > 0}
            s.he = {i for i in s.he if i in top}
            for g, i in sorted(q, reverse=True)[: s.hedge]:
                if g > 0 and len(s.he) < s.hedge:
                    s.he.add(i)
            for i in s.he:
                x[i] += w[i] if w[i] > 0 else s.hslot
            if s.bo is not None and (C[t, QQQ] > m.sma[5][t, QQQ] or t - s.bo >= 5):
                s.bo = None
            if s.bounce and s.bo is None and rs[t, QQQ] < 5:
                s.bo = t
            if s.bo is not None:
                x[QQQ] += s.bounce
            if s.short and C[t, m.spy] < m.sma[50][t, m.spy] and s.bo is None:
                x[m.spy] -= s.short
        else:
            s.he = set()
            s.bo = None
        g = np.abs(x).sum()
        return x / max(1, g)


V = {
    "base": {},
    "risk-adjusted leaders": dict(sel="adj"),
    "short SPY 40% in falls": dict(short=0.4),
    "short SPY 80% in falls": dict(short=0.8),
    "no dips, 12 leaders": dict(dips=0, n=12),
    "concentrated 6x15%": dict(n=6, mslot=0.15, keep=20),
    "more dips 8": dict(dips=8, n=7),
    "no bounce": dict(bounce=0),
    "adj + short40": dict(sel="adj", short=0.4),
}


def go(k, lo, hi):
    d = Dyn(**k)
    r, tr, g = simulate(m, d)
    q = (m.days >= lo) & (m.days <= hi)
    return r, stats(m, r, lo, hi), g[q].mean(), tr[q].sum() / q.sum() * 252, np.array([-1] + d.mode)


if __name__ == "__main__":
    lo, hi = "2017-01-10", "2021-12-31"
    print(line("SPY", stats(m, m.R[:, m.spy], lo, hi)))
    print(line("QQQ", stats(m, m.R[:, QQQ], lo, hi)))
    for n, k in V.items():
        r, s, g, tn, _ = go(k, lo, hi)
        print(line(n, s), f"gross {g:.0%} turn {tn:.0f}x", flush=True)
