from switching import *

lo, hi = "2017-01-10", "2021-12-31"
q = (m.days >= lo) & (m.days <= hi)
if __name__ == "__main__":
    r, s, _, _, md = go(V["risk-adjusted leaders"], lo, hi)
    prev = np.r_[-1, md[:-1]][: m.T]
    print("where the switching book made and lost money (2017-21), against SPY on the same days")
    for k, n in ((0, "rising"), (1, "choppy"), (2, "falling")):
        z = q & (prev == k)
        print(f"  {n:8} {z.sum():5} days  book {np.prod(1 + r[z]) - 1:+7.1%}  SPY {np.prod(1 + m.R[z, m.spy]) - 1:+7.1%}")
    sw = (np.diff(md[q]) != 0).sum()
    print("  mode changes", sw)
    for y in range(2017, 2022):
        z = np.array([d[:4] == str(y) for d in m.days])
        print("  ", y, f"{np.prod(1 + r[z]) - 1:+7.1%} SPY {np.prod(1 + m.R[z, m.spy]) - 1:+7.1%} QQQ {np.prod(1 + m.R[z, QQQ]) - 1:+7.1%}")

    # sanity: same leaders, no switching, should match the earlier momentum result
    def idx(sym, lev, tv, ma, bear=0.0, hedge=False, band=0.0):
        i = m.ix[sym]
        st = {"on": True}

        def f(t, w):
            if t < 253:
                return None
            a = C[t, i] / m.sma[ma][t, i] - 1
            st["on"] = a > (-band if st["on"] else band)
            x = np.zeros(N)
            if st["on"]:
                v = min(lev, tv / m.vol20[t, i]) if tv else lev
                x[i] = v if abs(v - w[i]) > 0.15 or w[i] == 0 else w[i]
            elif hedge:
                h = sorted([(F[t, j] / F[t - 63, j] - 1, j) for j in HEDGE if C[t, j] > m.sma[100][t, j]], reverse=True)[:3]
                for g, j in h:
                    if g > 0:
                        x[j] = w[j] if w[j] > 0 else 0.3
            elif bear:
                x[i] = -bear
            return x

        return f

    def mixf(a, b, wa):
        def f(t, w):
            return None

        return f

    print("index versions")
    print(line("SPY held", stats(m, m.R[:, m.spy], lo, hi)))
    print(line("QQQ held", stats(m, m.R[:, QQQ], lo, hi)))
    F2 = {
        "QQQ 1x above 200-day": idx("QQQ", 1, 0, 200, band=0.02),
        "QQQ 1x + hedges below": idx("QQQ", 1, 0, 200, hedge=True, band=0.02),
        "QQQ up to 1.5x, 25% vol": idx("QQQ", 1.5, 0.25, 200, band=0.02),
        "QQQ up to 2x, 30% vol": idx("QQQ", 2, 0.30, 200, band=0.02),
        "QQQ up to 2x + hedges": idx("QQQ", 2, 0.30, 200, hedge=True, band=0.02),
        "QQQ up to 2x, short below": idx("QQQ", 2, 0.30, 200, bear=0.5, band=0.02),
        "SPY up to 2x + hedges": idx("SPY", 2, 0.25, 200, hedge=True, band=0.02),
    }
    for n, f in F2.items():
        r, tr, g = simulate(m, f)
        print(line(n, stats(m, r, lo, hi)), f"gross {g[q].mean():.0%} turn {tr[q].sum() / 5:.0f}x")
