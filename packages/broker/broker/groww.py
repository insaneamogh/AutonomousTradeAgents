"""Groww Trading API adapter: NSE/BSE delivery equity (CASH, CNC) only.

Source of every path and field name: https://groww.in/trade-api/docs/curl
(Introduction, Orders, Portfolio, Margin, Live Data, User) and
/python-sdk/annexures (status values), read 2026-12-22. Nothing here has run
against a live Groww account. There is no sandbox.

Daily bars: GET /v1/historical/candles (/curl/backtesting; the older
/historical/candle/range is deprecated), symbols from the public instruments
CSV (/curl/instruments). The docs do not say whether candles are adjusted for
splits or bonuses: treat that as unknown.

Auth: ``Authorization: Bearer <access token>``. The token is made from an API
key plus secret (approved daily on Groww's API keys page) or a TOTP token, and
expires daily at 06:00.

Idempotency: ``order_reference_id`` is derived from ``client_order_id``
(``reference_id``). Today's order list is searched for it before submitting,
and after a submit whose outcome is unknown; Groww also refuses a repeated id
with error GA007.
"""

from __future__ import annotations

import csv
import hashlib
import io
import time as _time
from dataclasses import replace
from datetime import UTC, datetime
from typing import Any
from urllib.parse import quote, urlencode

import httpx

from broker.india import (
    IndiaBrokerError,
    IndiaCashBroker,
    IndiaNetworkError,
    cash_exchange,
    cash_symbol,
    day_windows,
    map_status,
    merge_positions,
    reference_id,
)
from broker.types import Order, OrderRequest, OrderStatus, OrderType, Position, Side
from broker.zerodha import IST, _tick, _tick_toward, split_symbol

DEFAULT_API_BASE = "https://api.groww.in"
INSTRUMENTS_URL = "https://growwapi-assets.groww.in/instruments/instrument.csv"
# "Backtesting Data Limits": 1 day candles, at most 180 days per request.
_DAY_CANDLE_WINDOW = 180

_TYPE_TO_GROWW = {
    OrderType.MARKET: "MARKET",
    OrderType.LIMIT: "LIMIT",
    OrderType.STOP: "SL_M",
    OrderType.STOP_LIMIT: "SL",
}

# Annexures "Order Status", plus OPEN, which only the Orders page's example
# responses use.
_STATUS: dict[str, OrderStatus] = {
    "NEW": OrderStatus.SUBMITTED,
    "ACKED": OrderStatus.SUBMITTED,
    "OPEN": OrderStatus.ACCEPTED,
    "TRIGGER_PENDING": OrderStatus.ACCEPTED,
    "APPROVED": OrderStatus.ACCEPTED,
    "CANCELLATION_REQUESTED": OrderStatus.ACCEPTED,
    "MODIFICATION_REQUESTED": OrderStatus.ACCEPTED,
    "REJECTED": OrderStatus.REJECTED,
    "FAILED": OrderStatus.REJECTED,
    "CANCELLED": OrderStatus.CANCELED,
    "EXECUTED": OrderStatus.FILLED,
    "DELIVERY_AWAITED": OrderStatus.FILLED,
    "COMPLETED": OrderStatus.FILLED,
}
_DEAD = frozenset({"REJECTED", "FAILED", "CANCELLED"})
_DONE = _DEAD | {"EXECUTED", "DELIVERY_AWAITED", "COMPLETED"}
_DUPLICATE_REFERENCE = "GA007"


class GrowwError(IndiaBrokerError):
    def __init__(self, message: str, code: str | None = None) -> None:
        super().__init__(message)
        self.code = code


# Instruments CSV per IST day: {(exchange, symbol): (groww_symbol, tick)}.
_instrument_cache: dict[str, dict[tuple[str, str], tuple[str, float]]] = {}


def reset_instrument_cache_for_tests() -> None:
    _instrument_cache.clear()


def parse_instruments(text: str) -> dict[tuple[str, str], tuple[str, float]]:
    """CASH rows of the instruments CSV. An index is also keyed by its name
    ("NIFTY 50"), which is how the rest of the app writes it."""
    out: dict[tuple[str, str], tuple[str, float]] = {}
    for row in csv.DictReader(io.StringIO(text)):
        if row.get("segment") != "CASH":
            continue
        exchange = (row.get("exchange") or "").upper()
        value = (row.get("groww_symbol") or "", float(row.get("tick_size") or 0) or 0.05)
        names = [row.get("trading_symbol")]
        if row.get("instrument_type") == "IDX":
            names.append(row.get("name"))
        for name in names:
            if exchange and name and value[0]:
                out[(exchange, name.upper())] = value
    return out


