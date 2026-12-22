"""Groww and INDmoney adapters against the documented payloads (MockTransport).

Payloads are the examples from groww.in/trade-api/docs/curl and
api-docs.indstocks.com, read 2026-12-22. No test reaches a real broker.
"""

from __future__ import annotations

import hashlib
import json
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import pytest

from broker import groww, indmoney
from broker.groww import GrowwBroker, GrowwError
from broker.india import (
    IndiaBrokerError,
    IndiaNetworkError,
    PaperModeOrderRefused,
    UnsupportedOrder,
    reference_id,
)
from broker.indmoney import IndmoneyBroker, IndmoneyError
from broker.types import OrderRequest, OrderStatus, OrderType, Side, TimeInForce
from broker.zerodha import ZerodhaBroker

TOKEN = "tok-SECRET-123456"
CID = "agent-exec-0f8fad5b-d9cb-469f-a165-70867728950e"
REF = reference_id(CID)


@pytest.fixture(autouse=True)
def _env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("INDIA_PAPER", raising=False)
    monkeypatch.delenv("ZERODHA_PAPER", raising=False)
    indmoney.reset_instrument_cache_for_tests()
    groww.reset_instrument_cache_for_tests()


_GROWW_CSV = (
    "exchange,exchange_token,trading_symbol,groww_symbol,name,instrument_type,segment,tick_size\n"
    "NSE,3787,WIPRO,NSE-WIPRO,Wipro,EQ,CASH,0.1\n"
    "NSE,2885,RELIANCE,NSE-RELIANCE,Reliance Industries,EQ,CASH,0.1\n"
    "NSE,NIFTY,NIFTY,NSE-NIFTY,NIFTY 50,IDX,CASH,\n"
    "NSE,1,WIPRO26FUT,NSE-WIPRO-Fut,,FUT,FNO,0.05\n"
)
_INDEX_CSV = "EXCH,SEGMENT,SECURITY_ID\nNSE,NIFTY 50,40000001\n"


def _request(**kw: Any) -> OrderRequest:
    base = {"symbol": "NSE:WIPRO", "side": Side.BUY, "qty": 100, "order_type": OrderType.LIMIT,
            "limit_price": 250.02, "client_order_id": CID}
    return OrderRequest(**{**base, **kw})


def test_reference_id_is_deterministic_and_fits_groww() -> None:
    assert reference_id(CID) == REF and REF.isalnum() and 8 <= len(REF) <= 20
    assert reference_id(CID + "1") != REF


# ── Groww ────────────────────────────────────────────────────────────

def _g(payload: Any) -> httpx.Response:
    return httpx.Response(200, json={"status": "SUCCESS", "payload": payload})


def _g_order(**kw: Any) -> dict[str, Any]:
    return {
        "groww_order_id": "GMK39038RDT490CCVRO", "trading_symbol": "WIPRO",
        "order_status": "OPEN", "remark": "Order placed successfully", "quantity": 100,
        "price": 2500, "trigger_price": 2450, "filled_quantity": 0, "remaining_quantity": 100,
        "average_fill_price": 0, "validity": "DAY", "exchange": "NSE", "order_type": "LIMIT",
        "transaction_type": "BUY", "segment": "CASH", "product": "CNC",
        "created_at": "2023-10-01T10:15:30", "exchange_time": "2023-10-01T10:15:30",
        "order_reference_id": REF, **kw,
    }


class _Groww:
    """A fake Groww: an order book plus a scriptable create."""

    def __init__(self, *, book: list[dict] | None = None, create: str = "ok") -> None:
        self.book = list(book or [])
        self.create = create
        self.calls: list[tuple[str, str, Any]] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == "/instruments/instrument.csv":
            assert "Authorization" not in request.headers, "no token to the public file host"
            return httpx.Response(200, text=_GROWW_CSV)
        body = json.loads(request.content) if request.content else None
        self.calls.append((request.method, path, body))
        assert request.headers["Authorization"] == f"Bearer {TOKEN}"
        assert request.headers["X-API-VERSION"] == "1.0"
        assert TOKEN not in str(request.url)
        if path == "/v1/order/list":
            return _g({"order_list": self.book})
        if path == "/v1/order/create":
            row = _g_order(order_reference_id=body["order_reference_id"])
            if self.create == "ok":
                self.book.append(row)
                return _g({"groww_order_id": row["groww_order_id"], "order_status": "OPEN"})
            if self.create in ("timeout_landed", "timeout_lost"):
                if self.create == "timeout_landed":
                    self.book.append(row)
                raise httpx.ReadTimeout("timed out")
            if self.create == "duplicate":
                self.book.append(_g_order(order_status="REJECTED"))
                return httpx.Response(400, json={"status": "FAILURE", "error": {
                    "code": "GA007", "message": "Duplicate order reference id"}})
        if path.startswith("/v1/order/detail/"):
            return _g(self.book[-1])
        if path == "/v1/order/cancel":
            return _g({"groww_order_id": body["groww_order_id"], "order_status": "CANCELLED"})
        raise AssertionError(f"unexpected {request.method} {path}")

    def creates(self) -> list[Any]:
        return [b for m, p, b in self.calls if p == "/v1/order/create"]


