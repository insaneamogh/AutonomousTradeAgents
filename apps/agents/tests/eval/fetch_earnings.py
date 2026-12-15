"""Fetch when each company filed its results. READ-ONLY, SEC EDGAR, no key.

A results release is an 8-K with item 2.02. EDGAR stamps the moment it was
accepted, so a backtest can tell a pre-market release from an evening one
without guessing. Companies also file 2.02 for results-like updates (Tesla's
delivery counts), and those are kept: the market reads them the same way.

    python -m tests.eval.fetch_earnings tests/eval/fixtures/earnings_8k.json

SEC asks automated clients to identify themselves. Set SEC_USER_AGENT to your
own name and contact for anything beyond an occasional run.
"""

from __future__ import annotations

import gzip
import json
import os
import sys
import time
import urllib.request
from pathlib import Path
from typing import Any

from tests.eval.fetch_bars import END, START

CIKS = {
    "AAPL": 320193, "MSFT": 789019, "NVDA": 1045810, "AMD": 2488, "AVGO": 1730168,
    "CRM": 1108524, "ADBE": 796343, "INTC": 50863, "MU": 723125, "QCOM": 804328, "TXN": 97476,
    "GOOGL": 1652044, "META": 1326801, "NFLX": 1065280, "AMZN": 1018724, "TSLA": 1318605,
    "HD": 354950, "MCD": 63908, "NKE": 320187, "SBUX": 829224, "LOW": 60667, "WMT": 104169,
    "COST": 909832, "TGT": 27419, "JPM": 19617, "BAC": 70858, "WFC": 72971, "GS": 886982,
    "MS": 895421, "C": 831001, "AXP": 4962, "BLK": 2012383, "XOM": 2115436, "CVX": 93410,
    "COP": 1163165, "SLB": 87347, "JNJ": 200406, "UNH": 731766, "PFE": 78003, "ABBV": 1551152,
    "MRK": 310158, "LLY": 59478, "GILD": 882095, "BMY": 14272, "CAT": 18230, "BA": 12927,
    "GE": 40545, "HON": 773840, "UPS": 1090727, "RTX": 101829,
}
"""SEC company numbers for `sleeve_backtest.SECTORS`."""

PAUSE_S = 0.15
"""SEC allows ten requests a second."""


def get(url: str) -> Any:
    agent = os.environ.get("SEC_USER_AGENT", "backtest-research/1.0")
    req = urllib.request.Request(url, headers={"User-Agent": agent, "Accept-Encoding": "gzip"})
    for attempt in range(4):
        time.sleep(PAUSE_S)
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                body = r.read()
                return json.loads(gzip.decompress(body) if body[:2] == b"\x1f\x8b" else body)
        except OSError as exc:
            if attempt == 3 or getattr(exc, "code", None) == 403:
                raise
            time.sleep(2 * (attempt + 1))
    raise AssertionError


def results_releases(cik: int) -> list[str]:
    """UTC acceptance times of every item 2.02 8-K between START and END."""
    doc = get(f"https://data.sec.gov/submissions/CIK{cik:010d}.json")["filings"]
    pages = [doc["recent"]] + [
        get(f"https://data.sec.gov/submissions/{f['name']}")
        for f in doc["files"] if f["filingTo"] >= START and f["filingFrom"] <= END
    ]
    return sorted({
        accepted[:19] + "Z"
        for p in pages
        for form, accepted, items in zip(p["form"], p["acceptanceDateTime"], p["items"], strict=True)
        if form == "8-K" and "2.02" in items.split(",") and START <= accepted[:10] <= END
    })


def main() -> int:
    out = Path(sys.argv[1] if len(sys.argv) > 1 else "tests/eval/fixtures/earnings_8k.json")
    data: dict[str, list[str]] = {}
    for i, (symbol, cik) in enumerate(CIKS.items(), 1):
        data[symbol] = results_releases(cik)
        print(f"  {i:>3}/{len(CIKS)} {symbol:6} {len(data[symbol]):>3} releases", flush=True)
    out.write_text(json.dumps({"source": "SEC EDGAR 8-K item 2.02", "accepted_utc": data}, indent=0))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
