"""INDmoney (INDstocks API) adapter: NSE/BSE delivery equity (CNC) only.

Source of every path and field name: https://api-docs.indstocks.com
(Conventions, Users, Instruments, Market Quotes, Orders, Portfolio, Errors),
read 2026-12-22 from /llms-full.txt. Nothing here has run against a live
account. There is no sandbox. The Global (US) API is not used.

Auth: ``Authorization: <access token>`` (no "Bearer"). Tokens expire at
07:00 IST. Placing and cancelling need a whitelisted static IP.

Daily bars: GET /market/historical/1day. The docs do not say whether candles
are adjusted for splits or bonuses: treat that as unknown.

Orders name an instrument by ``security_id``, from the daily instruments CSV.

Idempotency: the broker has no client-order-id and does not deduplicate, so
``remarks`` carries a deterministic reference. The order book is searched for
it before submitting and after a submit whose outcome is unknown.
"""

from __future__ import annotations

import csv
import io
from dataclasses import replace
from datetime import UTC, datetime
from typing import Any

from broker.india import (
    IndiaBrokerError,
    IndiaCashBroker,
    IndiaNetworkError,
    UnsupportedOrder,
    cash_exchange,
    cash_symbol,
    day_windows,
    map_status,
    merge_positions,
    reference_id,
)
from broker.types import Order, OrderRequest, OrderStatus, OrderType, Position, Side
from broker.zerodha import IST, _tick_toward, split_symbol

DEFAULT_API_BASE = "https://api.indstocks.com"

# Orders, "Order Status Types", plus REJECTED from the place-order note.
_STATUS: dict[str, OrderStatus] = {
    "QUEUED": OrderStatus.SUBMITTED,
    "PROCESSING": OrderStatus.SUBMITTED,
    "INITIATED": OrderStatus.SUBMITTED,
    "O-PENDING": OrderStatus.ACCEPTED,
    "SL-PENDING": OrderStatus.ACCEPTED,
    "PENDING": OrderStatus.ACCEPTED,
    "MODIFIED": OrderStatus.ACCEPTED,
    "PARTIALLY FILLED": OrderStatus.PARTIALLY_FILLED,
    "SUCCESS": OrderStatus.FILLED,
    "CANCELLED": OrderStatus.CANCELED,
    "PARTIALLY FILLED - CANCELLED": OrderStatus.CANCELED,
    "EXPIRED": OrderStatus.EXPIRED,
    "PARTIALLY FILLED - EXPIRED": OrderStatus.EXPIRED,
    "ABORTED": OrderStatus.REJECTED,
    "FAILED": OrderStatus.REJECTED,
    "REJECTED": OrderStatus.REJECTED,
}
_DEAD = frozenset(
    s for s, v in _STATUS.items()
    if v in (OrderStatus.CANCELED, OrderStatus.EXPIRED, OrderStatus.REJECTED)
)
_DONE = _DEAD | {"SUCCESS"}


class IndmoneyError(IndiaBrokerError):
    pass


# "Max Range Per Call" for 1day is a year, and a wider window silently drops
# the start, so each request stays under it.
_DAY_CANDLE_WINDOW = 360

# Instrument master per IST day: {(exchange, symbol): (security_id, tick)}.
_instrument_cache: dict[str, dict[tuple[str, str], tuple[str, float]]] = {}


_index_cache: dict[str, list[tuple[str, str, str]]] = {}


def reset_instrument_cache_for_tests() -> None:
    _instrument_cache.clear()
    _index_cache.clear()


def parse_instruments(text: str) -> dict[tuple[str, str], tuple[str, float]]:
    """The ``source=equity`` CSV as (exchange, symbol) -> (security_id, tick in
    rupees). TICK_SIZE is in paise. Where a symbol has several series, EQ wins."""
    out: dict[tuple[str, str], tuple[str, float]] = {}
    rows = sorted(csv.DictReader(io.StringIO(text)), key=lambda r: r.get("SERIES") != "EQ")
    for row in rows:
        exchange = (row.get("EXCH") or "").strip().upper()
        security_id = (row.get("SECURITY_ID") or "").strip()
        series = (row.get("SERIES") or "").strip().upper()
        tick = float(row.get("TICK_SIZE") or 0) / 100 or 0.05
        trading = (row.get("TRADING_SYMBOL") or "").strip().upper().removesuffix(f"-{series}")
        for symbol in (trading, (row.get("SYMBOL_NAME") or "").strip().upper()):
            if exchange and security_id and symbol:
                out.setdefault((exchange, symbol), (security_id, tick))
    return out


def _ts(value: Any) -> datetime | None:
    try:
        parsed = datetime.fromisoformat(str(value))
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=IST)


