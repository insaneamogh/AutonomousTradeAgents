"""One and two day trades, long and short, in stocks that need not be at a high.

A signal uses a completed close. Buy at the next open, or at that same close when the name
says "at close" (the desk would trade in the last minutes). 5 bps a side. "Extra" is against
SPY over the same time. t groups trades by week. Choose on 2017-2021 only.
"""

import warnings

import numpy as np
from desk_setups import signals, std
from market import M, roll_mean

warnings.filterwarnings("ignore")


def features(m):
    O, H, L, C, V = m.O, m.H, m.L, m.C, m.V
    prev = np.vstack([np.full(C.shape[1], np.nan), C[:-1]])
    r = C / prev - 1
    spy = r[:, [m.spy]]
    where = (C - L) / np.where(H > L, H - L, np.nan)
    usual = np.vstack([np.full(C.shape[1], np.nan), roll_mean(V, 20)[:-1]])
    surge = V / usual
    vol = std(r, 63) / np.sqrt(252)
    ago = lambda n: np.vstack([np.full((n, C.shape[1]), np.nan), C[:-n]])  # noqa: E731
    r5, r3 = C / ago(5) - 1, C / ago(3) - 1
    mode = signals(m)[2][:, None]
    ok = m.uni & (C > 5)
    ma50, ma200 = m.sma[50], m.sma[200]
    up, dn = C > ma200, C < ma200
    z = (r - spy) / vol
    z5 = (r5 - (C[:, [m.spy]] / ago(5)[:, [m.spy]] - 1)) / (vol * np.sqrt(5))
    gap = O / prev - 1
    nr = (H - L) / C
    tight = nr <= np.nanmin(np.stack([np.vstack([np.full((k, C.shape[1]), np.nan), nr[:-k]]) for k in range(1, 7)]), 0)
    down3 = (r < 0) & (np.vstack([r[:1], r[:-1]]) < 0) & (np.vstack([r[:2], r[:-2]]) < 0)
    d = np.array([str(x) for x in m.days])
    mon = np.array([x[:7] for x in d])
    left = np.array([(mon[t:] == mon[t]).sum() if t + 25 < len(mon) else 9 for t in range(len(mon))])
    turn = np.repeat((left == 2)[:, None], C.shape[1], 1)
    long = {
        "fell 2x its normal move vs market": (ok & (z < -2), -z),
        "same, uptrend only": (ok & (z < -2) & up, -z),
        "same, on heavy volume": (ok & (z < -2) & (surge > 2), -z),
        "same, on normal volume": (ok & (z < -2) & (surge < 1.2), -z),
        "fell 2x over a week": (ok & (z5 < -2), -z5),
        "fell 2x over a week, uptrend": (ok & (z5 < -2) & up, -z5),
        "three down days, uptrend": (ok & down3 & up & (r3 < -0.05), -r3),
        "closed at its low, uptrend": (ok & (where < 0.1) & up & (r < -0.02), -r),
        "gap down 4-15%, closed strong": (ok & (gap < -0.04) & (gap > -0.15) & (where > 0.7), surge),
        "jumped 2x on heavy volume": (ok & (z > 2) & (surge > 2) & (where > 0.7), z),
        "jumped 2x, below its high": (ok & (z > 2) & (surge > 2) & (where > 0.7) & (C < ma50 * 1.1), z),
        "jumped, normal volume": (ok & (z > 2) & (surge < 1.5), z),
        "strong close, up 3%+, uptrend": (ok & (r > 0.03) & (where > 0.9) & up, r),
        "tightest day in 7, uptrend, up": (ok & tight & up & (r > 0), -nr),
        "crossed above 50-day on volume": (ok & (C > ma50) & (prev < np.vstack([ma50[:1], ma50[:-1]])) & (surge > 1.5), surge),
        "last days of the month, uptrend": (ok & turn & up, r5),
        "market panic: SPY fell 1.5%, biggest losers": (ok & (spy < -0.015) & (z < -1), -z),
        "market panic: SPY fell 1.5%, strongest": (ok & (spy < -0.015) & up & (r > 0), z),
    }
    short = {
        "jumped 2x its normal move": (ok & (z > 2), z),
        "jumped 2x, downtrend": (ok & (z > 2) & dn, z),
        "jumped 2x, normal volume": (ok & (z > 2) & (surge < 1.2), z),
        "rose 2x over a week": (ok & (z5 > 2), z5),
        "rose 2x over a week, downtrend": (ok & (z5 > 2) & dn, z5),
        "fell 2x on heavy volume": (ok & (z < -2) & (surge > 2) & (where < 0.3), -z),
        "fell 2x on volume, downtrend": (ok & (z < -2) & (surge > 2) & (where < 0.3) & dn, -z),
        "weak close, falling market": (ok & (mode == 2) & (where < 0.1) & (r < -0.03) & dn, -r),
        "gap up 4%+, closed weak": (ok & (gap > 0.04) & (where < 0.3), surge),
        "three up days, downtrend": (ok & dn & (r3 > 0.05) & (r > 0), r3),
    }
    return {("buy", k): v for k, v in long.items()} | {("short", k): v for k, v in short.items()}


