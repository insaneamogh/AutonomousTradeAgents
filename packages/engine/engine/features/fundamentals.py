"""US issuer facts from SEC EDGAR. No broker or portfolio data leaves Morrow.

https://www.sec.gov/search-filings/edgar-application-programming-interfaces
https://www.sec.gov/about/developer-resources

Companyfacts supplies dates without acceptance times. A filing becomes usable
on the *following* New York day. Periods and comparative figures come from
the same filing, so a later restatement cannot alter an earlier observation.
Ticker mapping is current and intended for live lookups only.
"""

from __future__ import annotations

import asyncio
import logging
import math
import os
import re
from collections import defaultdict
from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import date, datetime, timedelta
from functools import lru_cache
from time import monotonic
from typing import Any
from zoneinfo import ZoneInfo

import httpx

from engine.env import env_flag

logger = logging.getLogger(__name__)
_NY = ZoneInfo("America/New_York")
_TICKERS = "https://www.sec.gov/files/company_tickers.json"
_DATA = "https://data.sec.gov"
# Priority order for aliases. Avoid combining inclusive and component tags.
_TAGS = {
    "revenue_usd": (
        "RevenueFromContractWithCustomerExcludingAssessedTax",
        "Revenues",
        "SalesRevenueNet",
    ),
    "net_income_usd": ("NetIncomeLoss",),
    "operating_cash_flow_usd": ("NetCashProvidedByUsedInOperatingActivities",),
    "capex_usd": ("PaymentsToAcquirePropertyPlantAndEquipment",),
    "equity_usd": ("StockholdersEquity",),
    "shares_outstanding": ("CommonStockSharesOutstanding",),
    "long_debt": ("LongTermDebtNoncurrent",),
    "current_debt": ("LongTermDebtCurrent",),
    "short_borrowings": ("ShortTermBorrowings",),
    "debt": ("DebtCurrent",),
}
type Block = dict[str, Any]
type Period = tuple[date | None, date]
type Filing = tuple[date, str, str]


def _documents(payload: Block, as_of: date) -> dict[Filing, dict[Period, Block]]:
    gaap = payload.get("facts", {}).get("us-gaap", {})
    documents: dict[Filing, dict[Period, Block]] = defaultdict(lambda: defaultdict(dict))
    for field, aliases in _TAGS.items():
        unit = "shares" if field == "shares_outstanding" else "USD"
        for tag in aliases:
            rows = gaap.get(tag, {}).get("units", {}).get(unit, [])
            for row in rows:
                try:
                    form = row["form"]
                    if form not in {"10-Q", "10-K", "10-Q/A", "10-K/A"}:
                        continue
                    filed = date.fromisoformat(row["filed"])
                    end = date.fromisoformat(row["end"])
                    if not end <= filed < as_of or (as_of - filed).days > 190:
                        continue
                    start = date.fromisoformat(row["start"]) if "start" in row else None
                    value = row["val"]
                    accession = row["accn"]
                    if not re.fullmatch(r"\d{10}-\d{2}-\d{6}", accession):
                        continue
                    if type(value) not in (int, float) or not math.isfinite(value):
                        continue
                except (TypeError, KeyError, ValueError, OverflowError):
                    continue
                documents[filed, accession, form][start, end].setdefault(field, value)
    return documents


