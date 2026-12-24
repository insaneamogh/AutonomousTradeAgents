"""When each company released results, and its quarterly profit. READ-ONLY, SEC EDGAR, no key.

Releases are 8-Ks with item 2.02, stamped with the minute they were accepted. Profit is
NetIncomeLoss as first reported, so a later correction is not used before its time.

    LAB_DATA=<folder> python fetch_results.py ticker_to_cik.json

The ticker map is a public file (jadchaar/sec-cik-mapper). It holds today's tickers, so
companies that have gone are matched by hand in GONE. Some CIKs changed in a reorganisation;
OLDER adds the earlier one. Writes results.json.
"""

import gzip
import json
import os
import sys
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from market import M

D = os.environ["LAB_DATA"] + "/"
GONE = {
    "FISV": 798354, "MRSH": 62709, "AGN": 1578845, "RTN": 1047122, "CELG": 816284, "XLNX": 743988,
    "APC": 773910, "ALXN": 899866, "RHT": 1087423, "AABA": 1011006, "ESRX": 1532063, "CXO": 1358071,
    "SHPG": 936402, "CRWV": 1769628, "WORK": 1764925, "CRCL": 1876042, "MYL": 1623613, "WLL": 1255474,
    "VIAB": 1339947, "NBL": 72207, "CERN": 804753, "TIF": 98246, "GGP": 1496048, "ECHO": 1415404,
    "TSRO": 1491576, "DLPH": 1707092, "ECA": 1157806, "PE": 1594466, "FIT": 1447599, "XL": 875159,
    "FDC": 883980, "WCG": 1279363, "WP": 1533932, "CLGX": 36047, "PF": 1564822, "RPAI": 1222840,
    "ACIA": 1651235, "CIT": 1171825, "KSU": 54480, "SCG": 754737, "WPX": 1518832, "AKS": 918160,
    "CY": 791915, "VER": 1507385, "WBC": 1390844, "ANDV": 50104, "CONE": 1553023, "PLAN": 1540755,
    "BNY": 1390777, "XLRN": 1280600, "DATA": 1303652, "LVGO": 1639225, "IMMU": 722830,
}
OLDER = {
    "BLK": 1364742, "DIS": 1001039, "CI": 701221, "AVGO": 1649338, "MRVL": 1058057, "FOXA": 1308161,
    "DD": 30554, "APA": 6769, "LB": 701985, "QDEL": 353569,
}
PAUSE = 0.14
"""Seconds between requests over all threads. SEC allows ten a second."""
_lock, _next = threading.Lock(), [0.0]


def get(url):
    for attempt in range(5):
        with _lock:
            wait = max(0.0, _next[0] - time.monotonic())
            _next[0] = max(_next[0], time.monotonic()) + PAUSE
        time.sleep(wait)
        agent = os.environ.get("SEC_USER_AGENT", "backtest-research/1.0")
        try:
            with urllib.request.urlopen(urllib.request.Request(
                    url, headers={"User-Agent": agent, "Accept-Encoding": "gzip"}), timeout=30) as r:
                body = r.read()
                return json.loads(gzip.decompress(body) if body[:2] == b"\x1f\x8b" else body)
        except urllib.error.HTTPError as exc:
            if exc.code == 404:
                return None
            if exc.code == 403 or attempt == 4:
                raise
        except OSError:
            if attempt == 4:
                raise
        time.sleep(2 * (attempt + 1))


def company(cik):
    top = get(f"https://data.sec.gov/submissions/CIK{cik:010d}.json")
    if top is None:
        return None
    pages = [top["filings"]["recent"]] + [
        get(f"https://data.sec.gov/submissions/{f['name']}")
        for f in top["filings"]["files"] if f["filingTo"] >= "2015-06-01"]
    releases = sorted({
        a[:19] + "Z" for p in pages if p for form, a, items in zip(p["form"], p["acceptanceDateTime"], p["items"], strict=True)
        if form == "8-K" and "2.02" in items.split(",") and a >= "2015-06"})
    facts = get(f"https://data.sec.gov/api/xbrl/companyconcept/CIK{cik:010d}/us-gaap/NetIncomeLoss.json")
    first = {}
    for f in (facts or {}).get("units", {}).get("USD", []):
        if "start" not in f:
            continue
        key = (f["start"], f["end"])
        if key not in first or f["filed"] < first[key][0]:
            first[key] = (f["filed"], f["val"])
    return {"name": top["name"], "former": [n["name"] for n in top["formerNames"]], "cik": cik,
            "releases": releases, "profit": [[s, e, filed, v] for (s, e), (filed, v) in sorted(first.items())]}


def saved(cik):
    """Kept on disk, so an interrupted run carries on."""
    path = Path(D, "sec", f"{cik}.json")
    if not path.exists():
        path.parent.mkdir(exist_ok=True)
        path.write_text(json.dumps(company(cik)))
    return json.loads(path.read_text())


def stock(cik, older):
    now, before = saved(cik), saved(older) if older else None
    if now and before:
        now["releases"] = sorted({*now["releases"], *before["releases"]})
        known = {(s, e) for s, e, *_ in before["profit"]}
        now["profit"] = sorted(before["profit"] + [p for p in now["profit"] if (p[0], p[1]) not in known])
    return now


def main():
    m = M()
    tickers = {k.replace("-", "."): int(v) for k, v in json.load(open(sys.argv[1])).items()} | GONE
    want = [m.syms[i] for i in np.where(m.uni.any(0))[0]]
    done = {}
    with ThreadPoolExecutor(6) as pool:
        for s, c in zip(want, pool.map(lambda s: stock(tickers[s], OLDER.get(s)) if s in tickers else None, want), strict=True):
            if c:
                done[s] = c
    json.dump(done, open(D + "results.json", "w"))
    print(len(want), "stocks,", len(done), "found,", sum(len(c["releases"]) for c in done.values()), "releases")


if __name__ == "__main__":
    main()