def _groww(fake: Any, **kw: Any) -> GrowwBroker:
    return GrowwBroker(TOKEN, transport=httpx.MockTransport(fake), **kw)


async def test_groww_place_order_sends_the_documented_body() -> None:
    fake = _Groww()
    order = await _groww(fake).place_order(_request())
    assert fake.creates() == [{
        "trading_symbol": "WIPRO", "quantity": 100, "validity": "DAY", "exchange": "NSE",
        "segment": "CASH", "product": "CNC", "order_type": "LIMIT", "transaction_type": "BUY",
        "order_reference_id": REF, "price": 250.1,  # snapped up to the 0.10 tick
    }]
    assert order.broker_order_id == "GMK39038RDT490CCVRO"
    assert order.symbol == "NSE:WIPRO" and order.client_order_id == CID
    assert order.status is OrderStatus.ACCEPTED and order.avg_fill_price is None


@pytest.mark.parametrize("raw,filled,expected", [
    ("NEW", 0, OrderStatus.SUBMITTED), ("ACKED", 0, OrderStatus.SUBMITTED),
    ("TRIGGER_PENDING", 0, OrderStatus.ACCEPTED), ("APPROVED", 40, OrderStatus.PARTIALLY_FILLED),
    ("REJECTED", 0, OrderStatus.REJECTED), ("FAILED", 0, OrderStatus.REJECTED),
    ("CANCELLED", 0, OrderStatus.CANCELED), ("CANCELLATION_REQUESTED", 0, OrderStatus.ACCEPTED),
    ("MODIFICATION_REQUESTED", 0, OrderStatus.ACCEPTED), ("EXECUTED", 100, OrderStatus.FILLED),
    ("DELIVERY_AWAITED", 100, OrderStatus.FILLED), ("COMPLETED", 100, OrderStatus.FILLED),
])
async def test_groww_status_mapping(raw: str, filled: int, expected: OrderStatus) -> None:
    fake = _Groww(book=[_g_order(order_status=raw, filled_quantity=filled)])
    assert (await _groww(fake).get_order("X")).status is expected


@pytest.mark.parametrize("row", [
    _g_order(order_status="SOMETHING_NEW", filled_quantity=100),
    _g_order(order_status="EXECUTED", filled_quantity=0),
])
async def test_groww_unknown_or_contradictory_status_raises(row: dict) -> None:
    with pytest.raises(IndiaBrokerError):
        await _groww(_Groww(book=[row])).get_order("X")


async def test_groww_retry_returns_the_existing_order_without_resubmitting() -> None:
    fake = _Groww(book=[_g_order()])
    order = await _groww(fake).place_order(_request())
    assert order.broker_order_id == "GMK39038RDT490CCVRO" and fake.creates() == []


async def test_groww_timeout_looks_up_before_anything_else() -> None:
    landed = _Groww(create="timeout_landed")
    order = await _groww(landed).place_order(_request())
    assert order.status is OrderStatus.ACCEPTED and len(landed.creates()) == 1

    lost = _Groww(create="timeout_lost")
    with pytest.raises(IndiaNetworkError):
        await _groww(lost).place_order(_request())
    assert len(lost.creates()) == 1


async def test_groww_duplicate_reference_returns_that_order() -> None:
    fake = _Groww(create="duplicate")
    order = await _groww(fake).place_order(_request())
    assert order.status is OrderStatus.REJECTED and len(fake.creates()) == 1


async def test_groww_cancel_open_orders_skips_finished_ones() -> None:
    fake = _Groww(book=[_g_order(groww_order_id="DONE", order_status="EXECUTED", filled_quantity=100),
                        _g_order(groww_order_id="OTHER", trading_symbol="INFY"),
                        _g_order(groww_order_id="LIVE")])
    assert await _groww(fake).cancel_open_orders("NSE:WIPRO") == 1
    assert [b for m, p, b in fake.calls if p == "/v1/order/cancel"] == [
        {"segment": "CASH", "groww_order_id": "LIVE"}]