def _ratios(block: Block, periods: dict[Period, Block], start: date, end: date) -> None:
    """Accumulate flows over the reported period and use period-end balances."""
    current = periods[start, end]
    balance = periods.get((None, end), {})
    for field in ("equity_usd", "shares_outstanding"):
        if field in balance:
            block[field] = balance[field]
    revenue = current["revenue_usd"]
    if revenue > 0:
        block["net_margin_pct"] = round(100 * current["net_income_usd"] / revenue, 3)
    if "operating_cash_flow_usd" in current and current.get("capex_usd", -1) >= 0:
        block["free_cash_flow_usd"] = current["operating_cash_flow_usd"] - current["capex_usd"]
    equity = balance.get("equity_usd")
    if equity is not None and equity > 0:
        opening = periods.get((None, start - timedelta(days=1)), {}).get("equity_usd")
        if opening is not None and opening > 0:
            block["return_on_equity_pct"] = round(
                200 * current["net_income_usd"] / (opening + equity), 3
            )
        # Absence of a debt component does not establish a zero balance.
        short = balance.get("debt")
        if short is None and {"current_debt", "short_borrowings"} <= balance.keys():
            short = balance["current_debt"] + balance["short_borrowings"]
        long = balance.get("long_debt")
        if long is not None and short is not None and min(short, long) >= 0:
            block["debt_to_equity"] = round((short + long) / equity, 4)

    # Permit 52/53-week fiscal schedules. Never compare a quarter to YTD.
    for (prior_start, prior_end), previous in periods.items():
        if prior_start is None or not 357 <= (end - prior_end).days <= 373:
            continue
        if not 357 <= (start - prior_start).days <= 373:
            continue
        for name in ("revenue", "net_income"):
            base = previous.get(f"{name}_usd")
            if base is not None and base > 0:
                block[f"{name}_growth_yoy_pct"] = round(
                    100 * (current[f"{name}_usd"] / base - 1), 3
                )
        prior_shares = periods.get((None, prior_end), {}).get("shares_outstanding")
        if prior_shares and prior_shares > 0 and "shares_outstanding" in block:
            block["share_count_change_yoy_pct"] = round(
                100 * (block["shares_outstanding"] / prior_shares - 1), 3
            )
        break


def company_fundamentals(payload: Block, as_of: date) -> Block | None:
    """Latest US-GAAP fiscal YTD/annual statement publicly available before as_of."""
    documents = _documents(payload, as_of)
    candidates = []
    for filing, periods in documents.items():
        for (start, end), values in periods.items():
            if start is None or (as_of - end).days > 190:
                continue
            duration = (end - start).days + 1
            annual = filing[2].startswith("10-K")
            if not (350 <= duration <= 380 if annual else 75 <= duration <= 290):
                continue
            if {"revenue_usd", "net_income_usd"} <= values.keys():
                candidates.append((end, filing, duration, start))
    if not candidates:
        return None
    end, filing, duration, start = max(candidates)
    filed, accession, form = filing
    periods = documents[filing]
    block = {
        "source": "sec_edgar",
        "cik": str(payload["cik"]).zfill(10),
        "form": form,
        "accession": accession,
        "filed": filed.isoformat(),
        "period_start": start.isoformat(),
        "period_end": end.isoformat(),
        "statement_days": duration,
        **periods[start, end],
    }
    _ratios(block, periods, start, end)
    return block


def form4_activity(payload: Block, as_of: date) -> Block:
    """Ownership filing count only. A Form 4 can cover grants, gifts or multiple trades."""
    recent = payload.get("filings", {}).get("recent", {})
    forms = recent.get("form", [])
    days = [date.fromisoformat(d) for d in recent.get("filingDate", [])]
    since = as_of - timedelta(days=30)
    if not days or len(forms) != len(days) or min(days) > since:
        return {}
    records = [d for d, form in zip(days, forms, strict=True) if form == "4" and since <= d < as_of]
    if not records:
        return {}
    return {"form4_filings_30d": len(records), "latest_form4_filed": max(records).isoformat()}


_screening = ContextVar("screening", default=False)


@contextmanager
def skip_filings() -> Iterator[None]:
    """Technical pre-ranking doesn't consume SEC facts. Save them for actual reviews."""
    token = _screening.set(True)
    try:
        yield
    finally:
        _screening.reset(token)