def outcome(m, sig, score, way, hold, at_close, top=3, cost=5e-4):
    T, s = len(m.C), m.spy
    out = []
    for t in range(260, T - hold - 2):
        js = np.where(sig[t])[0]
        js = js[np.argsort(-np.nan_to_num(score[t, js], nan=-1e9))][:top]
        for j in js:
            a = m.C[t, j] if at_close else m.O[t + 1, j]
            b = m.C[t + hold, j]
            if not (a > 0 and b > 0):
                continue
            x = (m.C[t, s] if at_close else m.O[t + 1, s], m.C[t + hold, s])
            g = way * (b / a - 1) - 2 * cost
            out.append((t, g, g - way * (x[1] / x[0] - 1)))
    return np.array(out).reshape(-1, 3)


def measure(m, r, lo, hi):
    y = np.array([int(str(d)[:4]) for d in m.days])[r[:, 0].astype(int)]
    r = r[(y >= lo) & (y <= hi)]
    if len(r) < 60:
        return None
    w = r[:, 0].astype(int) // 5
    by = np.array([r[w == k, 2].mean() for k in np.unique(w)])
    return len(r), 100 * r[:, 1].mean(), 100 * r[:, 2].mean(), by.mean() / (by.std(ddof=1) / len(by) ** 0.5), 100 * (r[:, 1] > 0).mean()


if __name__ == "__main__":
    m = M()
    F = features(m)
    rows = []
    for (side, name), (sig, score) in F.items():
        for hold in (1, 2, 5):
            for at_close in (False, True):
                r = outcome(m, sig, score, 1 if side == "buy" else -1, hold, at_close)
                a, b = measure(m, r, 2017, 2021), measure(m, r, 2022, 2026)
                if a and b:
                    rows.append((a[3], side, name, hold, "close" if at_close else "open", a, b))
    rows.sort(key=lambda x: -x[0])
    print(f"{len(rows)} versions. Positive in 2017-21: {np.mean([r[5][2] > 0 for r in rows]):.0%}; of those, also positive in "
          f"2022-26: {np.mean([r[6][2] > 0 for r in rows if r[5][2] > 0]):.0%}")
    print(f"{'':54}{'2017-21: n  net%  extra%  t  win':34}2022-26")
    fmt = lambda q: f"{q[0]:5}{q[1]:7.2f}{q[2]:7.2f}{q[3]:6.1f}{q[4]:5.0f}"  # noqa: E731
    for t, side, name, hold, at, a, b in rows[:26]:
        print(f"{side:6}{name:38}{hold}d {at:6}{fmt(a)}   {fmt(b)}")