def checksum(api_secret: str, timestamp: str) -> str:
    """SHA256 hex of secret followed by the epoch-seconds timestamp."""
    return hashlib.sha256(f"{api_secret}{timestamp}".encode()).hexdigest()


async def request_access_token(
    *,
    api_key: str,
    api_secret: str | None = None,
    totp: str | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
    base_url: str = DEFAULT_API_BASE,
) -> dict[str, Any]:
    """POST /v1/token/api/access. Returns the body with ``token``, ``expiry``."""
    if bool(api_secret) == bool(totp):
        raise GrowwError("give either the API secret or a TOTP code, not both")
    if totp:
        body = {"key_type": "totp", "totp": totp}
    else:
        stamp = str(int(_time.time()))
        body = {"key_type": "approval", "checksum": checksum(api_secret or "", stamp),
                "timestamp": stamp}
    async with httpx.AsyncClient(base_url=base_url, transport=transport, timeout=10.0) as client:
        try:
            resp = await client.post(
                "/v1/token/api/access", json=body,
                headers={"Authorization": f"Bearer {api_key}"},
            )
        except httpx.HTTPError as exc:
            raise GrowwError(f"network error reaching Groww: {type(exc).__name__}") from None
    try:
        data = resp.json()
    except ValueError:
        raise GrowwError(f"Groww returned non-JSON (HTTP {resp.status_code})") from None
    if isinstance(data, dict) and isinstance(data.get("payload"), dict):
        data = data["payload"]
    if resp.status_code >= 400 or not isinstance(data, dict) or not data.get("token"):
        # The message is deliberately ours: the broker's could echo the key.
        raise GrowwError(
            f"Groww refused the token request (HTTP {resp.status_code}). Check the key and "
            "secret or TOTP code, and approve the key for today on Groww's API keys page."
        )
    return data


def _ts(value: Any) -> datetime | None:
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=IST)