async def test_groww_positions_merge_holdings_and_todays_cnc_without_double_counting() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == "/v1/holdings/user":
            return _g({"holdings": [{"isin": "INE545U01014", "trading_symbol": "RELIANCE",
                                     "quantity": 10, "average_price": 100}]})
        if path == "/v1/positions/user":
            assert request.url.params["segment"] == "CASH"
            return _g({"positions": [{"trading_symbol": "RELIANCE", "exchange": "NSE",
                                      "quantity": 15, "net_carry_forward_quantity": 10,
                                      "net_price": 160, "product": "CNC"}]})
        if path == "/v1/live-data/ltp":
            assert request.url.params["exchange_symbols"] == "NSE_RELIANCE"
            return _g({"NSE_RELIANCE": 200.0})
        if path == "/v1/margins/detail/user":
            return _g({"clear_cash": 5000, "equity_margin_details": {"cnc_balance_available": 9000}})
        if path == "/v1/user/detail":
            return _g({"vendor_user_id": "d86890d1", "ucc": "924189"})
        raise AssertionError(path)

    broker = _groww(handler)
    [pos] = await broker.list_positions()
    assert (pos.symbol, pos.qty, pos.avg_entry_price, pos.market_value) == (
        "NSE:RELIANCE", 15, 120.0, 3000.0)
    assert await broker.get_account_equity() == 8000.0
    assert await broker.get_buying_power() == 9000.0
    assert await broker.get_account_number() == "924189"
    assert await broker.get_options_trading_level() is None


async def test_groww_token_request_checksum_and_totp() -> None:
    seen: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/v1/token/api/access"
        assert request.headers["Authorization"] == "Bearer KEY"
        seen.append(json.loads(request.content))
        return httpx.Response(200, json={"token": "t", "expiry": "2024-07-01T12:34:56"})

    transport = httpx.MockTransport(handler)
    await groww.request_access_token(api_key="KEY", api_secret="SEC", transport=transport)
    await groww.request_access_token(api_key="KEY", totp="123456", transport=transport)
    stamp = seen[0]["timestamp"]
    assert seen[0] == {"key_type": "approval", "timestamp": stamp,
                       "checksum": hashlib.sha256(f"SEC{stamp}".encode()).hexdigest()}
    assert seen[1] == {"key_type": "totp", "totp": "123456"}


# ── INDmoney ─────────────────────────────────────────────────────────

_CSV = (
    "EXCH,SEGMENT,SECURITY_ID,INSTRUMENT_NAME,TRADING_SYMBOL,TICK_SIZE,SERIES,SYMBOL_NAME\n"
    "NSE,E,3787,EQUITY,WIPRO-EQ,10,EQ,WIPRO\n"
    "NSE,E,18520,EQUITY,CUPID,5,EQ,CUPID\n"
    "BSE,E,500112,EQUITY,SBIN,5,A,SBIN\n"
)


def _i(data: Any) -> httpx.Response:
    return httpx.Response(200, json={"status": "success", "data": data})


def _i_order(**kw: Any) -> dict[str, Any]:
    return {
        "created_at": "2025-07-02T09:18:40.446948+05:30",
        "updated_at": "2025-07-02T09:18:40.498595+05:30", "security_id": "3787",
        "name": "Wipro Ltd", "id": "EQ-93586788", "txn_type": "BUY", "exchange": "NSE",
        "segment": "EQUITY", "product": "CNC", "order_type": "LIMIT", "validity": "DAY",
        "traded_qty": 0, "requested_qty": 100, "requested_price": "250.1", "traded_price": "",
        "status": "PENDING", "remarks": REF, **kw,
    }


