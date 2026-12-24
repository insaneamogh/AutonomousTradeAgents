"""Every NSE stock's day, 2009 to now, from NSE's own daily files. READ-ONLY, no key.

Companies that have gone are included, since each file lists what traded that day.

    LAB_DATA=<folder> python fetch_nse.py

Keeps each day's rows in <folder>/nse_days, so an interrupted run carries on.
"""

import csv
import io
import json
import os
import time
import urllib.error
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from pathlib import Path

D = Path(os.environ["LAB_DATA"], "nse_days")
HOST = "https://nsearchives.nseindia.com/content/"
FIRST, NEW_FORMAT = date(2009, 1, 1), date(2024, 7, 8)
SERIES = ("EQ", "BE", "BZ")


def url(d):
    if d >= NEW_FORMAT:
        return f"{HOST}cm/BhavCopy_NSE_CM_0_0_0_{d:%Y%m%d}_F_0000.csv.zip"
    m = f"{d:%b}".upper()
    return f"{HOST}historical/EQUITIES/{d.year}/{m}/cm{d:%d}{m}{d.year}bhav.csv.zip"


def rows(body):
    """[symbol, series, isin, open, high, low, close, volume, value]"""
    with zipfile.ZipFile(io.BytesIO(body)) as z:
        text = z.read(z.namelist()[0]).decode("utf-8", "replace")
    out = []
    for r in csv.DictReader(io.StringIO(text)):
        r = {(k or "").strip(): (v or "").strip() for k, v in r.items() if isinstance(v, str)}
        old = "SYMBOL" in r
        names = (("SYMBOL", "SERIES", "ISIN"), ("OPEN", "HIGH", "LOW", "CLOSE", "TOTTRDQTY", "TOTTRDVAL")) if old else (
            ("TckrSymb", "SctySrs", "ISIN"), ("OpnPric", "HghPric", "LwPric", "ClsPric", "TtlTradgVol", "TtlTrfVal"))
        if r[names[0][1]] in SERIES:
            out.append([r.get(k, "") for k in names[0]] + [float(r[k] or 0) for k in names[1]])
    return out


def fetch(d):
    path = D / f"{d}.json"
    if path.exists():
        return 1
    for attempt in range(5):
        try:
            req = urllib.request.Request(url(d), headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(req, timeout=30) as r:
                path.write_text(json.dumps(rows(r.read())))
                return 1
        except urllib.error.HTTPError as exc:
            if exc.code == 404:
                return 0
            if attempt == 4:
                raise
        except (OSError, zipfile.BadZipFile):
            if attempt == 4:
                raise
        time.sleep(2 * (attempt + 1))


def main():
    D.mkdir(exist_ok=True)
    days = [FIRST + timedelta(days=i) for i in range((date.today() - FIRST).days)]
    days = [d for d in days if d.weekday() < 5]
    with ThreadPoolExecutor(8) as pool:
        got = sum(pool.map(fetch, days))
    print(got, "sessions of", len(days), "weekdays")


if __name__ == "__main__":
    main()
