from steady_trend import *

np.seterr(all="ignore")
lo, hi = "2022-01-03", "2026-12-18"
CFG = dict(n=15, keep=60, slot=0.04, stop=0.15, k=1)
r, tr, g = simulate(m, Core(**CFG))
q = (m.days >= lo) & (m.days <= hi)
print("HOLDOUT 2022-01..2026-12")
print(line("SPY", stats(m, m.R[:, m.spy], lo, hi)))
print(line("steady trend (locked)", stats(m, r, lo, hi)), f"gross {g[q].mean():.0%} turn {tr[q].sum() / 5:.1f}x")
r2, *_ = simulate(m, Core(**CFG), cost=1.5e-3)
print(line("  same, 15 bps a side", stats(m, r2, lo, hi)))
e, *_ = simulate(m, monthly(ew))
print(line("EW universe", stats(m, e, lo, hi)))
print("by year   steady   SPY")
for y in range(2017, 2027):
    k = np.array([d[:4] == str(y) for d in m.days])
    print(y, f"{np.prod(1 + r[k]) - 1:+8.1%} {np.prod(1 + m.R[k, m.spy]) - 1:+8.1%}", "" if y < 2022 else "holdout")