class GrowwBroker(IndiaCashBroker):
    name = "groww"
    label = "Groww"
    base_url = DEFAULT_API_BASE
    error_class = GrowwError

    def _headers(self) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {self._access_token}",
            "Accept": "application/json",
            "X-API-VERSION": "1.0",
        }

    async def _call(self, method: str, path: str, *, order: bool = False, **kwargs: Any) -> Any:
        """Unwraps ``{status: SUCCESS, payload}``; FAILURE raises GrowwError."""
        resp = await self._send(method, path, order=order, **kwargs)
        data = self._json(resp)
        if resp.status_code >= 400 or data.get("status") != "SUCCESS":
            error = data.get("error") or {}
            code = error.get("code")
            raise GrowwError(
                self._scrub(f"Groww {code or resp.status_code}: {error.get('message', 'request failed')}"),
                code,
            )
        return data.get("payload") or {}

    # ── Instruments and daily bars ───────────────────────────────────

    async def _instruments_map(self) -> dict[tuple[str, str], tuple[str, float]]:
        day = datetime.now(IST).date().isoformat()
        if day not in _instrument_cache:
            # A public file on another host: no token goes with it.
            async with httpx.AsyncClient(transport=self._transport, timeout=60.0) as client:
                try:
                    resp = await client.get(INSTRUMENTS_URL)
                except httpx.HTTPError as exc:
                    raise GrowwError(
                        f"Groww instruments file unreachable: {type(exc).__name__}") from None
            parsed = parse_instruments(resp.text) if resp.status_code < 400 else {}
            if not parsed:
                raise GrowwError(f"Groww instruments file unreadable (HTTP {resp.status_code})")
            _instrument_cache.clear()
            _instrument_cache[day] = parsed
        return _instrument_cache[day]

    async def instruments(self, exchange: str) -> list[dict[str, Any]]:
        """Rows in the shape ``KiteDailyBarsProvider`` reads."""
        exchange = cash_exchange(exchange, broker=self.label)
        return [
            {"tradingsymbol": symbol, "instrument_token": f"{exchange}:{groww_symbol}",
             "lot_size": 1, "tick_size": tick}
            for (x, symbol), (groww_symbol, tick) in (await self._instruments_map()).items()
            if x == exchange
        ]

    async def historical_daily(
        self, instrument_token: str, *, start: datetime, end: datetime
    ) -> list[tuple[datetime, float, float, float, float, float]]:
        """Daily candles (time, open, high, low, close, volume), oldest first."""
        exchange, groww_symbol = str(instrument_token).split(":", 1)
        out: dict[datetime, tuple[datetime, float, float, float, float, float]] = {}
        for lo, hi in day_windows(start, end, _DAY_CANDLE_WINDOW):
            fmt = "%Y-%m-%d %H:%M:%S"
            query = urlencode({
                "exchange": exchange, "segment": "CASH", "groww_symbol": groww_symbol,
                "start_time": lo.astimezone(IST).strftime(fmt),
                "end_time": hi.astimezone(IST).strftime(fmt), "candle_interval": "1day",
            })
            payload = await self._call("GET", f"/v1/historical/candles?{query}")
            for c in payload.get("candles") or []:
                at = _ts(c[0])
                if at is None or any(v is None for v in c[1:6]):
                    continue
                out[at] = (at, float(c[1]), float(c[2]), float(c[3]), float(c[4]), float(c[5]))
        return [out[k] for k in sorted(out)]

    # ── Orders ───────────────────────────────────────────────────────

    async def _todays_orders(self) -> list[dict[str, Any]]:
        rows: list[dict[str, Any]] = []
        for page in range(20):
            payload = await self._call(
                "GET", f"/v1/order/list?segment=CASH&page={page}&page_size=100"
            )
            batch = payload.get("order_list") or []
            rows.extend(batch)
            if len(batch) < 100:
                return rows
        raise GrowwError("Groww order list did not end after 2000 orders")

    async def _find(self, ref: str, *, include_dead: bool = False) -> Order | None:
        for raw in await self._todays_orders():
            if raw.get("order_reference_id") != ref:
                continue
            dead = str(raw.get("order_status", "")).upper() in _DEAD
            if dead and not include_dead and not int(raw.get("filled_quantity") or 0):
                continue
            return self._order(raw)
        return None

    async def place_order(self, request: OrderRequest) -> Order:
        exchange, tradingsymbol = cash_symbol(request, broker=self.label)
        if not request.client_order_id:
            raise GrowwError("client_order_id is required (it is what prevents a double order)")
        await self._check_order_gate()
        ref = reference_id(request.client_order_id)
        existing = await self._find(ref)
        if existing is not None:
            return replace(existing, client_order_id=request.client_order_id)

        buying = request.side is Side.BUY
        found = (await self._instruments_map()).get((exchange, tradingsymbol))
        if found is None:
            raise GrowwError(f"Groww has no instrument {exchange}:{tradingsymbol}")
        tick = found[1]
        body: dict[str, Any] = {
            "trading_symbol": tradingsymbol,
            "quantity": request.qty,
            "validity": "DAY",
            "exchange": exchange,
            "segment": "CASH",
            "product": "CNC",
            "order_type": _TYPE_TO_GROWW[request.order_type],
            "transaction_type": "BUY" if buying else "SELL",
            "order_reference_id": ref,
        }
        if request.order_type in (OrderType.LIMIT, OrderType.STOP_LIMIT):
            body["price"] = _tick_toward(request.limit_price, up=buying, tick=tick)  # type: ignore[arg-type]
        if request.order_type in (OrderType.STOP, OrderType.STOP_LIMIT):
            body["trigger_price"] = _tick(request.stop_price, tick)  # type: ignore[arg-type]

        try:
            placed = await self._call("POST", "/v1/order/create", order=True, json=body)
        except (IndiaNetworkError, GrowwError) as exc:
            duplicate = getattr(exc, "code", None) == _DUPLICATE_REFERENCE
            if not (duplicate or isinstance(exc, IndiaNetworkError)):
                raise
            found = await self._find(ref, include_dead=duplicate)
            if found is None:
                raise
            return replace(found, client_order_id=request.client_order_id)
        order = await self.get_order(str(placed["groww_order_id"]))
        return replace(order, client_order_id=request.client_order_id)

    async def get_order(self, broker_order_id: str) -> Order:
        raw = await self._call(
            "GET", f"/v1/order/detail/{quote(broker_order_id, safe='')}?segment=CASH"
        )
        return self._order(raw)

    async def cancel_order(self, broker_order_id: str) -> Order:
        await self._call(
            "POST", "/v1/order/cancel", order=True,
            json={"segment": "CASH", "groww_order_id": broker_order_id},
        )
        return await self.get_order(broker_order_id)

    async def cancel_open_orders(self, symbol: str) -> int:
        exchange, tradingsymbol = split_symbol(symbol)
        canceled = 0
        for raw in await self._todays_orders():
            if (str(raw.get("trading_symbol", "")).upper() != tradingsymbol
                    or str(raw.get("exchange", "")).upper() != exchange
                    or str(raw.get("order_status", "")).upper() in _DONE):
                continue
            try:
                await self.cancel_order(str(raw["groww_order_id"]))
                canceled += 1
            except IndiaBrokerError:
                continue
        return canceled

    def _order(self, raw: dict[str, Any]) -> Order:
        filled = int(float(raw.get("filled_quantity") or 0))
        status = map_status(_STATUS, raw.get("order_status"), filled=filled, broker=self.label)
        avg = float(raw.get("average_fill_price") or 0)
        return Order(
            broker_order_id=str(raw.get("groww_order_id", "")),
            client_order_id=raw.get("order_reference_id") or None,
            symbol=f"{str(raw.get('exchange', 'NSE')).upper()}:{str(raw.get('trading_symbol', '')).upper()}",
            side=Side(str(raw.get("transaction_type", "")).upper()),
            qty=int(float(raw.get("quantity") or 0)),
            filled_qty=filled,
            avg_fill_price=avg if avg > 0 and filled > 0 else None,
            status=status,
            submitted_at=_ts(raw.get("created_at")) or datetime.now(UTC),
            filled_at=_ts(raw.get("exchange_time")) if status is OrderStatus.FILLED else None,
            raw={k: str(v) for k, v in raw.items()},
        )

    # ── Market data ──────────────────────────────────────────────────

    async def quotes(self, symbols: list[str]) -> dict[str, dict[str, Any]]:
        """GET /v1/live-data/quote per symbol: ``last_price`` and ``depth``."""
        out: dict[str, dict[str, Any]] = {}
        for symbol in symbols:
            exchange, tradingsymbol = split_symbol(symbol)
            payload = await self._call(
                "GET",
                f"/v1/live-data/quote?exchange={exchange}&segment=CASH"
                f"&trading_symbol={quote(tradingsymbol, safe='')}",
            )
            out[f"{exchange}:{tradingsymbol}"] = payload
        return out

    async def _ltp(self, symbols: list[str]) -> dict[str, float]:
        """GET /v1/live-data/ltp, 50 per call, keyed NSE_SYMBOL."""
        out: dict[str, float] = {}
        for i in range(0, len(symbols), 50):
            keys = ",".join(quote(s.replace(":", "_", 1), safe="") for s in symbols[i:i + 50])
            payload = await self._call(
                "GET", f"/v1/live-data/ltp?segment=CASH&exchange_symbols={keys}"
            )
            out.update({k.replace("_", ":", 1): float(v) for k, v in payload.items()})
        missing = [s for s in symbols if not out.get(s)]
        if missing:
            raise GrowwError(f"Groww gave no price for {', '.join(missing)[:120]}")
        return out

    # ── Positions and account ────────────────────────────────────────

    async def list_positions(self) -> list[Position]:
        """Demat holdings plus today's CASH positions, merged per symbol.

        Holdings carry no exchange: they are read as NSE. A CNC position's
        carried-forward quantity is already in holdings, so only the rest
        (``quantity - net_carry_forward_quantity``) is added."""
        rows: list[tuple[str, int, float]] = []
        holdings = (await self._call("GET", "/v1/holdings/user")).get("holdings") or []
        for h in holdings:
            rows.append((f"NSE:{str(h['trading_symbol']).upper()}",
                         int(float(h.get("quantity") or 0)), float(h.get("average_price") or 0)))
        payload = await self._call("GET", "/v1/positions/user?segment=CASH")
        for p in payload.get("positions") or []:
            qty = int(float(p.get("quantity") or 0))
            if str(p.get("product", "")).upper() == "CNC":
                qty -= int(float(p.get("net_carry_forward_quantity") or 0))
            rows.append((f"{str(p.get('exchange') or 'NSE').upper()}:{str(p['trading_symbol']).upper()}",
                         qty, float(p.get("net_price") or 0)))
        live = [r for r in rows if r[1] != 0]
        prices = await self._ltp(sorted({r[0] for r in live}))
        return merge_positions((s, q, avg, prices[s]) for s, q, avg in live)

    async def get_account_equity(self) -> float:
        """Clear cash plus the market value of what is held (rupees)."""
        margin = await self._call("GET", "/v1/margins/detail/user")
        return float(margin["clear_cash"]) + sum(p.market_value for p in await self.list_positions())

    async def get_buying_power(self) -> float:
        margin = await self._call("GET", "/v1/margins/detail/user")
        return float(margin["equity_margin_details"]["cnc_balance_available"])

    async def get_account_number(self) -> str | None:
        """The exchange client code (``ucc``) from GET /v1/user/detail."""
        profile = await self._call("GET", "/v1/user/detail")
        value = profile.get("ucc") or profile.get("vendor_user_id")
        return str(value) if value else None
