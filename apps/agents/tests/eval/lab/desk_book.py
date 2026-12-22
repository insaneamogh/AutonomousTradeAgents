"""The desk as one account: an index core plus rule-picked setups, against SPY.

The agent is replaced by "take the best-scored setups", so this is what the scanner earns
without any judgement. Weights are caps already in force (5% a trade, 15 trades) plus a
core that holds what is left. Fills next open, 5 bps a side.
"""

import warnings

import numpy as np
from desk_setups import signals
from market import M, line, roll_mean, simulate, stats

warnings.filterwarnings("ignore")
MACRO = ("TLT", "IEF", "GLD", "DBC", "EFA", "EEM", "VNQ")


def build(m):
    S, leave, mode, vol63 = signals(m)
    C, H = m.C, m.H
    hi = np.full_like(C, np.nan)
    for t in range(253, len(C)):
        hi[t] = H[t - 252 : t].max(0)
    half = np.full_like(C, np.nan)
    half[126:] = C[126:] / C[:-126] - 1
    S["high_year"] = (S["breakout"][0] & (C > hi), S["breakout"][1])
    year = S["leader"][1] * vol63
    S["leader_high"] = (S["leader"][0] & (C > 0.95 * hi) & (year > 0.3), half)
    S["none"] = (np.zeros_like(S["dip"][0]), half)
    leave["high_year"] = C < m.sma[50]
    leave["leader_high"] = C < m.sma[100]
    return S, leave, mode


RULE = dict(high_year=(20, 10), gap_run=(15, 8), leader_high=(60, 25), dip=(5, 8), breakout=(20, 10), leader=(60, 15), steady=(60, 15))


def book(m, S, leave, mode, kinds, core="QQQ", core_max=1.0, slots=15, size=0.05, macro=True):
    held = {}
    C = m.C
    c = m.ix[core] if core else None
    mac = [m.ix[x] for x in MACRO]
    ma100 = roll_mean(C, 100)

    def target(t, w):
        if t < 260:
            return None
        for j in list(held):
            k, t0, p = held[j]
            if np.isnan(C[t, j]) or leave[k][t, j] or t - t0 >= RULE[k][0] or C[t, j] <= p * (1 - RULE[k][1] / 100):
                del held[j]
        for k in kinds:
            sig, score = S[k]
            js = [j for j in np.where(sig[t])[0] if j not in held]
            js.sort(key=lambda j: -np.nan_to_num(score[t, j], nan=-1e9))
            for j in js[:2]:
                if len(held) < slots:
                    held[j] = (k, t, C[t, j])
        out = np.zeros(m.N)
        for j in held:
            out[j] = w[j] if w[j] > 0 else size
        room = max(0.0, 1.0 - out.sum())
        if mode[t] < 2:
            if c is not None:
                want = min(core_max, room)
                out[c] = w[c] if abs(w[c] - want) < 0.05 and w[c] > 0 else want
        elif macro:
            up = sorted((j for j in mac if C[t, j] > ma100[t, j] and C[t, j] > C[t - 63, j]), key=lambda j: C[t - 63, j] / C[t, j])[:3]
            for j in up:
                out[j] = max(out[j], w[j] if w[j] > 0.02 else min(0.15, room / 3))
        return out

    r, turn, gross = simulate(m, target)
    return r, turn, gross


if __name__ == "__main__":
    m = M()
    S, leave, mode = build(m)
    spy, qqq = m.R[:, m.spy], m.R[:, m.ix["QQQ"]]
    new = ["high_year", "gap_run", "leader_high"]
    old = ["dip", "gap_run", "breakout", "leader", "steady"]
    runs = {
        "SPY": spy, "QQQ": qqq,
        "today's setups, idle cash": book(m, S, leave, mode, old, core=None)[0],
        "kept setups, idle cash": book(m, S, leave, mode, new, core=None)[0],
        "core only": book(m, S, leave, mode, ["none"])[0],
        "core + kept setups": book(m, S, leave, mode, new)[0],
        "core + kept, 6 slots": book(m, S, leave, mode, new, slots=6)[0],
        "core 50% + kept": book(m, S, leave, mode, new, core_max=0.5)[0],
        "SPY core + kept": book(m, S, leave, mode, new, core="SPY")[0],
    }
    for lo, hi in (("2017-02", "2021-12-31"), ("2022-01", "2026-12-31")):
        print(lo[:4], "to", hi[:4])
        for n, r in runs.items():
            print(" ", line(n, stats(m, r, lo, hi)))
