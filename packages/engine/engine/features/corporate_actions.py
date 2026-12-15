"""Alpaca corporate actions (``/v1/corporate-actions``) → an ``events`` block.

An ex-dividend date or a split inside the holding horizon changes the
trade, and both are knowable in advance for free:

  - **Ex-dividend.** The stock opens lower by roughly the dividend on the
    ex-date. On a long that is neutral (you receive the dividend), but a
    2%-ATR name with a 1% dividend has an ex-date gap the ATR stop cannot
    tell apart from a real breakdown. On a SHORT it is not neutral at all:
    the short seller PAYS the dividend to the lender. That is a known,
    dated, unavoidable cost the sizer does not model, which makes it worth
    surfacing loudly before a short is opened over an ex-date.
  - **Splits.** A forward split rewrites every price level the strategy is
    reasoning about. The bars provider back-adjusts history, but a split
    landing *inside* an open position is a live event.

**Earnings are deliberately absent, and that is a data-source limit, not
an omission.** Alpaca's corporate-actions API covers distributions and
capital changes — cash dividends, stock dividends, splits, reverse splits,
mergers, spinoffs, redemptions. It does not publish an earnings calendar,
and the deprecated ``/v2/corporate_actions/announcements`` endpoint does
not either. An earnings-blackout flag is genuinely worth having (an
earnings print inside a 5-day hold is a different trade, and the single
biggest source of overnight gap risk on a short) but it needs a vendor we
do not have. Wiring a fabricated or scraped earnings date into a risk flag
would be worse than not having one, so this module reports what Alpaca
actually knows and ``earnings_date_known`` stays False.
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
import time
from contextlib import suppress
from dataclasses import asdict, dataclass, field
from datetime import UTC, date, datetime, timedelta
from email.utils import parsedate_to_datetime
from typing import Any, Protocol, runtime_checkable
from weakref import WeakValueDictionary

logger = logging.getLogger("engine.features.corporate_actions")

LOOKAHEAD_DAYS = 30
"""How far forward to ask. Ex-dates are announced weeks ahead; 30 days
comfortably covers the longest (20-day) time stop this system uses."""


@dataclass(frozen=True)
class CorporateEvent:
    """One dated corporate action. ``kind`` is a named identifier."""

    kind: str
    """``cash_dividend`` | ``stock_dividend`` | ``forward_split`` |
    ``reverse_split`` | ``merger`` | ``spinoff`` | ``other``."""
    effective_date: date
    detail: str = ""
    rate: float | None = None

    def as_dict(self) -> dict[str, Any]:
        return {
            "kind": self.kind,
            "date": self.effective_date.isoformat(),
            "detail": self.detail,
            "rate": self.rate,
        }


@dataclass(frozen=True)
class CorporateActionFeatures:
    """Forward-looking corporate-action flags for one symbol + horizon."""

    ex_dividend_in_horizon: bool | None = None
    days_to_ex_dividend: int | None = None
    dividend_rate: float | None = None
    dividend_yield_of_move_pct: float | None = None
    """The dividend as a % of last price — i.e. the size of the ex-date gap
    in the same units the ATR stop is measured in."""
    split_in_horizon: bool | None = None
    corporate_event_in_horizon: bool | None = None
    earnings_date_known: bool = False
    """Always False: Alpaca publishes no earnings calendar. Present so a
    prompt can say "unknown" rather than silently implying "none"."""
    upcoming: tuple[CorporateEvent, ...] = field(default_factory=tuple)

    def as_dict(self) -> dict[str, Any]:
        d = {k: v for k, v in asdict(self).items() if k != "upcoming"}
        d["upcoming"] = [e.as_dict() for e in self.upcoming]
        return d


def compute_corporate_actions(
    events: list[CorporateEvent],
    *,
    horizon_days: int,
    last_price: float | None = None,
    today: date | None = None,
) -> CorporateActionFeatures:
    """Reduce dated events to horizon flags. Pure — no network.

    ``horizon_days`` is the trade's time stop, so "in horizon" means "this
    lands while we would still be holding".
    """
    at = today or datetime.now(UTC).date()
    end = at + timedelta(days=max(0, horizon_days))
    upcoming = sorted(
        (e for e in events if at <= e.effective_date <= end),
        key=lambda e: e.effective_date,
    )

    div = next((e for e in upcoming if e.kind in ("cash_dividend", "stock_dividend")), None)
    split = next((e for e in upcoming if e.kind in ("forward_split", "reverse_split")), None)

    gap_pct: float | None = None
    if div is not None and div.rate and last_price and last_price > 0:
        gap_pct = round((div.rate / last_price) * 100.0, 3)

    return CorporateActionFeatures(
        ex_dividend_in_horizon=div is not None,
        days_to_ex_dividend=(div.effective_date - at).days if div else None,
        dividend_rate=div.rate if div else None,
        dividend_yield_of_move_pct=gap_pct,
        split_in_horizon=split is not None,
        corporate_event_in_horizon=bool(upcoming),
        upcoming=tuple(upcoming),
    )


@runtime_checkable
class CorporateActionsProvider(Protocol):
    name: str

    async def fetch(self, symbol: str) -> list[CorporateEvent] | None: ...


_KIND_BY_KEY: dict[str, str] = {
    "cash_dividends": "cash_dividend",
    "stock_dividends": "stock_dividend",
    "forward_splits": "forward_split",
    "reverse_splits": "reverse_split",
    "unit_splits": "forward_split",
    "mergers": "merger",
    "spinoffs": "spinoff",
    "redemptions": "other",
    "name_changes": "other",
    "worthless_removals": "other",
}

_DATE_KEYS = ("ex_date", "process_date", "payable_date", "effective_date", "record_date")


@dataclass
class _RequestThrottle:
    retry_at: float = 0.0
    failures: int = 0
    locks: WeakValueDictionary[asyncio.AbstractEventLoop, asyncio.Lock] = field(
        default_factory=WeakValueDictionary,
    )

    def lock(self) -> asyncio.Lock:
        return self.locks.setdefault(asyncio.get_running_loop(), asyncio.Lock())

    def back_off(self, retry_after: str | None, rate_limit_reset: str | None) -> float:
        self.failures += 1
        delay: float = min(300, 30 * 2 ** min(self.failures - 1, 4))
        if retry_after:
            try:
                wait: float = int(retry_after)
            except ValueError:
                try:
                    wait = (parsedate_to_datetime(retry_after) - datetime.now(UTC)).total_seconds()
                except (ValueError, TypeError, OverflowError):
                    wait = 0
            delay = max(delay, wait)
        if rate_limit_reset:
            with suppress(ValueError):
                delay = max(delay, int(rate_limit_reset) - time.time())
        self.retry_at = time.monotonic() + delay
        return delay


# Cron can construct a new provider for each account or sweep. Providers using
# the same Alpaca API key share the cooldown, even across those instances.
_THROTTLES: dict[str, _RequestThrottle] = {}
_BATCH_SIZE = 100
_CACHE_SECONDS = 300


class AlpacaCorporateActionsProvider:
    """Fetch paginated Alpaca corporate actions and cache complete batches."""

    name = "alpaca-corporate-actions"

    _BASE = "https://data.alpaca.markets/v1/corporate-actions"

    def __init__(
        self, api_key: str = "", secret_key: str = "", *,
        auth: Any = None, connection_id: str = "",
    ) -> None:
        if auth is not None:
            if api_key or secret_key or not connection_id:
                raise ValueError("OAuth actions require only a scoped connection")
            self._headers = {}
            throttle_key = "oauth:" + connection_id
        else:
            if not api_key or not secret_key:
                raise ValueError("Corporate actions credentials are missing")
            self._headers = {
                "APCA-API-KEY-ID": api_key,
                "APCA-API-SECRET-KEY": secret_key,
            }
            throttle_key = "key:" + hashlib.sha256(api_key.encode()).hexdigest()
        self._auth = auth
        self._throttle = _THROTTLES.setdefault(throttle_key, _RequestThrottle())
        self._cache_day: date | None = None
        self._cache: dict[str, tuple[float, list[CorporateEvent]]] = {}

    async def fetch(self, symbol: str) -> list[CorporateEvent] | None:
        """Return None if the feed could not establish which events exist."""
        sym = symbol.upper()
        await self.prefetch([sym])
        cached = self._cache.get(sym)
        if cached is None or cached[0] <= time.monotonic():
            return None
        return cached[1]

    async def prefetch(self, symbols: list[str]) -> None:
        import httpx

        if not symbols:
            return
        async with self._throttle.lock():
            today = datetime.now(UTC).date()
            now = time.monotonic()
            if self._cache_day != today:
                self._cache.clear()
                self._cache_day = today
            if now < self._throttle.retry_at:
                return
            wanted = sorted({
                sym for sym in map(str.upper, symbols)
                if sym not in self._cache or self._cache[sym][0] <= now
            })
            if not wanted:
                return

            async with httpx.AsyncClient(timeout=10.0, auth=self._auth) as client:
                for start in range(0, len(wanted), _BATCH_SIZE):
                    batch = wanted[start : start + _BATCH_SIZE]
                    try:
                        events_by_symbol = await self._fetch_batch(client, batch, today)
                    except (httpx.HTTPError, ValueError, TypeError, AttributeError) as exc:
                        headers = exc.response.headers if isinstance(exc, httpx.HTTPStatusError) else {}
                        delay = self._throttle.back_off(
                            headers.get("Retry-After"), headers.get("X-RateLimit-Reset"),
                        )
                        logger.warning(
                            "corporate actions: batch of %d unavailable (%s); retry in %.0fs",
                            len(batch), type(exc).__name__, delay,
                        )
                        break
                    self._throttle.failures = 0
                    expires = time.monotonic() + _CACHE_SECONDS
                    for sym, events in events_by_symbol.items():
                        self._cache[sym] = (expires, events)

    async def _fetch_batch(
        self, client: Any, symbols: list[str], today: date,
    ) -> dict[str, list[CorporateEvent]]:
        params = {
            "symbols": ",".join(symbols),
            "start": today.isoformat(),
            "end": (today + timedelta(days=LOOKAHEAD_DAYS)).isoformat(),
            "limit": "1000",
        }
        events: dict[str, list[CorporateEvent]] = {sym: [] for sym in symbols}
        seen_tokens: set[str] = set()
        while True:
            response = await client.get(self._BASE, headers=self._headers, params=params)
            response.raise_for_status()
            payload = response.json()
            if not isinstance(payload, dict) or "corporate_actions" not in payload:
                raise ValueError("invalid corporate actions response")
            for sym in symbols:
                events[sym].extend(parse_corporate_actions(
                    payload, symbol=sym, require_symbol=len(symbols) > 1,
                ))
            token = payload.get("next_page_token")
            if not token:
                break
            if not isinstance(token, str) or token in seen_tokens:
                raise ValueError("invalid corporate actions page token")
            seen_tokens.add(token)
            params["page_token"] = token
        for rows in events.values():
            rows.sort(key=lambda event: event.effective_date)
        return events


def parse_corporate_actions(
    payload: dict[str, Any], *, symbol: str, require_symbol: bool = False,
) -> list[CorporateEvent]:
    """Map the API's ``{corporate_actions: {kind: [row, ...]}}`` shape to events.

    Split out from the fetch so the parser is testable against a captured
    response body without a network call — the shape is the part that
    breaks when the vendor changes something.
    """
    blocks = (payload or {}).get("corporate_actions") or {}
    out: list[CorporateEvent] = []
    for key, rows in blocks.items():
        kind = _KIND_BY_KEY.get(key, "other")
        for row in rows or []:
            row_symbol = str(row.get("symbol", "")).upper()
            if row_symbol != symbol.upper() and (row_symbol or require_symbol):
                continue
            when = _first_date(row)
            if when is None:
                continue
            rate = row.get("rate")
            detail = key.replace("_", " ").rstrip("s")
            if kind == "cash_dividend" and rate is not None:
                detail = f"cash dividend ${float(rate):.4f}"
                if row.get("special"):
                    detail += " (special)"
            out.append(
                CorporateEvent(
                    kind=kind,
                    effective_date=when,
                    detail=detail,
                    rate=float(rate) if rate is not None else None,
                )
            )
    return sorted(out, key=lambda e: e.effective_date)


def _first_date(row: dict[str, Any]) -> date | None:
    for key in _DATE_KEYS:
        raw = row.get(key)
        if raw:
            try:
                return date.fromisoformat(str(raw)[:10])
            except ValueError:
                continue
    return None


def corporate_actions_provider_from_env() -> AlpacaCorporateActionsProvider | None:
    """Real provider when Alpaca data keys are set; otherwise None."""
    import os

    api_key = os.environ.get("ALPACA_API_KEY", "").strip()
    secret = os.environ.get("ALPACA_SECRET_KEY", "").strip()
    if not api_key or not secret:
        return None
    return AlpacaCorporateActionsProvider(api_key, secret)
