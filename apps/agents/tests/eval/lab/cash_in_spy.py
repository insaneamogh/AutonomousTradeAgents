"""One-year highs with idle cash held in SPY and 10% always in cash.

    invest   share of the account trades and SPY may use together
    rule     when SPY may be held, by its distance from its 200-day average
"""

import warnings

import numpy as np
from desk_book import build
from market import M, line, simulate, stats

warnings.filterwarnings("ignore")


def run(m, S, leave, invest, rule, band=0.03, slots=15):
    C, spy = m.C, m.spy
    gap = C[:, spy] / m.sma[200][:, spy] - 1
    held = {}
    signal, score = S["high_year"]

    def target(t, w):
        if t < 260:
            return None
        for j in list(held):
            t0, p = held[j]
            if np.isnan(C[t, j]) or leave["high_year"][t, j] or t - t0 >= 20 or C[t, j] <= p * 0.9:
                del held[j]
        new = sorted((j for j in np.where(signal[t])[0] if j not in held), key=lambda j: -score[t, j])
        for j in new[:2]:
            if len(held) < slots:
                held[j] = (t, C[t, j])
        out = np.zeros(m.N)
        for j in held:
            out[j] = w[j] if w[j] > 0 else 0.05
        on = {"never": False, "always": True, "above -2%": gap[t] > -0.02}[rule]
        want = max(0, invest - out.sum()) if on else 0
        out[spy] = w[spy] if want > 0 and abs(w[spy] - want) < band and w[spy] > 0 else want
        return out

    return simulate(m, target)[0]


if __name__ == "__main__":
    m = M()
    S, leave, _ = build(m)
    runs = {"SPY": m.R[:, m.spy]}
    for rule in ("never", "above -2%", "always"):
        runs[f"90%, SPY {rule}"] = run(m, S, leave, 0.9, rule)
    for lo, hi in (("2017-02", "2021-12-31"), ("2022-01", "2026-12-31")):
        print(lo[:4])
        for name, r in runs.items():
            print("  ", line(name, stats(m, r, lo, hi)))
