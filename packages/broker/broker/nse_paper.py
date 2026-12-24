"""Public NSE/BSE prices for a paper account that needs no broker.

Quotes and daily candles come from Yahoo's chart feed (seconds old in market
hours, unofficial, no key) and the stock list from NSE's own archive. This
class has no order methods at all: orders live in the paper book
(app.services.orders.kite_paper), which calls it for prices only.

The feed has no bid or ask. A buy is priced HALF_SPREAD above the last trade
and a sale the same below it, and every quote carries ``as_of`` so the paper
book refuses to fill on an old one.
"""

from __future__ import annotations

import asyncio
import csv
import io
from datetime import UTC, datetime
from typing import Any
from urllib.parse import quote as escape

import httpx

from broker.india import IndiaBrokerError, cash_exchange, day_windows
from broker.zerodha import IST, split_symbol

_CHART = "https://query1.finance.yahoo.com/v8/finance/chart/"
_NSE_STOCKS = "https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv"
_INDICES = {"NIFTY 50": "^NSEI", "NIFTY BANK": "^NSEBANK"}
_SUFFIX = {"NSE": ".NS", "BSE": ".BO"}
_WINDOW = 3650
_AT_ONCE = 8
HALF_SPREAD = 0.0005
ACCOUNT_NUMBER = "NSE-PAPER"

_stocks: dict[str, list[dict[str, Any]]] = {}
"""NSE's stock list by IST day."""


class NsePaperData:
    name = "nse_paper"

    def __init__(self, *, transport: httpx.AsyncBaseTransport | None = None) -> None:
        self._transport = transport

    async def _get(self, url: str) -> httpx.Response:
        async with httpx.AsyncClient(
            transport=self._transport, timeout=15, follow_redirects=True,
            headers={"User-Agent": "Mozilla/5.0"},
        ) as http:
            try:
                return await http.get(url)
            except httpx.HTTPError as exc:
                raise IndiaBrokerError(f"public price feed: {type(exc).__name__}") from exc

    async def _chart(self, ticker: str, query: str) -> dict[str, Any] | None:
        """The feed's answer for one ticker, or None when it has no such ticker."""
        resp = await self._get(f"{_CHART}{escape(ticker)}?interval=1d&{query}")
        if resp.status_code == 404:
            return None
        if resp.status_code != 200:
            raise IndiaBrokerError(f"public price feed: HTTP {resp.status_code}")
        try:
            return resp.json()["chart"]["result"][0]
        except (ValueError, KeyError, IndexError, TypeError) as exc:
            raise IndiaBrokerError("public price feed: unreadable reply") from exc

    @staticmethod
    def _ticker(symbol: str) -> str:
        exchange, name = split_symbol(symbol)
        if exchange == "NSE" and name in _INDICES:
            return _INDICES[name]
        return name + _SUFFIX[cash_exchange(exchange, broker="NSE paper")]

    async def quotes(self, symbols: list[str]) -> dict[str, dict[str, Any]]:
        """``last_price``, ``depth`` and ``as_of``. A symbol with no price is absent."""
        gate = asyncio.Semaphore(_AT_ONCE)

        async def one(symbol: str) -> tuple[str, dict[str, Any]] | None:
            async with gate:
                chart = await self._chart(self._ticker(symbol), "range=1d")
            meta = (chart or {}).get("meta") or {}
            last, at = float(meta.get("regularMarketPrice") or 0), meta.get("regularMarketTime")
            if last <= 0 or not at or meta.get("currency") != "INR":
                return None
            exchange, name = split_symbol(symbol)
            return f"{exchange}:{name}", {
                "last_price": last,
                "depth": {"buy": [{"price": round(last * (1 - HALF_SPREAD), 2)}],
                          "sell": [{"price": round(last * (1 + HALF_SPREAD), 2)}]},
                "as_of": datetime.fromtimestamp(int(at), UTC),
            }

        found = await asyncio.gather(*(one(s) for s in dict.fromkeys(symbols)))
        return dict(f for f in found if f)

    async def instruments(self, exchange: str) -> list[dict[str, Any]]:
        """NSE's list of ordinary shares, with the two main indices."""
        if cash_exchange(exchange, broker="NSE paper") != "NSE":
            raise IndiaBrokerError("NSE paper lists NSE stocks only")
        day = datetime.now(IST).date().isoformat()
        if day not in _stocks:
            resp = await self._get(_NSE_STOCKS)
            rows = [
                {k.strip(): (v or "").strip() for k, v in r.items() if k}
                for r in csv.DictReader(io.StringIO(resp.text))
            ] if resp.status_code == 200 else []
            names = {r["SYMBOL"].upper(): r.get("NAME OF COMPANY") or r["SYMBOL"]
                     for r in rows if r.get("SYMBOL") and r.get("SERIES") in ("EQ", "BE")}
            if len(names) < 500:
                raise IndiaBrokerError(f"NSE stock list: HTTP {resp.status_code}, {len(names)} stocks")
            _stocks.clear()
            _stocks[day] = [
                {"tradingsymbol": n, "name": company, "instrument_token": f"NSE:{n}",
                 "lot_size": 1, "tick_size": 0.05}
                for n, company in (names | {i: i for i in _INDICES}).items()]
        return _stocks[day]

    async def historical_daily(
        self, instrument_token: str, *, start: datetime, end: datetime
    ) -> list[tuple[datetime, float, float, float, float, float]]:
        """Daily candles adjusted for splits, not dividends, oldest first."""
        out: dict[int, tuple[datetime, float, float, float, float, float]] = {}
        for lo, hi in day_windows(start, end, _WINDOW):
            chart = await self._chart(
                self._ticker(str(instrument_token)),
                f"period1={int(lo.timestamp())}&period2={int(hi.timestamp())}")
            if chart is None:
                raise IndiaBrokerError(f"public price feed has no {instrument_token}")
            candles = chart["indicators"]["quote"][0]
            for i, ts in enumerate(chart.get("timestamp") or []):
                row = [candles[k][i] for k in ("open", "high", "low", "close", "volume")]
                if None not in row[:4] and row[3] > 0:  # A holiday is a row of nulls.
                    out[ts] = (datetime.fromtimestamp(ts, UTC), *map(float, row[:4]), float(row[4] or 0))
        return [out[k] for k in sorted(out)]

    async def get_options_trading_level(self) -> int | None:
        return 0

    async def get_account_number(self) -> str | None:
        return ACCOUNT_NUMBER


def reset_stock_list_for_tests() -> None:
    _stocks.clear()
