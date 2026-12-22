from market import *

"""Nine candidates, fixed before the data was seen. Selection 2017-01..2021-12 by Sharpe.
The pick is the equal-weight blend of the top three. Only that blend is run on the holdout
(2022-01..2026-12), once, and must show Sharpe above SPY's and positive alpha there."""
m = M()
T, N = m.T, m.N
F, C = m.F, m.C
rng = np.where(m.H > m.L, (C - m.L) / np.maximum(m.H - m.L, 1e-9), np.nan)
d = np.zeros((T, N))
d[1:] = np.nan_to_num(C[1:] - F[:-1])
up = np.maximum(d, 0)
dn = np.maximum(-d, 0)
rs = np.zeros((T, N))
au = np.zeros(N)
ad = np.zeros(N)
for t in range(T):
    au = (au + up[t]) / 2
    ad = (ad + dn[t]) / 2
    rs[t] = 100 * au / np.maximum(au + ad, 1e-12)
v20 = roll_mean(np.nan_to_num(m.V), 20)
E_ = [m.ix[x] for x in ETF]


def invvol(ix, vol, cap, tot=1.0):
    w = np.zeros(N)
    if len(ix) == 0:
        return w
    x = 1 / vol[ix]
    x = x / x.sum() * tot
    w[ix] = np.minimum(x, cap)
    return w


def monthly(f, k=21, start=253):
    return lambda t, w: f(t, w) if t >= start and (t - start) % k == 0 else None


def mom(regime):
    def f(t, w):
        if regime and not m.risk_on[t]:
            return np.zeros(N)
        s = (F[t - 21] / F[t - 252] - 1) / m.vol[t]
        ok = m.uni[t] & (C[t] > m.sma[100][t]) & np.isfinite(s)
        ix = np.where(ok)[0]
        ix = ix[np.argsort(-s[ix])][:25]
        return invvol(ix, m.vol[t], 0.08)

    return monthly(f)


def lowvol(t, w):
    if not m.risk_on[t]:
        return np.zeros(N)
    r = F[t - 21] / F[t - 252] - 1
    ok = m.uni[t] & (C[t] > m.sma[200][t]) & (r > 0) & np.isfinite(m.vol[t]) & (m.vol[t] > 0.08)
    ix = np.where(ok)[0]
    ix = ix[np.argsort(m.vol[t][ix])][:25]
    return invvol(ix, m.vol[t], 0.08)


def trend(t, w):
    w = np.zeros(N)
    for i in E_:
        if C[t, i] > m.sma[200][t, i]:
            w[i] = min(0.25, 0.012 / m.vol[t, i] * 10 / 10 * 1.0 * 1.0) if False else min(0.25, 0.10 * 0.15 / m.vol[t, i])
    return w / max(1, w.sum())


def etfmom(t, w):
    r = np.array([F[t - 21, i] / F[t - 252, i] - 1 for i in E_])
    b = np.prod(1 + m.bil[t - 251 : t + 1]) - 1
    w = np.zeros(N)
    for j in np.argsort(-r)[:3]:
        if r[j] > b:
            w[E_[j]] = 1 / 3
    return w


def spyvt(t, w):
    x = np.zeros(N)
    x[m.spy] = min(1, 0.12 / m.vol20[t, m.spy]) if m.risk_on[t] else 0
    return x


class Slots:
    def __init__(s, entry, exit, maxh, n=12):
        s.e, s.x, s.h, s.n, s.o = entry, exit, maxh, n, {}

    def __call__(s, t, w):
        if t < 253:
            return None
        out = {i for i, t0 in s.o.items() if s.x(t, i, t0) or t - t0 >= s.h}
        for i in out:
            del s.o[i]
        if len(s.o) < s.n:
            sc = s.e(t)
            ix = [i for i in np.argsort(-sc) if np.isfinite(sc[i]) and sc[i] > 0 and i not in s.o][: s.n - len(s.o)]
            for i in ix:
                s.o[i] = t
        elif not out:
            return None
        x = w.copy() * 0
        for i, t0 in s.o.items():
            x[i] = w[i] if w[i] > 0 else 1 / s.n
        return x / max(1, x.sum())


def pb_e(t):
    ok = m.uni[t] & (C[t] > m.sma[200][t]) & (rs[t] < 10) & (rng[t] < 0.2) & (C[t] > 15) & m.risk_on[t]
    return np.where(ok, 10.01 - rs[t], -1)


pb = Slots(pb_e, lambda t, i, t0: C[t, i] > m.sma[5][t, i] or rng[t, i] > 0.8 or not np.isfinite(C[t, i]), 7)


def gp_e(t):
    g = m.O[t] / F[t - 1] - 1
    su = np.nan_to_num(m.V[t]) / np.maximum(v20[t - 1], 1)
    ok = m.uni[t] & (g > 0.04) & (g < 0.15) & (su > 2.5) & (rng[t] > 0.65) & (C[t] > m.O[t]) & (C[t] > m.sma[50][t])
    return np.where(ok, su, -1)


gp = Slots(gp_e, lambda t, i, t0: not np.isfinite(C[t, i]) or C[t, i] < m.L[t0, i], 20)
CAND = {
    "momentum_regime": mom(True),
    "momentum_always": mom(False),
    "lowvol_trend": monthly(lowvol),
    "etf_trend": monthly(trend),
    "etf_momentum": monthly(etfmom),
    "spy_voltarget": monthly(spyvt, 5),
    "pullback": pb,
    "gap_drift": gp,
}


def ew(t, w):
    u = m.uni[t]
    return u / max(1, u.sum())


if __name__ == "__main__":
    np.seterr(all="ignore")
    import time

    R = {}
    lo, hi = "2017-01-10", "2021-12-31"
    print("days", m.days[0], m.days[-1], "universe/day", m.uni[300:].sum(1).mean().round(), "symbols", N)
    print(line("SPY", stats(m, m.R[:, m.spy], lo, hi)))
    for n, f in {**CAND, "EW universe (control)": monthly(ew)}.items():
        r, tr, g = simulate(m, f)
        R[n] = r
        k = (m.days >= lo) & (m.days <= hi)
        print(line(n, stats(m, r, lo, hi)), f"gross {g[k].mean():.0%} turnover {tr[k].sum() / 5:.1f}x/yr", flush=True)
