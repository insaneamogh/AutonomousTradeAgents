from candidates import *

"""Five published strategies from Carm1ne6/quant-strategies, re-implemented from their stated rules."""
np.seterr(all="ignore")
A_ = [m.ix[x] for x in ["SPY", "QQQ", "IWM", "EFA", "EEM", "TLT", "IEF", "GLD", "DBC", "VNQ", "LQD", "HYG"]]
lr = np.nan_to_num(np.log1p(m.R))
start = 780


def scaled(w, t, tv, lev):
    c = np.cov(m.R[t - 251 : t + 1][:, A_].T) * 252
    v = w[A_]
    s = (v @ c @ v) ** 0.5
    return w * min(tv / s, lev / np.abs(v).sum()) if s > 0 else w


def tsmom(t, w):
    x = np.zeros(N)
    for i in A_:
        x[i] = np.sign(F[t, i] / F[t - 252, i] - 1) * 0.4 / m.vol[t, i] / len(A_)
    return scaled(x, t, 0.10, 2)


def century(t, w):
    x = np.zeros(N)
    for i in A_:
        for L in (21, 63, 252):
            x[i] += np.sign(F[t, i] / F[t - L, i] - 1 - (np.prod(1 + m.bil[t - L + 1 : t + 1]) - 1)) / m.vol[t, i] / 3
    return scaled(x, t, 0.10, 2)


G = {"gr": ["SPY", "DBC", "LQD", "HYG"], "gf": ["IEF", "TLT"], "ir": ["DBC", "GLD"], "if": ["SPY", "IEF", "TLT"]}


def allw(t, w):
    x = np.zeros(N)
    R = []
    W = []
    for g in G.values():
        ix = [m.ix[s] for s in g]
        v = 1 / m.R[t - 251 : t + 1][:, ix].std(0)
        v /= v.sum()
        W.append((ix, v))
        R.append(m.R[t - 251 : t + 1][:, ix] @ v)
    c = np.cov(np.array(R))
    b = np.ones(4) / 4
    for _ in range(300):
        rc = b * (c @ b)
        b = b * (rc.mean() / rc) ** 0.5
        b /= b.sum()
    for q, (ix, v) in zip(b, W):
        x[ix] += q * v
    return x


def beta_all(t):
    k = slice(t - 251, t + 1)
    s = m.R[k][:, m.spy]
    X = m.R[k]
    return ((X - X.mean(0)) * (s - s.mean())[:, None]).mean(0) / s.var()


def bab(t, w):
    b = 0.6 * beta_all(t) + 0.4
    ix = np.where(m.uni[t] & ~np.isnan(C[t - 251]))[0]
    r = np.argsort(np.argsort(b[ix])).astype(float)
    z = r - r.mean()
    hi = np.maximum(z, 0)
    lo = np.maximum(-z, 0)
    hi /= hi.sum()
    lo /= lo.sum()
    x = np.zeros(N)
    x[ix] = lo / (lo @ b[ix]) - hi / (hi @ b[ix])
    return x / max(1, np.abs(x).sum() / 2)


st = {}


def statarb(t, w):
    if t < start:
        return None
    ix = np.where(m.uni[t] & ~np.isnan(C[t - 59]))[0]
    X = m.R[t - 59 : t + 1][:, ix]
    s = m.R[t - 59 : t + 1][:, m.spy]
    b = ((X - X.mean(0)) * (s - s.mean())[:, None]).mean(0) / s.var()
    e = X - X.mean(0) - (s - s.mean())[:, None] * b
    Y = np.cumsum(e, 0)
    x0, y = Y[:-1], Y[1:]
    B = ((x0 - x0.mean(0)) * (y - y.mean(0))).sum(0) / ((x0 - x0.mean(0)) ** 2).sum(0)
    a = y.mean(0) - B * x0.mean(0)
    z = y - a - B * x0
    ok = (B > 0) & (B < 0.9672)
    mu = a / (1 - B)
    sg = np.sqrt(z.var(0) / (1 - B**2))
    S = (Y[-1] - (mu - np.nanmean(mu[ok]))) / sg
    new = {}
    for j, i in enumerate(ix):
        p = st.get(i, 0)
        if ok[j]:
            if p == 0:
                p = 1 if S[j] < -1.25 else -1 if S[j] > 1.25 else 0
            elif p == 1 and S[j] > -0.5:
                p = 0
            elif p == -1 and S[j] < 0.75:
                p = 0
        if p:
            new[i] = (p, b[j])
    st.clear()
    st.update({i: p for i, (p, _) in new.items()})
    x = np.zeros(N)
    n = max(60, len(new))
    for i, (p, bb) in new.items():
        x[i] += p / n
        x[m.spy] -= p * bb / n
    return x


P = {
    "AQR 12m trend": monthly(tsmom, 21, start),
    "AQR century trend": monthly(century, 21, start),
    "All Weather": monthly(allw, 21, start),
    "betting against beta": monthly(bab, 21, start),
    "stat arb": statarb,
}
W1, W2 = ("2019-03-01", "2021-12-31"), ("2022-01-03", "2026-12-18")
for w_ in (W1, W2):
    print(w_[0][:4], line("SPY", stats(m, m.R[:, m.spy], *w_)))
for n, f in P.items():
    r, tr, g = simulate(m, f)
    for w_ in (W1, W2):
        q = (m.days >= w_[0]) & (m.days <= w_[1])
        print(w_[0][:4], line(n, stats(m, r, *w_)), f"turn {tr[q].sum() / q.sum() * 252:.0f}x")
    print("  all", line("", stats(m, r, W1[0], W2[1])), flush=True)