class _Ind:
    def __init__(self, *, book: list[dict] | None = None, create: str = "ok") -> None:
        self.book = list(book or [])
        self.create = create
        self.calls: list[tuple[str, str, Any]] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path
        body = json.loads(request.content) if request.content else None
        self.calls.append((request.method, path, body))
        assert request.headers["Authorization"] == TOKEN
        assert TOKEN not in str(request.url)
        if path == "/market/instruments":
            assert request.url.params["source"] == "equity"
            return httpx.Response(200, text=_CSV)
        if path == "/order-book":
            return _i(self.book)
        if path == "/order" and request.method == "POST":
            row = _i_order(remarks=body["remarks"])
            if self.create == "ok":
                self.book.append(row)
                return _i({"order_id": row["id"], "order_status": "INITIATED"})
            if self.create == "timeout_landed":
                self.book.append(row)
                raise httpx.ReadTimeout("timed out")
            if self.create == "timeout_lost":
                raise httpx.ReadTimeout("timed out")
            if self.create == "512":
                self.book.append(row)
                return httpx.Response(512, json={
                    "status": "error", "error_type": "InternalServerException",
                    "message": "Unable to confirm order outcome; check the order before retrying",
                    "data": {"order_id": row["id"]}})
            return httpx.Response(400, json={
                "status": "error", "error_type": "RequestValidationException",
                "message": f"RMS: Margin exceeds for {TOKEN}"})
        if path == "/order":
            assert body == {"order_id": body["order_id"], "segment": "EQUITY"}
            return _i(next(r for r in self.book if r["id"] == body["order_id"]))
        if path == "/order/cancel":
            return _i({"order_id": body["order_id"], "order_status": "CANCELLED"})
        raise AssertionError(f"unexpected {request.method} {path}")

    def creates(self) -> list[Any]:
        return [b for m, p, b in self.calls if m == "POST" and p == "/order"]


def _ind(fake: Any, **kw: Any) -> IndmoneyBroker:
    return IndmoneyBroker(TOKEN, transport=httpx.MockTransport(fake), **kw)


async def test_indmoney_place_order_sends_the_documented_body() -> None:
    fake = _Ind()
    order = await _ind(fake).place_order(_request())
    assert fake.creates() == [{
        "txn_type": "BUY", "exchange": "NSE", "segment": "EQUITY", "product": "CNC",
        "order_type": "LIMIT", "validity": "DAY", "security_id": "3787", "qty": 100,
        "remarks": REF, "limit_price": 250.1,  # snapped up to the 0.10 tick
    }]
    assert order.broker_order_id == "EQ-93586788" and order.symbol == "NSE:WIPRO"
    assert order.status is OrderStatus.ACCEPTED and order.client_order_id == CID


@pytest.mark.parametrize("raw,filled,expected", [
    ("QUEUED", 0, OrderStatus.SUBMITTED), ("O-PENDING", 0, OrderStatus.ACCEPTED),
    ("SL-PENDING", 0, OrderStatus.ACCEPTED), ("PROCESSING", 0, OrderStatus.SUBMITTED),
    ("ABORTED", 0, OrderStatus.REJECTED), ("INITIATED", 0, OrderStatus.SUBMITTED),
    ("SUCCESS", 100, OrderStatus.FILLED), ("CANCELLED", 0, OrderStatus.CANCELED),
    ("MODIFIED", 0, OrderStatus.ACCEPTED), ("PENDING", 40, OrderStatus.PARTIALLY_FILLED),
    ("EXPIRED", 0, OrderStatus.EXPIRED), ("FAILED", 0, OrderStatus.REJECTED),
    ("PARTIALLY FILLED", 40, OrderStatus.PARTIALLY_FILLED),
    ("PARTIALLY FILLED - CANCELLED", 40, OrderStatus.CANCELED),
    ("PARTIALLY FILLED - EXPIRED", 40, OrderStatus.EXPIRED),
])
async def test_indmoney_status_mapping(raw: str, filled: int, expected: OrderStatus) -> None:
    fake = _Ind(book=[_i_order(status=raw, traded_qty=filled)])
    assert (await _ind(fake).get_order("EQ-93586788")).status is expected


async def test_indmoney_unknown_status_raises() -> None:
    fake = _Ind(book=[_i_order(status="SETTLING", traded_qty=100)])
    with pytest.raises(IndiaBrokerError, match="unknown order status"):
        await _ind(fake).get_order("EQ-93586788")


async def test_indmoney_retry_returns_the_existing_order() -> None:
    fake = _Ind(book=[_i_order()])
    assert (await _ind(fake).place_order(_request())).broker_order_id == "EQ-93586788"
    assert fake.creates() == []


@pytest.mark.parametrize("mode", ["timeout_landed", "512"])
async def test_indmoney_unknown_outcome_is_resolved_not_resubmitted(mode: str) -> None:
    fake = _Ind(create=mode)
    order = await _ind(fake).place_order(_request())
    assert order.broker_order_id == "EQ-93586788" and len(fake.creates()) == 1