def _number(value: Any) -> float:
    """Depth and order fields arrive as strings, some with commas."""
    return float(str(value).replace(",", "") or 0) if value not in (None, "") else 0.0


class IndmoneyBroker(IndiaCashBroker):
    name = "indmoney"
    label = "INDmoney"
    base_url = DEFAULT_API_BASE
    error_class = IndmoneyError

    def _headers(self) -> dict[str, str]:
        return {"Authorization": self._access_token, "Content-Type": "application/json"}

    async def _call(self, method: str, path: str, *, order: bool = False, **kwargs: Any) -> Any:
        """``data`` of a success. The HTTP status is checked first: error
        bodies come in several shapes."""
        resp = await self._send(method, path, order=order, **kwargs)
        data = self._json(resp)
        if resp.status_code >= 400 or data.get("status") == "error" or data.get("success") is False:
            reason = data.get("message") or data.get("debug_info") or data.get("error") or "request failed"
            error = IndmoneyError(self._scrub(
                f"INDmoney HTTP {resp.status_code} {data.get('error_type', '')}: {reason}"))
            saved = data.get("data")
            error.order_id = saved.get("order_id") if isinstance(saved, dict) else None  # type: ignore[attr-defined]
            error.status_code = resp.status_code  # type: ignore[attr-defined]
            raise error
        return data.get("data")

    # ── Instruments and market data ──────────────────────────────────

    async def _instruments_map(self) -> dict[tuple[str, str], tuple[str, float]]:
        day = datetime.now(IST).date().isoformat()
        if day not in _instrument_cache:
            resp = await self._send("GET", "/market/instruments?source=equity")
            if resp.status_code >= 400:
                raise IndmoneyError(f"INDmoney instruments: HTTP {resp.status_code}")
            parsed = parse_instruments(resp.text)
            if not parsed:
                raise IndmoneyError("INDmoney instruments file had no rows")
            _instrument_cache.clear()
            _instrument_cache[day] = parsed
        return _instrument_cache[day]

    async def _instrument(self, exchange: str, tradingsymbol: str) -> tuple[str, float]:
        found = (await self._instruments_map()).get((exchange, tradingsymbol))
        if found is None:
            raise IndmoneyError(f"INDmoney has no instrument {exchange}:{tradingsymbol}")
        return found

    async def _symbol_of(self, security_id: str, exchange: str, fallback: str) -> str:
        for (exch, symbol), (sid, _tick_size) in (await self._instruments_map()).items():
            if sid == security_id and exch == exchange:
                return f"{exch}:{symbol}"
        return f"{exchange}:{fallback.upper()}"

    async def _scrips(self, symbols: list[str]) -> dict[str, str]:
        """{NSE_<security_id>: NSE:SYMBOL}."""
        out = {}
        for symbol in symbols:
            exchange, tradingsymbol = split_symbol(symbol)
            security_id, _tick_size = await self._instrument(exchange, tradingsymbol)
            out[f"{exchange}_{security_id}"] = f"{exchange}:{tradingsymbol}"
        return out

    async def _indices(self) -> list[tuple[str, str, str]]:
        """(exchange, index name, security_id). The index file is read by
        position: its second column is labelled SEGMENT but holds the name."""
        day = datetime.now(IST).date().isoformat()
        if day not in _index_cache:
            resp = await self._send("GET", "/market/instruments?source=index")
            if resp.status_code >= 400:
                raise IndmoneyError(f"INDmoney index instruments: HTTP {resp.status_code}")
            rows = [r for r in csv.reader(io.StringIO(resp.text)) if len(r) >= 3][1:]
            _index_cache.clear()
            _index_cache[day] = [(r[0].strip().upper(), r[1].strip().upper(), r[2].strip())
                                 for r in rows]
        return _index_cache[day]

    async def instruments(self, exchange: str) -> list[dict[str, Any]]:
        """Rows in the shape ``KiteDailyBarsProvider`` reads; the token is the
        scrip code historical data takes (NSE_2885, NIDX_40000001)."""
        exchange = cash_exchange(exchange, broker=self.label)
        index_prefix = {"NSE": "NIDX", "BSE": "BIDX"}[exchange]
        rows = [
            {"tradingsymbol": symbol, "instrument_token": f"{exchange}_{security_id}",
             "lot_size": 1, "tick_size": tick}
            for (x, symbol), (security_id, tick) in (await self._instruments_map()).items()
            if x == exchange
        ]
        rows += [
            {"tradingsymbol": name, "instrument_token": f"{index_prefix}_{security_id}",
             "lot_size": 1, "tick_size": 0.05}
            for x, name, security_id in await self._indices() if x == exchange
        ]
        return rows

    async def historical_daily(
        self, instrument_token: str, *, start: datetime, end: datetime
    ) -> list[tuple[datetime, float, float, float, float, float]]:
        """Daily candles (time, open, high, low, close, volume), oldest first.
        Request times are epoch milliseconds; candle ``ts`` is epoch seconds."""
        out: dict[int, tuple[datetime, float, float, float, float, float]] = {}
        for lo, hi in day_windows(start, end, _DAY_CANDLE_WINDOW):
            data = await self._call(
                "GET",
                f"/market/historical/1day?scrip-codes={instrument_token}"
                f"&start_time={int(lo.timestamp() * 1000)}&end_time={int(hi.timestamp() * 1000)}",
            ) or {}
            if instrument_token not in data:
                raise IndmoneyError(f"INDmoney has no candles for {instrument_token}")
            for c in data[instrument_token].get("candles") or []:
                ts = int(c["ts"])
                out[ts] = (datetime.fromtimestamp(ts, UTC), float(c["o"]), float(c["h"]),
                           float(c["l"]), float(c["c"]), float(c["v"]))
        return [out[k] for k in sorted(out)]

    async def quotes(self, symbols: list[str]) -> dict[str, dict[str, Any]]:
        """GET /market/quotes/full, reshaped to ``last_price`` + ``depth``
        with buy/sell levels. A symbol with no quote is absent."""
        scrips = await self._scrips(symbols)
        if not scrips:
            return {}
        data = await self._call("GET", f"/market/quotes/full?scrip-codes={','.join(scrips)}") or {}
        out: dict[str, dict[str, Any]] = {}
        for code, symbol in scrips.items():
            row = data.get(code)
            if not row:
                continue
            levels = (((row.get("market_depth") or {}).get(code) or {}).get("depth")) or []
            out[symbol] = {
                "last_price": _number(row.get("live_price")),
                "depth": {
                    side: [{"price": _number((lvl.get(side) or {}).get("price"))} for lvl in levels]
                    for side in ("buy", "sell")
                },
            }
        return out

    async def _ltp(self, symbols: list[str]) -> dict[str, float]:
        scrips = await self._scrips(symbols)
        if not scrips:
            return {}
        data = await self._call("GET", f"/market/quotes/ltp?scrip-codes={','.join(scrips)}") or {}
        out = {sym: _number((data.get(code) or {}).get("live_price")) for code, sym in scrips.items()}
        missing = [s for s, price in out.items() if not price]
        if missing:
            raise IndmoneyError(f"INDmoney gave no price for {', '.join(missing)[:120]}")
        return out

    # ── Orders ───────────────────────────────────────────────────────

    async def _order_book(self) -> list[dict[str, Any]]:
        rows = await self._call("GET", "/order-book") or []
        return [r for r in rows if str(r.get("segment", "")).upper() == "EQUITY"]

    async def _find(self, ref: str) -> Order | None:
        for raw in await self._order_book():
            if raw.get("remarks") != ref:
                continue
            dead = str(raw.get("status", "")).upper() in _DEAD
            if dead and not _number(raw.get("traded_qty")):
                continue
            return await self._order(raw)
        return None

    async def place_order(self, request: OrderRequest) -> Order:
        exchange, tradingsymbol = cash_symbol(request, broker=self.label)
        if request.order_type not in (OrderType.MARKET, OrderType.LIMIT):
            raise UnsupportedOrder("INDmoney regular orders are LIMIT or MARKET only")
        if not request.client_order_id:
            raise IndmoneyError("client_order_id is required (it is what prevents a double order)")
        await self._check_order_gate()
        ref = reference_id(request.client_order_id)
        existing = await self._find(ref)
        if existing is not None:
            return replace(existing, client_order_id=request.client_order_id)

        security_id, tick = await self._instrument(exchange, tradingsymbol)
        buying = request.side is Side.BUY
        body: dict[str, Any] = {
            "txn_type": "BUY" if buying else "SELL",
            "exchange": exchange,
            "segment": "EQUITY",
            "product": "CNC",
            "order_type": request.order_type.value,
            "validity": "DAY",
            "security_id": security_id,
            "qty": request.qty,
            "remarks": ref,
        }
        if request.order_type is OrderType.LIMIT:
            body["limit_price"] = _tick_toward(request.limit_price, up=buying, tick=tick)  # type: ignore[arg-type]

        try:
            placed = await self._call("POST", "/order", order=True, json=body)
            order_id = str(placed["order_id"])
        except (IndiaNetworkError, IndmoneyError) as exc:
            # A 512 may carry the saved order's id; any 5xx or a lost
            # connection means the order may exist. Never blindly resubmit.
            order_id = str(getattr(exc, "order_id", None) or "")
            if not order_id:
                unknown = isinstance(exc, IndiaNetworkError) or getattr(exc, "status_code", 0) >= 500
                found = await self._find(ref) if unknown else None
                if found is None:
                    raise
                return replace(found, client_order_id=request.client_order_id)
        order = await self.get_order(order_id)
        return replace(order, client_order_id=request.client_order_id)

    async def get_order(self, broker_order_id: str) -> Order:
        # The docs take order_id and segment as a JSON body on this GET.
        raw = await self._call(
            "GET", "/order", json={"order_id": broker_order_id, "segment": "EQUITY"}
        )
        return await self._order(raw)

    async def cancel_order(self, broker_order_id: str) -> Order:
        await self._call(
            "POST", "/order/cancel", order=True,
            json={"order_id": broker_order_id, "segment": "EQUITY"},
        )
        return await self.get_order(broker_order_id)

    async def cancel_open_orders(self, symbol: str) -> int:
        exchange, tradingsymbol = split_symbol(symbol)
        security_id, _tick_size = await self._instrument(exchange, tradingsymbol)
        canceled = 0
        for raw in await self._order_book():
            if (str(raw.get("security_id")) != security_id
                    or str(raw.get("exchange", "")).upper() != exchange
                    or str(raw.get("status", "")).upper() in _DONE
                    or not str(raw.get("id", "")).startswith("EQ-")):
                continue
            try:
                await self.cancel_order(str(raw["id"]))
                canceled += 1
            except IndiaBrokerError:
                continue
        return canceled

    async def _order(self, raw: dict[str, Any]) -> Order:
        filled = int(_number(raw.get("traded_qty")))
        status = map_status(_STATUS, raw.get("status"), filled=filled, broker=self.label)
        avg = _number(raw.get("traded_price"))
        exchange = str(raw.get("exchange") or "NSE").upper()
        return Order(
            broker_order_id=str(raw.get("id", "")),
            client_order_id=raw.get("remarks") or None,
            symbol=await self._symbol_of(
                str(raw.get("security_id", "")), exchange, str(raw.get("name", ""))),
            side=Side(str(raw.get("txn_type", "")).upper()),
            qty=int(_number(raw.get("requested_qty"))),
            filled_qty=filled,
            avg_fill_price=avg if avg > 0 and filled > 0 else None,
            status=status,
            submitted_at=_ts(raw.get("created_at")) or datetime.now(UTC),
            filled_at=_ts(raw.get("updated_at")) if status is OrderStatus.FILLED else None,
            raw={k: str(v) for k, v in raw.items()},
        )

    # ── Positions and account ────────────────────────────────────────

    async def list_positions(self) -> list[Position]:
        """Holdings (``total_qty``) plus today's equity positions (``net_qty``),
        merged per symbol."""
        rows: list[tuple[str, int, float]] = []
        for h in await self._call("GET", "/portfolio/holdings") or []:
            symbol = str(h["symbol"]).upper()
            known = await self._instruments_map()
            # Holdings carry no exchange: match the security id, NSE first.
            exchange = next(
                (x for x in ("NSE", "BSE")
                 if known.get((x, symbol), ("", 0))[0] == str(h.get("security_id"))), "NSE")
            rows.append((f"{exchange}:{symbol}", int(_number(h.get("total_qty"))),
                         _number(h.get("avg_price"))))
        for p in await self._call("GET", "/portfolio/positions?segment=equity") or []:
            symbol = f"{str(p.get('exchange') or 'NSE').upper()}:{str(p['symbol']).upper()}"
            rows.append((symbol, int(_number(p.get("net_qty"))), _number(p.get("avg_price"))))
        live = [r for r in rows if r[1] != 0]
        prices = await self._ltp(sorted({r[0] for r in live}))
        return merge_positions((s, q, avg, prices[s]) for s, q, avg in live)

    async def _funds(self) -> dict[str, Any]:
        return await self._call("GET", "/funds") or {}

    async def get_buying_power(self) -> float:
        return float((await self._funds())["detailed_avl_balance"]["eq_cnc"])

    async def get_account_equity(self) -> float:
        """Cash available for delivery plus the value of what is held."""
        cash = await self.get_buying_power()
        return cash + sum(p.market_value for p in await self.list_positions())

    async def get_account_number(self) -> str | None:
        """The exchange client code (``ucc``) from GET /user/profile."""
        profile = await self._call("GET", "/user/profile") or {}
        value = profile.get("ucc") or profile.get("user_id")
        return str(value) if value else None
