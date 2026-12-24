"""The desk's "strong move today" over ten years, bought when it is found, not at the close.

Rules and mark fixed 2026-12-25 before the results were seen. A stock crosses +2.5% for the
first time today, from an open below that, over its open, its 50-day average and $5, on a day
SPY opened up. The crossing is the day's high so far, so "near the top of its range" holds.
Buy there. Leave as the live scorecard does: five sessions, a close 8% down, or 16% down at
any time from the next day. 5 bps a side. "Extra" is against SPY over the same time. The time
of day is unknown, so SPY is taken midway between that day's open and close; its open and
close are shown too. t groups trades by week.

Mark: extra above zero in 2017-21 and in 2022-26, and t of 2 or more over both.
Daily bars cannot show the order inside a day, and days that opened up 2.5% are left out.
"""

import sys

import numpy as np

HOLD, STOP, FAR, COST = 5, 0.08, 0.16, 5e-4


def trades(O, H, L, C, ma50, usable, spy, trigger=1.025, spy_up=True):
    """Rows of day, gain, then extra with SPY bought midway, at the open and at the close."""
    out = []
    for t in range(1, len(C) - HOLD):
        if spy_up and not O[t, spy] > C[t - 1, spy]:
            continue
        price = C[t - 1] * trigger
        hit = usable[t - 1] & (O[t] < price) & (H[t] >= price) & (price > ma50[t - 1]) & (np.minimum(O[t], L[t]) > 5)
        for j in np.where(hit)[0]:
            paid = price[j]
            end, sold = None, None
            for i in range(t, t + HOLD + 1):
                if not C[i, j] > 0:
                    break  # Stopped trading: the last price is what was left.
                end, sold = i, C[i, j]
                if i > t and L[i, j] <= paid * (1 - FAR):
                    sold = min(O[i, j], paid * (1 - FAR))
                    break
                if C[i, j] <= paid * (1 - STOP):
                    break
            if end is None:
                continue
            gain = sold / paid - 1 - 2 * COST
            starts = ((O[t, spy] + C[t, spy]) / 2, O[t, spy], C[t, spy])
            out.append((t, gain, *(gain - (C[end, spy] / s - 1) for s in starts)))
    return np.array(out).reshape(-1, 5)


def tstat(rows, col):
    week = rows[:, 0].astype(int) // 5
    by = np.array([rows[week == w, col].mean() for w in np.unique(week)])
    return by.mean() / (by.std(ddof=1) / len(by) ** 0.5)


def main():
    from market import M

    m = M()
    year = np.array([int(str(d)[:4]) for d in m.days])
    average = m.sma[200][:, m.spy]
    away = m.C[:, m.spy] / average - 1
    args = (m.O, m.H, m.L, m.C, m.sma[50], m.uni, m.spy)

    def show(name, r):
        if len(r) > 50:
            print(f"{name:34}{len(r):7}{100 * r[:, 1].mean():8.2f}{100 * r[:, 2].mean():8.2f}{tstat(r, 2):6.1f}"
                  f"{100 * r[:, 3].mean():8.2f}{100 * r[:, 4].mean():8.2f}{100 * (r[:, 1] > 0).mean():6.0f}")

    print(f"{'':34}{'trades':>7}{'net%':>8}{'extra%':>8}{'t':>6}{'vs open':>8}{'vs close':>8}{'win':>6}")
    r = trades(*args)
    y = year[r[:, 0].astype(int)]
    show("2017-21", r[(y >= 2017) & (y <= 2021)])
    show("2022-26", r[y >= 2022])
    r, y = r[y >= 2017], y[y >= 2017]
    show("both", r)
    before = away[r[:, 0].astype(int) - 1]
    show("  rising (over 2% above)", r[before > 0.02])
    show("  choppy", r[abs(before) <= 0.02])
    show("  falling", r[before < -0.02])
    days, per = np.unique(r[:, 0], return_counts=True)
    n = dict(zip(days, per, strict=True))
    crowd = np.array([n[t] for t in r[:, 0]])
    print(f"Found a day: median {np.median(per):.0f}, one day in ten over {np.quantile(per, 0.9):.0f}")
    for lo, hi in ((1, 5), (6, 20), (21, 60), (61, 999)):
        show(f"  on days with {lo} to {hi}", r[(crowd >= lo) & (crowd <= hi)])
    for trigger in (1.03, 1.04):
        x = trades(*args, trigger=trigger)
        show(f"trigger +{100 * trigger - 100:.0f}%", x[year[x[:, 0].astype(int)] >= 2017])
    x = trades(*args, spy_up=False)
    show("any SPY open", x[year[x[:, 0].astype(int)] >= 2017])
    # What a limit buys: k trades a day, drawn at random, averaged into one day's result.
    rng = np.random.default_rng(0)
    groups = [r[r[:, 0] == t, 1] for t in days if n[t] >= 8]
    for k in (1, 2, 3, 4, 8):
        d = np.array([rng.choice(g, k, replace=False).mean() for g in groups])
        print(f"{k} a day: spread of the day's average {100 * d.std():.1f}%, worst one in twenty {100 * np.quantile(d, 0.05):.1f}%")
    return 0


if __name__ == "__main__":
    sys.exit(main())