async def test_indmoney_lost_and_rejected_orders_raise_without_the_token() -> None:
    with pytest.raises(IndiaNetworkError):
        await _ind(_Ind(create="timeout_lost")).place_order(_request())
    indmoney.reset_instrument_cache_for_tests()
    with pytest.raises(IndmoneyError) as err:
        await _ind(_Ind(create="rejected")).place_order(_request())
    assert "Margin exceeds" in str(err.value) and TOKEN not in str(err.value)


async def test_indmoney_stop_orders_are_refused() -> None:
    fake = _Ind()
    with pytest.raises(UnsupportedOrder):
        await _ind(fake).place_order(_request(order_type=OrderType.STOP, stop_price=240.0))
    assert fake.calls == []


async def test_indmoney_positions_quotes_and_account() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == "/market/instruments":
            return httpx.Response(200, text=_CSV)
        if path == "/portfolio/holdings":
            return _i([{"security_id": "18520", "symbol": "CUPID", "total_qty": 3, "used_qty": 0,
                        "avg_price": 217.3, "t1_qty": 1, "dp_qty": 2}])
        if path == "/portfolio/positions":
            assert request.url.params["segment"] == "equity"
            return _i([{"security_id": "18520", "symbol": "CUPID", "segment": "EQUITY",
                        "product": "CNC", "exchange": "NSE", "net_qty": -1, "avg_price": 230}])
        if path == "/market/quotes/ltp":
            assert request.url.params["scrip-codes"] == "NSE_18520"
            return _i({"NSE_18520": {"live_price": 240.0}})
        if path == "/market/quotes/full":
            return _i({"NSE_18520": {"live_price": 240.0, "market_depth": {"NSE_18520": {
                "depth": [{"buy": {"quantity": "2,318", "price": "1,239.95"},
                           "sell": {"quantity": "21.00", "price": "240.05"}}]}}}})
        if path == "/funds":
            return _i({"sod_balance": 4996.47, "detailed_avl_balance": {"eq_cnc": 2980.4}})
        if path == "/user/profile":
            return _i({"user_id": "1234567", "ucc": "1ABCDE2N7X"})
        raise AssertionError(path)

    broker = _ind(handler)
    [pos] = await broker.list_positions()
    assert (pos.symbol, pos.qty, pos.avg_entry_price) == ("NSE:CUPID", 2, 217.3)
    quote = (await broker.quotes(["NSE:CUPID"]))["NSE:CUPID"]
    assert quote["last_price"] == 240.0 and quote["depth"]["buy"] == [{"price": 1239.95}]
    assert await broker.get_buying_power() == 2980.4
    assert await broker.get_account_equity() == pytest.approx(2980.4 + 480.0)
    assert await broker.get_account_number() == "1ABCDE2N7X"


# ── Shared refusals and guards ───────────────────────────────────────

_ADAPTERS = [lambda t, **kw: GrowwBroker(TOKEN, transport=t, **kw),
             lambda t, **kw: IndmoneyBroker(TOKEN, transport=t, **kw)]


def _never(request: httpx.Request) -> httpx.Response:
    raise AssertionError(f"nothing may be sent: {request.method} {request.url.path}")


@pytest.mark.parametrize("make", _ADAPTERS)
@pytest.mark.parametrize("bad", [
    {"symbol": "NFO:NIFTY24DECFUT"}, {"symbol": "MCX:CRUDEOIL"},
    {"symbol": "AAPL260828C00250000"}, {"side": Side.BUY_TO_OPEN},
    {"take_profit_price": 300.0, "stop_loss_price": 200.0},
    {"time_in_force": TimeInForce.GTC}, {"time_in_force": TimeInForce.IOC},
])
async def test_fno_brackets_and_gtc_are_refused_before_any_request(make: Any, bad: dict) -> None:
    with pytest.raises(UnsupportedOrder):
        await make(httpx.MockTransport(_never)).place_order(_request(**bad))


@pytest.mark.parametrize("flag", ["INDIA_PAPER", "ZERODHA_PAPER"])
@pytest.mark.parametrize("make", [*_ADAPTERS,
                                  lambda t, **kw: ZerodhaBroker("k", TOKEN, transport=t)])
async def test_paper_mode_refuses_every_order_request(
    monkeypatch: pytest.MonkeyPatch, make: Any, flag: str
) -> None:
    monkeypatch.setenv(flag, "1")
    broker = make(httpx.MockTransport(_never))
    with pytest.raises(PaperModeOrderRefused):
        await broker.cancel_order("EQ-1")
    if not isinstance(broker, ZerodhaBroker):
        with pytest.raises(PaperModeOrderRefused):
            await broker.place_order(_request())
    else:
        with pytest.raises(PaperModeOrderRefused):
            await broker._request("POST", "/orders/regular", data={})


