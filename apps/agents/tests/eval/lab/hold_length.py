import statistics as st
from collections import defaultdict
from tests.eval.portfolio_replay import signals
from tests.eval.signal_backtest import _load
from tests.eval.acceptance import t_stat

if __name__ == "__main__":
    rows = signals()
    d = _load()
    cal = [b.day for b in d["SPY"]]
    ix = {s: {b.day: b for b in v} for s, v in d.items()}
    syms = [s for s in d]

    def r(s, i, h):
        a = ix[s].get(cal[i + 1]) if i + 1 < len(cal) else None
        b = ix[s].get(cal[i + h]) if i + h < len(cal) else None
        return (b.close / a.open - 1) * 100 if a and b else None

    base = {}

    def bas(i, h):
        if (i, h) not in base:
            v = [x for s in syms if (x := r(s, i, h)) is not None]
            base[i, h] = st.mean(v) if v else 0
        return base[i, h]

    print("signals", len(rows))
    print("excess % over the same basket, by day-cluster, net 0.10% round trip")
    for side in ("long", "short"):
        for h in (5, 20, 60):
            by = defaultdict(list)
            for i, s, strat, dr, *_ in rows:
                if dr != side or (i - rows[0][0]) % h > 2:
                    continue
                x = r(s, i, h)
                if x is not None:
                    by[i].append((1 if dr == "long" else -1) * (x - bas(i, h)) - 0.10)
            c = [st.mean(v) for v in by.values()]
            print(f"{side:5} {h:2}d clusters={len(c):3} mean={st.mean(c):+.3f}% per trade ({st.mean(c) * 252 / h:+.1f}%/yr) t={t_stat(c):+.2f}")
