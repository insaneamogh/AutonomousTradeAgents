from candidates import *

"""The form the live engine can run. Every knob here is chosen on 2017-2021 only."""


class Core:
    """Steady-trend stocks + trend-following ETFs, equal slots, checked every `k` sessions.
    Buy rank<=n. Keep until rank>keep, a close under the 200-day average, or regime off."""

    def __init__(s, n=15, keep=30, slot=0.05, etfs=True, k=5, stop=None, regime=True, off=0, eslot=None):
        s.__dict__.update(locals())
        s.h = {}
        s.lastw = None

    def __call__(s, t, w):
        for i in [i for i in s.h if w[i] <= 0 and s.h[i][1] < t]:
            del s.h[i]
        cut = []
        if s.stop:
            cut = [i for i, (p, t0) in s.h.items() if t > t0 and np.isfinite(C[t, i]) and C[t, i] < p * (1 - s.stop)]
        due = t >= 253 and (t - 253 - s.off) % s.k == 0
        if not due and not cut:
            return None
        x = w.copy()
        out = set(cut)
        if due:
            r = F[t - 21] / F[t - 252] - 1
            ok = m.uni[t] & (C[t] > m.sma[200][t]) & (r > 0) & np.isfinite(m.vol[t]) & (m.vol[t] > 0.08)
            ix = np.where(ok)[0]
            ix = ix[np.argsort(m.vol[t][ix])]
            on = m.risk_on[t] or not s.regime
            rank = {i: q for q, i in enumerate(ix)}
            out |= {i for i in s.h if i not in E_ and (not on or rank.get(i, 9999) >= s.keep)}
            if s.etfs:
                out |= {i for i in s.h if i in E_ and C[t, i] <= m.sma[200][t, i]}
        for i in out:
            x[i] = 0
            s.h.pop(i, None)
        if due:
            if on:
                room = s.n - sum(i not in E_ for i in s.h)
                for i in [i for i in ix[: s.n] if i not in s.h and i not in out][: max(0, room)]:
                    s.h[i] = (C[t, i], t)
                    x[i] = s.slot
            if s.etfs:
                for i in E_:
                    if i not in s.h and C[t, i] > m.sma[200][t, i]:
                        s.h[i] = (C[t, i], t)
                        x[i] = s.eslot or s.slot
        g = x.sum()
        return x / max(1, g)


V = {
    "stocks 15x5": dict(etfs=False),
    "stocks 15x5 stop15": dict(etfs=False, stop=0.15),
    "stocks 15x5 stop8": dict(etfs=False, stop=0.08),
    "stocks 15x5 no regime": dict(etfs=False, regime=False),
    "stocks15+ETF10 x4": dict(slot=0.04),
    "stocks15+ETF10 x4 stop15": dict(slot=0.04, stop=0.15),
    "stocks15+ETF10 x4 keep45": dict(slot=0.04, stop=0.15, keep=45),
    "stocks15+ETF10 x4 daily": dict(slot=0.04, stop=0.15, k=1),
    "stocks15+ETF10 x4 monthly": dict(slot=0.04, stop=0.15, k=21),
}
if __name__ == "__main__":
    np.seterr(all="ignore")
    lo, hi = "2017-01-10", "2021-12-31"
    print(line("SPY", stats(m, m.R[:, m.spy], lo, hi)))
    for n, k in V.items():
        r, tr, g = simulate(m, Core(**k))
        q = (m.days >= lo) & (m.days <= hi)
        print(line(n, stats(m, r, lo, hi)), f"gross {g[q].mean():.0%} turn {tr[q].sum() / 5:.1f}x", flush=True)