@pytest.mark.parametrize("make", _ADAPTERS)
async def test_the_order_gate_stops_place_order_before_any_request(make: Any) -> None:
    async def shut() -> None:
        raise IndiaBrokerError("live_trading_disabled")

    with pytest.raises(IndiaBrokerError, match="live_trading_disabled"):
        await make(httpx.MockTransport(_never), order_gate=shut).place_order(_request())


@pytest.mark.parametrize("make", _ADAPTERS)
async def test_errors_never_carry_the_token(make: Any) -> None:
    def echo(request: httpx.Request) -> httpx.Response:
        return httpx.Response(401, json={
            "status": "FAILURE", "message": f"bad token {TOKEN}",
            "error": {"code": "GA005", "message": f"bad token {TOKEN}"}})

    with pytest.raises(IndiaBrokerError) as err:
        await make(httpx.MockTransport(echo)).get_account_number()
    assert TOKEN not in str(err.value) and "***" in str(err.value)
    assert isinstance(err.value, GrowwError | IndmoneyError)


# ── Daily bars ───────────────────────────────────────────────────────

async def test_groww_daily_bars_from_the_documented_candles_in_180_day_windows() -> None:
    asked: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/instruments/instrument.csv":
            return httpx.Response(200, text=_GROWW_CSV)
        assert request.url.path == "/v1/historical/candles"
        q = dict(request.url.params)
        asked.append(q)
        day = q["start_time"][:10]
        return _g({"candles": [[f"{day}T00:00:00", 245.95, 246.15, 245.05, 245.6, 735060, None]],
                   "interval_in_minutes": 1440})

    broker = _groww(handler)
    rows = {r["tradingsymbol"]: r for r in await broker.instruments("NSE")}
    assert rows["NIFTY 50"]["instrument_token"] == "NSE:NSE-NIFTY"
    assert rows["RELIANCE"]["tick_size"] == 0.1 and "WIPRO26FUT" not in rows
    end = datetime(2026, 12, 1, tzinfo=UTC)
    candles = await broker.historical_daily(
        rows["RELIANCE"]["instrument_token"], start=end - timedelta(days=400), end=end)
    assert len(asked) == 3 and len(candles) == 3 and candles == sorted(candles)
    assert asked[0]["groww_symbol"] == "NSE-RELIANCE" and asked[0]["candle_interval"] == "1day"
    assert (asked[0]["exchange"], asked[0]["segment"]) == ("NSE", "CASH")
    for q in asked:
        span = datetime.fromisoformat(q["end_time"]) - datetime.fromisoformat(q["start_time"])
        assert span <= timedelta(days=180)
    assert candles[0][1:] == (245.95, 246.15, 245.05, 245.6, 735060.0)


async def test_indmoney_daily_bars_from_the_documented_candles_under_a_year() -> None:
    asked: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/market/instruments":
            index = request.url.params["source"] == "index"
            return httpx.Response(200, text=_INDEX_CSV if index else _CSV)
        assert request.url.path == "/market/historical/1day"
        q = dict(request.url.params)
        asked.append(q)
        ts = int(q["start_time"]) // 1000
        return httpx.Response(200, json={"success": True, "data": {q["scrip-codes"]: {
            "candles": [{"ts": ts, "o": 1007, "h": 1013.9, "l": 999.3, "c": 1000.4, "v": 2847163}]}}})

    broker = _ind(handler)
    rows = {r["tradingsymbol"]: r for r in await broker.instruments("NSE")}
    assert rows["WIPRO"]["instrument_token"] == "NSE_3787"
    assert rows["NIFTY 50"]["instrument_token"] == "NIDX_40000001"
    end = datetime(2026, 12, 1, tzinfo=UTC)
    candles = await broker.historical_daily("NSE_3787", start=end - timedelta(days=400), end=end)
    assert len(asked) == 2 and len(candles) == 2 and candles == sorted(candles)
    for q in asked:
        assert int(q["end_time"]) - int(q["start_time"]) <= 360 * 86_400_000
    assert candles[0][1:] == (1007.0, 1013.9, 999.3, 1000.4, 2847163.0)


@pytest.mark.parametrize("make", _ADAPTERS)
async def test_derivative_data_is_refused(make: Any) -> None:
    with pytest.raises(UnsupportedOrder):
        await make(httpx.MockTransport(_never)).instruments("NFO")
