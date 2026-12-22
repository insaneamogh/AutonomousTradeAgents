"""Point-in-time liquid US universe, incl. delisted. Market data reads only."""

import os, json, time, gzip, urllib.request, urllib.parse, urllib.error, sys, collections, re

K = {"APCA-API-KEY-ID": os.environ["ALPACA_API_KEY"], "APCA-API-SECRET-KEY": os.environ["ALPACA_SECRET_KEY"]}
import threading
from concurrent.futures import ThreadPoolExecutor

L = threading.Lock()
os.nice(15)
last = [0.0]


def get(u):
    for a in range(6):
        with L:
            w = 0.36 - (time.time() - last[0])
            if w > 0:
                time.sleep(w)
            last[0] = time.time()
        try:
            with urllib.request.urlopen(urllib.request.Request(u, headers=K), timeout=60) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code == 429:
                time.sleep(10 * (a + 1))
                continue
            raise
        except OSError:
            time.sleep(5)
    raise SystemExit("gave up")


def bars(syms, tf, adj, start, end):
    p = None
    while True:
        q = dict(symbols=",".join(syms), timeframe=tf, start=start, end=end, limit=10000, feed="sip", adjustment=adj)
        if p:
            q["page_token"] = p
        d = get("https://data.alpaca.markets/v2/stocks/bars?" + urllib.parse.urlencode(q))
        for s, b in (d.get("bars") or {}).items():
            yield s, b
        p = d.get("next_page_token")
        if not p:
            return


log = lambda *a: print(*a, flush=True)
base = os.environ.get("ALPACA_BASE_URL", "https://paper-api.alpaca.markets").rstrip("/").removesuffix("/v2")
A = {}
for st in ("inactive", "active"):
    for x in get(f"{base}/v2/assets?status={st}&asset_class=us_equity"):
        if re.fullmatch(r"[A-Z]{1,5}(\.[AB])?", x["symbol"]) and x["exchange"] in ("NYSE", "NASDAQ", "ARCA", "AMEX", "BATS"):
            A[x["symbol"]] = (x["name"], st, x["exchange"])
names = sorted(A)
log("assets", len(names), sum(v[1] == "inactive" for v in A.values()))
START, END = "2016-01-01", "2026-12-19"
dv = collections.defaultdict(dict)
import datetime as dt

qs = [dt.date(y, m, 1) - dt.timedelta(days=6) for y in range(2016, 2027) for m in (4, 7, 10, 13) for y, m in [(y + (m > 12), (m - 1) % 12 + 1)]]
qs = [q for q in qs if q < dt.date(2026, 12, 18)]


def one(a):
    return a[0], list(bars(names[a[1] : a[1] + 800], "1Day", "raw", str(a[0]), str(a[0] + dt.timedelta(days=5))))


with ThreadPoolExecutor(4) as ex:
    for q, res in ex.map(one, [(q, i) for q in qs for i in range(0, len(names), 800)]):
        for s, bs in res:
            for b in bs:
                dv[str(q)].setdefault(s, []).append(b["c"] * b["v"])
        log("liq", q, len(dv[str(q)])) if len(res) and res[0][0] < "B" else None
dv = {q: [(sorted(v)[len(v) // 2], s) for s, v in r.items() if len(v) >= 2] for q, r in dv.items()}
uni = set()
member = {}
for m, r in dv.items():
    top = [s for v, s in sorted(r, reverse=True)[:300]]
    member[m] = top
    uni |= set(top)
uni = sorted(uni | {"SPY", "QQQ", "IWM", "EFA", "EEM", "TLT", "IEF", "SHY", "BIL", "GLD", "DBC", "VNQ", "LQD", "HYG"})
log("universe", len(uni), "months", len(member))
json.dump({"member": member, "assets": {s: A.get(s) for s in uni}}, gzip.open("/tmp/h_meta.json.gz", "wt"))
n = 0
with gzip.open("/tmp/h_bars.csv.gz", "wt", compresslevel=6) as f:
    with ThreadPoolExecutor(4) as ex:
        for i, res in ex.map(lambda i: (i, list(bars(uni[i : i + 20], "1Day", "all", START, END))), range(0, len(uni), 20)):
            for s, bs in res:
                for b in bs:
                    f.write(f"{s},{b['t'][:10]},{b['o']:.5g},{b['h']:.5g},{b['l']:.5g},{b['c']:.5g},{b['v']:.4g}\n")
                    n += 1
            if i % 200 == 0:
                log("daily", i, n)
log("DONE", n, os.path.getsize("/tmp/h_bars.csv.gz"))
