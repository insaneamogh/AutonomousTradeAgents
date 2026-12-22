"""Market data for the desk. Reads only, throttled, on the server's data keys."""

from __future__ import annotations

import asyncio
import logging
import os
import re
from collections.abc import Sequence
from datetime import UTC, date, datetime, time, timedelta
from statistics import median
from typing import Any

from engine.features.bars import stock_feed
from engine.features.technicals import DailyBar
from trading_agents.desk.opportunities import INDEX_ETFS, MACRO_ETFS, Quote

logger = logging.getLogger("agents.desk.data")

UNIVERSE_SIZE = 300
UNIVERSE_MAX_AGE_DAYS = 90
_PAUSE_S = 0.4
_FUND = re.compile(
    r"\b(ETF|ETN|Fund|Trust|ProShares|Direxion|iShares|SPDR|Vanguard|Invesco|2X|3X|Bull|Bear|"
    r"Index|WisdomTree|Ultra|VanEck|ARK|Global X|Bitcoin|Acquisition)\b", re.IGNORECASE,
)
_PLAIN = re.compile(r"[A-Z]{1,5}(\.[AB])?")


def _keys() -> tuple[str, str]:
    key = os.environ.get("ALPACA_API_KEY", "").strip()
    secret = os.environ.get("ALPACA_SECRET_KEY", "").strip()
    if not key or not secret:
        raise RuntimeError("The desk needs ALPACA_API_KEY and ALPACA_SECRET_KEY for market data")
    return key, secret


def _client() -> Any:
    from alpaca.data.historical import StockHistoricalDataClient

    return StockHistoricalDataClient(*_keys())


async def _bars(
    client: Any, symbols: Sequence[str], start: date, end: date, *, adjust: bool, chunk: int
) -> dict[str, list[DailyBar]]:
    """Completed sessions only. History older than 15 minutes is served from the
    full consolidated tape on every plan, so the feed is SIP here."""
    from alpaca.data.enums import Adjustment, DataFeed
    from alpaca.data.requests import StockBarsRequest
    from alpaca.data.timeframe import TimeFrame

    out: dict[str, list[DailyBar]] = {}
    for i in range(0, len(symbols), chunk):
        raw = await asyncio.to_thread(client.get_stock_bars, StockBarsRequest(
            symbol_or_symbols=list(symbols[i : i + chunk]), timeframe=TimeFrame.Day,
            adjustment=Adjustment.ALL if adjust else Adjustment.RAW, feed=DataFeed.SIP,
            start=datetime.combine(start, time.min, tzinfo=UTC),
            end=datetime.combine(end, time.max, tzinfo=UTC),
        ))
        for symbol, rows in raw.data.items():
            out[symbol] = sorted((
                DailyBar(b.timestamp.date(), float(b.open), float(b.high), float(b.low),
                         float(b.close), float(b.volume)) for b in rows
            ), key=lambda b: b.day)
        await asyncio.sleep(_PAUSE_S)
    return out


async def build_universe(today: date) -> list[str]:
    """The most traded single stocks over the last week, funds left out by name."""
    from broker.alpaca import list_tradable_assets

    key, secret = _keys()
    names = sorted(
        a.symbol for a in await list_tradable_assets(api_key=key, secret_key=secret)
        if _PLAIN.fullmatch(a.symbol) and not _FUND.search(a.name or "")
    )
    end = today - timedelta(days=1)
    week = await _bars(_client(), names, end - timedelta(days=6), end, adjust=False, chunk=800)
    traded = {s: median(b.close * b.volume for b in rows) for s, rows in week.items() if len(rows) >= 2}
    return sorted(traded, key=lambda s: (-traded[s], s))[:UNIVERSE_SIZE]


async def daily_bars(symbols: Sequence[str], today: date) -> dict[str, list[DailyBar]]:
    wanted = sorted({*symbols, *INDEX_ETFS, *MACRO_ETFS})
    end = today - timedelta(days=1)
    return await _bars(_client(), wanted, end - timedelta(days=400), end, adjust=True, chunk=40)


async def quotes(symbols: Sequence[str]) -> dict[str, Quote]:
    """Today so far, on the live feed this account is entitled to."""
    from alpaca.data.enums import DataFeed
    from alpaca.data.requests import StockSnapshotRequest

    client, out = _client(), {}
    for i in range(0, len(symbols), 200):
        raw = await asyncio.to_thread(client.get_stock_snapshot, StockSnapshotRequest(
            symbol_or_symbols=list(symbols[i : i + 200]), feed=DataFeed(stock_feed())))
        today = datetime.now(UTC).date()
        for symbol, snap in raw.items():
            bar = getattr(snap, "daily_bar", None)
            trade = getattr(snap, "latest_trade", None)
            if bar is None or trade is None or bar.timestamp.date() != today:
                continue
            out[symbol] = Quote(float(trade.price), float(bar.open), float(bar.high),
                                float(bar.low), float(bar.volume))
        await asyncio.sleep(_PAUSE_S)
    return out


async def headlines(symbols: Sequence[str], now: datetime) -> dict[str, list[str]]:
    """Up to three recent headlines a symbol. Untrusted text, already flattened
    to one line each. A failure is raised: no news and no answer differ."""
    from alpaca.data.historical.news import NewsClient
    from alpaca.data.requests import NewsRequest

    from trading_agents.nodes.quant import clean_text

    if not symbols:
        return {}
    raw = await asyncio.to_thread(NewsClient(*_keys()).get_news, NewsRequest(
        symbols=",".join(symbols), start=now - timedelta(hours=48), end=now, limit=50))
    out: dict[str, list[str]] = {}
    for item in raw.data.get("news", []):
        for symbol in item.symbols:
            if symbol in symbols and len(out.setdefault(symbol, [])) < 3:
                out[symbol].append(clean_text(item.headline, 160))
    return out
