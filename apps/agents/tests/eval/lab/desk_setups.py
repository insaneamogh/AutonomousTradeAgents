"""What each desk setup did over ten years, with the desk's own entry and exit rules.

Enter at the next open, 5 bps a side. Leave on the stop, the setup's own exit rule, or the
time limit. "Extra" is the return minus SPY over the same days (plus SPY for a bearish
setup). t groups trades by entry month, since trades from one month are not independent.
Options are priced with Black-Scholes at 1.1x the stock's 63-day volatility, paying 2% of
the premium each way.
"""

import numpy as np
from market import M, roll_mean

HOLD = dict(dip=(5, 8), gap_run=(15, 8), breakout=(20, 10), leader=(60, 15), steady=(60, 15), breakdown=(10, 8))


def ncdf(x):
    from math import sqrt

    z = np.abs(x) / sqrt(2)
    t = 1 / (1 + 0.3275911 * z)
    e = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * np.exp(-z * z)
    return np.where(x >= 0, 0.5 * (1 + e), 0.5 * (1 - e))


def option(s, k, days, vol, call):
    t = np.maximum(days, 0.01) / 365
    d1 = (np.log(s / k) + (0.04 + vol * vol / 2) * t) / (vol * np.sqrt(t))
    d2 = d1 - vol * np.sqrt(t)
    c = s * ncdf(d1) - k * np.exp(-0.04 * t) * ncdf(d2)
    return c if call else c - s + k * np.exp(-0.04 * t)


def std(x, n):
    a, b = roll_mean(x, n), roll_mean(x * x, n)
    return np.sqrt(np.maximum(b - a * a, 0)) * np.sqrt(252)


def signals(m):
    O, H, L, C, V = m.O, m.H, m.L, m.C, m.V
    prev = np.vstack([np.full(C.shape[1], np.nan), C[:-1]])
    r = C / prev - 1
    ma = {n: roll_mean(C, n) for n in (5, 20, 50, 100, 200)}
    up, dn = np.maximum(C - prev, 0), np.maximum(prev - C, 0)
    au, ad = np.zeros_like(C), np.zeros_like(C)
    for t in range(1, len(C)):
        au[t] = np.nan_to_num(au[t - 1]) / 2 + np.nan_to_num(up[t]) / 2
        ad[t] = np.nan_to_num(ad[t - 1]) / 2 + np.nan_to_num(dn[t]) / 2
    rsi = 100 - 100 / (1 + au / np.maximum(ad, 1e-9))
    where = (C - L) / np.where(H > L, H - L, np.nan)
    year = np.full_like(C, np.nan)
    year[252:] = C[231:-21] / C[:-252] - 1
    vol63 = std(r, 63)
    usual = np.vstack([np.full(C.shape[1], np.nan), roll_mean(V, 20)[:-1]])
    surge = V / usual
    high55 = np.full_like(C, np.nan)
    for t in range(56, len(C)):
        high55[t] = H[t - 55 : t].max(0)
    s = m.ix["SPY"]
    gap = C[:, s] / ma[200][:, s] - 1
    svol = std(r[:, [s]], 20)[:, 0]
    mode = np.where(gap < -0.02, 2, np.where((gap <= 0.02) | (svol >= 0.25), 1, 0))
    ok = m.uni & (C > 5) & ~np.isnan(year)
    live = ok & (mode < 2)[:, None]
    ma50old = np.vstack([np.full((10, C.shape[1]), np.nan), ma[50][:-10]])
    g = O / prev - 1
    month = np.full_like(C, np.nan)
    month[21:] = C[21:] / C[:-21] - 1
    S = {
        "dip": (live & (C > ma[200]) & (C > 15) & (rsi < 10) & (where < 0.2), 10 - rsi),
        "leader": (live & (C > ma[100]) & (year > 0), year / vol63),
        "steady": (live & (C > ma[200]) & (year > 0) & (vol63 > 0.08), -vol63),
        "breakout": (live & (C > high55) & (surge > 1.5) & (C > ma[200]), surge),
        "gap_run": (live & (g >= 0.04) & (g <= 0.15) & (surge > 2.5) & (where > 0.65) & (C > O) & (C > ma[50]), surge),
        "breakdown": (ok & (mode > 0)[:, None] & (C < ma[20]) & (ma[20] < ma[50]) & (ma[50] < ma[200]) & (ma[50] < ma50old), -month),
    }
    leave = {
        "dip": C > ma[5], "gap_run": np.zeros_like(ok), "breakout": C < ma[50], "leader": C < ma[100],
        "steady": C < ma[200], "breakdown": C > ma[20],
    }
    return S, leave, mode, vol63


