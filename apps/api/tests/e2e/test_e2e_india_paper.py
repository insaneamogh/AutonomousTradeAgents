"""The India paper book over each broker's real adapter: real quotes (mocked
HTTP), our own Postgres book, and never an order request."""

from __future__ import annotations

from datetime import datetime
from typing import Any
from zoneinfo import ZoneInfo

import httpx
import pytest
from e2e_harness import FIXTURE_USER, seed_account

from app.services.orders.kite_paper import KitePaperBroker
from broker import indmoney
from broker.groww import GrowwBroker
from broker.india import IndiaBrokerError, UnsupportedOrder
from broker.indmoney import IndmoneyBroker
from broker.types import OrderRequest, OrderStatus, OrderType, Side, TimeInForce
from broker.zerodha import ZerodhaBroker
from engine.db.session import async_session_factory

pytestmark = [pytest.mark.e2e, pytest.mark.usefixtures("e2e_db")]

_CSV = ("EXCH,SEGMENT,SECURITY_ID,TRADING_SYMBOL,TICK_SIZE,SERIES,SYMBOL_NAME\n"
        "NSE,E,3787,WIPRO,5,EQ,WIPRO\n")
_DEPTH = {"buy": [{"price": 249.95}], "sell": [{"price": 250.05}]}


class _Feed:
    """Quotes for all three brokers. Records every request; answers no order
    path at all."""

    def __init__(self) -> None:
        self.seen: list[tuple[str, str]] = []
        self.mode = "ok"

    def __call__(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path
        self.seen.append((request.method, path))
        if path == "/market/instruments":
            return httpx.Response(200, text=_CSV)
        if path == "/instruments/instrument.csv":
            return httpx.Response(200, text=(
                "exchange,trading_symbol,groww_symbol,name,instrument_type,segment,tick_size\n"
                "NSE,WIPRO,NSE-WIPRO,Wipro,EQ,CASH,0.05\n"))
        if self.mode == "down":
            return httpx.Response(503, json={"status": "error", "message": "down"})
        quote = {} if self.mode == "empty" else {"last_price": 250.0, "depth": _DEPTH}
        if path == "/quote":
            return httpx.Response(200, json={"status": "success", "data": {"NSE:WIPRO": quote}})
        if path == "/v1/live-data/quote":
            return httpx.Response(200, json={"status": "SUCCESS", "payload": quote})
        if path == "/market/quotes/full":
            row = {} if self.mode == "empty" else {"live_price": 250.0, "market_depth": {
                "NSE_3787": {"depth": [{"buy": {"price": "249.95"}, "sell": {"price": "250.05"}}]}}}
            return httpx.Response(200, json={"status": "success", "data": {"NSE_3787": row}})
        raise AssertionError(f"a paper book must not call {request.method} {path}")


def _market_data(broker: str, feed: _Feed) -> Any:
    transport = httpx.MockTransport(feed)
    if broker == "zerodha":
        return ZerodhaBroker("k", "t", transport=transport)
    cls = {"groww": GrowwBroker, "indmoney": IndmoneyBroker}[broker]
    return cls("t", transport=transport)


async def _paper(broker: str, feed: _Feed, monkeypatch: pytest.MonkeyPatch) -> KitePaperBroker:
    monkeypatch.setenv("INDIA_PAPER", "1")
    monkeypatch.delenv("LIVE_TRADING_ENABLED", raising=False)
    indmoney.reset_instrument_cache_for_tests()
    await seed_account(broker=broker)
    noon = datetime.now(ZoneInfo("Asia/Kolkata")).replace(hour=11)
    return KitePaperBroker(
        market_data=_market_data(broker, feed), user_id=FIXTURE_USER, broker=broker,
        session_factory=async_session_factory(), clock=lambda: noon,
        market_open=lambda _now: True,
    )


def _buy(key: str, **kw: Any) -> OrderRequest:
    return OrderRequest(**{"symbol": "NSE:WIPRO", "side": Side.BUY, "qty": 10,
                           "order_type": OrderType.MARKET, "client_order_id": key, **kw})


@pytest.mark.parametrize("broker,brokerage", [("zerodha", 0.0), ("groww", 5.0), ("indmoney", 10.0)])
async def test_paper_fills_on_the_brokers_book_and_sends_no_order(
    monkeypatch: pytest.MonkeyPatch, broker: str, brokerage: float,
) -> None:
    from engine.backtester.costs_india import round_trip
    from engine.db.models import PaperAccount

    feed = _Feed()
    paper = await _paper(broker, feed, monkeypatch)
    order = await paper.place_order(_buy("c1"))
    assert (order.status, order.avg_fill_price) == (OrderStatus.FILLED, 250.05)
    assert (await paper.place_order(_buy("c1"))).broker_order_id == order.broker_order_id
    charges = round_trip("equity_delivery", buy_value=2500.5, sell_value=0, broker=broker)
    assert charges.brokerage == brokerage
    async with async_session_factory()() as s:
        acct = await s.get(PaperAccount, (__import__("uuid").UUID(FIXTURE_USER), broker))
        assert float(acct.charges_paid) == charges.total
        assert float(acct.cash) == round(1_000_000 - 2500.5 - charges.total, 2)
    [pos] = await paper.list_positions()
    assert (pos.symbol, pos.qty) == ("NSE:WIPRO", 10)
    resting = await paper.place_order(
        _buy("c2", order_type=OrderType.LIMIT, limit_price=200.0))
    assert (await paper.cancel_order(resting.broker_order_id)).status is OrderStatus.CANCELED
    await paper.cancel_open_orders("NSE:WIPRO")
    assert not [c for c in feed.seen if c[0] != "GET"], "nothing but reads reached the broker"


@pytest.mark.parametrize("broker", ["zerodha", "groww", "indmoney"])
@pytest.mark.parametrize("mode", ["down", "empty"])
async def test_paper_refuses_an_order_it_cannot_price(
    monkeypatch: pytest.MonkeyPatch, broker: str, mode: str,
) -> None:
    from sqlalchemy import select

    from engine.db.models import PaperOrder

    feed = _Feed()
    paper = await _paper(broker, feed, monkeypatch)
    feed.mode = mode
    with pytest.raises(Exception, match=r"(?i)quote|503|down|non-JSON"):
        await paper.place_order(_buy("c1"))
    async with async_session_factory()() as s:
        assert (await s.execute(select(PaperOrder))).scalars().all() == []


@pytest.mark.parametrize("broker", ["groww", "indmoney"])
async def test_paper_refuses_what_the_live_adapter_refuses(
    monkeypatch: pytest.MonkeyPatch, broker: str,
) -> None:
    paper = await _paper(broker, _Feed(), monkeypatch)
    for bad in ({"symbol": "NFO:NIFTY24DECFUT"}, {"time_in_force": TimeInForce.IOC}):
        with pytest.raises((UnsupportedOrder, IndiaBrokerError)):
            await paper.place_order(_buy("c9", **bad))


@pytest.mark.parametrize("broker", ["zerodha", "groww", "indmoney"])
async def test_broker_use_hands_out_the_paper_book_for_every_indian_broker(
    monkeypatch: pytest.MonkeyPatch, broker: str,
) -> None:
    from app.services.broker.broker_use import _paper_zerodha_if_enabled

    conn = await seed_account(broker=broker)
    monkeypatch.setenv("INDIA_PAPER", "1")
    client, used = _paper_zerodha_if_enabled(object(), _record(conn), FIXTURE_USER)
    assert isinstance(client, KitePaperBroker) and client.name == broker and used.is_paper


def _record(conn: Any) -> Any:
    from app.services.broker.broker_store import BrokerConnectionRecord

    return BrokerConnectionRecord(
        id=conn.id, user_id=FIXTURE_USER, broker=conn.broker, is_paper=False,
        account_number=None, encrypted_access_token="x", encrypted_refresh_token=None,
        access_token_expires_at=None, refresh_token_expires_at=None,
    )
