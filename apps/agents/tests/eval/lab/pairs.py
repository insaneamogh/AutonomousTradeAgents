"""Gatev pairs from Carm1ne6/quant-strategies, on this lab's 300-stock universe.

Form on 12 months, trade 6. Closest pairs by normalised price. Open past 2 formation standard
deviations, long the lagging stock and short the leader, one day late. Close at the crossing.
5 bps a side a leg, 1% a year to borrow.
"""

import numpy as np
from market import M


def run(m, pairs=20, z=2.0, stop=None):
    T = len(m.C)
    P = m.F
    book = np.zeros(T)
    trades = []
    for t0 in range(252, T - 126, 126):
        js = np.where(m.uni[t0] & ~np.isnan(m.C[t0 - 252 : t0 + 1]).any(0))[0]
        X = P[t0 - 252 : t0 + 1, js] / P[t0 - 252, js]
        sq = (X * X).sum(0)
        D = sq[:, None] + sq[None] - 2 * X.T @ X
        D[np.tril_indices(len(js))] = np.inf
        best = np.dstack(np.unravel_index(np.argsort(D, axis=None)[:pairs], D.shape))[0]
        end = min(t0 + 126, T - 2)
        for a, b in best:
            sd = (X[:, a] - X[:, b]).std()
            A, B = P[t0 : end + 1, js[a]] / P[t0 - 252, js[a]], P[t0 : end + 1, js[b]] / P[t0 - 252, js[b]]
            s = (A - B) / sd
            side = 0
            for k in range(1, len(s) - 1):
                if side:
                    r = side * (m.R[t0 + k, js[a]] - m.R[t0 + k, js[b]]) - 0.01 / 252
                    book[t0 + k] += r / pairs
                    gain += r
                    if s[k] * side >= 0 or k == len(s) - 2 or (stop and gain < -stop):
                        book[t0 + k] -= 0.001 / pairs
                        trades.append((t0 + start, gain - 0.002, k - start))
                        side = 0
                        k_block = k
                elif abs(s[k - 1]) > z:
                    side, start, gain = -int(np.sign(s[k - 1])), k, 0.0
                    book[t0 + k] -= 0.001 / pairs
    return book, np.array(trades)


if __name__ == "__main__":
    m = M()
    y = np.array([int(str(d)[:4]) for d in m.days])
    for n, z, stop in ((20, 2.0, None), (20, 2.0, 0.08), (20, 3.0, None), (5, 2.0, None), (50, 2.0, None)):
        r, tr = run(m, n, z, stop)
        for lo, hi in ((2017, 2021), (2022, 2026)):
            k = (y >= lo) & (y <= hi)
            q = tr[(y[tr[:, 0].astype(int)] >= lo) & (y[tr[:, 0].astype(int)] <= hi)]
            print(f"{n} pairs, {z} sd, stop {stop}: {lo}-{hi} {252 * r[k].mean():+.1%} a year, Sharpe "
                  f"{r[k].mean() / r[k].std() * 252**0.5:+.2f}; {len(q)} trades, {100 * q[:, 1].mean():+.2f}% each, "
                  f"{100 * (q[:, 1] > 0).mean():.0f}% won, {q[:, 2].mean():.0f} days")