def trades(m, kind, S, leave, vol63, top=2):
    """The best `top` of each day, which is about what the desk's list reaches."""
    sig, score = S[kind]
    hold, stop = HOLD[kind]
    short = kind == "breakdown"
    T = len(m.C)
    out = []
    busy = {}
    for t in range(260, T - hold - 2):
        js = np.where(sig[t])[0]
        js = js[np.argsort(-np.nan_to_num(score[t, js], nan=-1e9))]
        n = 0
        for j in js:
            if n >= top:
                break
            if busy.get(j, -1) >= t:
                continue
            p = m.O[t + 1, j]
            if not p > 0:
                continue
            n += 1
            x = None
            for u in range(t + 1, t + 1 + hold):
                if np.isnan(m.C[u, j]):
                    x, e = m.C[u - 1, j], u
                    break
                if not short and m.L[u, j] <= p * (1 - stop / 100):
                    x, e = min(m.O[u, j] if u > t + 1 else p, p * (1 - stop / 100)), u
                    break
                if short and m.H[u, j] >= p * (1 + stop / 100):
                    x, e = max(m.O[u, j] if u > t + 1 else p, p * (1 + stop / 100)), u
                    break
                if leave[kind][u, j] and not np.isnan(m.O[u + 1, j]):
                    x, e = m.O[u + 1, j], u + 1
                    break
            if x is None:
                x, e = m.C[t + hold, j], t + hold
            busy[j] = e
            s = m.ix["SPY"]
            g = (x / p - 1) * (-1 if short else 1) - 0.001
            b = (m.C[e, s] / m.O[t + 1, s] - 1) * (-1 if short else 1)
            out.append((t, g, g - b, e - t, vol63[t, j], x / p))
    return np.array(out)


def line(name, r, months):
    if len(r) < 30:
        return
    x = r[:, 2]
    by = [x[months == k].mean() for k in np.unique(months)]
    t = np.mean(by) / (np.std(by, ddof=1) / np.sqrt(len(by)))
    print(f"{name:26}{len(r):6}{100 * r[:, 1].mean():8.2f}{100 * x.mean():8.2f}{t:7.1f}{100 * (r[:, 1] > 0).mean():7.0f}{r[:, 3].mean():7.1f}")


def main():
    m = M()
    S, leave, mode, vol63 = signals(m)
    yr = np.array([int(str(d)[:4]) for d in m.days])
    mon = np.array([str(d)[:7] for d in m.days])
    print(f"{'setup':26}{'n':>6}{'net %':>8}{'extra %':>8}{'t':>7}{'win %':>7}{'days':>7}")
    for kind in HOLD:
        r = trades(m, kind, S, leave, vol63)
        d = r[:, 0].astype(int)
        for lo, hi in ((2017, 2021), (2022, 2026)):
            k = (yr[d] >= lo) & (yr[d] <= hi)
            line(f"{kind} {lo}-{hi}", r[k], mon[d][k])
            for q, w in enumerate(("rising", "choppy", "falling")):
                kk = k & (mode[d] == q)
                line(f"  {w}", r[kk], mon[d][kk])
        if kind in ("leader", "steady"):
            continue  # held longer than the options below last
        call = kind != "breakdown"
        v = np.clip(r[:, 4] * 1.1, 0.12, 2)
        held = r[:, 3] * 1.45
        for days, money in ((30, 1.0), (30, 1.05), (60, 1.0), (90, 0.92)):
            strike = money if call else 2 - money
            a = option(np.ones(len(r)), strike, days, v, call) * 1.02
            z = option(r[:, 5], strike, np.maximum(days - held, 0.01), v, call) * 0.98
            print(f"    {'call' if call else 'put'} {days}d strike {strike:.2f}: mean {100 * (z / a - 1).mean():6.1f}%  median {100 * np.median(z / a - 1):6.1f}%  win {100 * (z > a).mean():3.0f}%")


if __name__ == "__main__":
    main()