class EdgarFundamentals:
    """Process-shared compact snapshots. Limit each worker to two requests/sec."""

    name = "sec_edgar"

    def __init__(self, user_agent: str, *, include_ownership: bool = False) -> None:
        self._headers = {"User-Agent": user_agent}
        self._ownership = include_ownership
        self._cache: dict[tuple[str, date], tuple[float, Block | None]] = {}
        self._tickers: dict[str, str] = {}
        self._refresh = self._next = self._retry = 0.0
        self._lock = asyncio.Lock()

    async def _get(self, url: str) -> Block:
        await asyncio.sleep(max(0.0, self._next - monotonic()))
        async with httpx.AsyncClient(timeout=5, headers=self._headers) as client:
            self._next = monotonic() + 0.5
            response = await client.get(url)
            if response.status_code in {403, 429} or response.status_code >= 500:
                wait = response.headers.get("Retry-After", "")
                self._retry = monotonic() + max(600, int(wait) if wait.isdigit() else 0)
            response.raise_for_status()
            data = await asyncio.to_thread(response.json)
            if not isinstance(data, dict):
                raise ValueError("Unexpected SEC response")
            return data

    async def fetch(self, symbol: str) -> Block | None:
        return await self.fetch_as_of(symbol, datetime.now(_NY).date())

    async def fetch_as_of(self, symbol: str, as_of: date) -> Block | None:
        if _screening.get():
            return None
        as_of = min(as_of, datetime.now(_NY).date())
        sym = symbol.upper().replace(".", "-")
        if not re.fullmatch(r"[A-Z0-9-]{1,12}", sym):
            return None
        key = (sym, as_of)
        async with self._lock:
            now = monotonic()
            cached = self._cache.get(key)
            if cached is not None and cached[0] > now:
                return dict(cached[1]) if cached[1] else None
            if now < self._retry:
                return None
            result = None
            try:
                if now >= self._refresh:
                    mapping = await self._get(_TICKERS)
                    self._tickers = {
                        row["ticker"]: str(row["cik_str"]).zfill(10)
                        for row in mapping.values()
                        if isinstance(row, dict)
                        and isinstance(row.get("ticker"), str)
                        and re.fullmatch(r"\d{1,10}", str(row.get("cik_str")))
                    }
                    if not self._tickers:
                        raise ValueError("Empty ticker directory")
                    self._refresh = now + 86400
                cik = self._tickers.get(sym)
                if cik is None:
                    return None
                facts = await self._get(f"{_DATA}/api/xbrl/companyfacts/CIK{cik}.json")
                if str(facts.get("cik")).zfill(10) != cik:
                    raise ValueError("Unexpected SEC issuer")
                result = await asyncio.to_thread(company_fundamentals, facts, as_of)
                if result and self._ownership:
                    filings = await self._get(f"{_DATA}/submissions/CIK{cik}.json")
                    if str(filings.get("cik")).zfill(10) == cik:
                        result.update(form4_activity(filings, as_of))
            except (httpx.HTTPError, ValueError, TypeError, KeyError, AttributeError) as exc:
                logger.warning("SEC data incomplete for %s (%s)", sym, type(exc).__name__)
                if not isinstance(exc, httpx.HTTPStatusError) and not result:
                    self._retry = monotonic() + 60
            if len(self._cache) >= 4096:
                self._cache.pop(next(iter(self._cache)))
            self._cache[key] = (now + (86400 if result else 600), result)
            return dict(result) if result else None


@lru_cache(maxsize=1)
def _shared(user_agent: str, ownership: bool) -> EdgarFundamentals:
    return EdgarFundamentals(user_agent, include_ownership=ownership)


def fundamentals_from_env() -> EdgarFundamentals | None:
    contact = os.getenv("SEC_USER_AGENT", "").strip()
    if (
        not contact.isascii()
        or not contact.isprintable()
        or not re.fullmatch(r".+\s+[^@\s]+@[^@\s]+\.[^@\s]+", contact)
    ):
        return None
    return _shared(contact, env_flag("SEC_FORM4_ENABLED"))
