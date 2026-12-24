"""Groww and INDmoney end to end on NSE:RELIANCE: connect, council run,
approve, paper fill in the Postgres book, close. Only the broker's HTTP (a
MockTransport with documented payload shapes) and the model are faked.

Runs in ``research`` and ``quant``, the second being what scheduled scans use.
No request to any order endpoint may be made."""

from __future__ import annotations

import math
import uuid
from datetime import datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

import httpx
import pytest
from e2e_harness import FIXTURE_USER, api_client, decision_row, fleet_tick
from sqlalchemy import select

from app.services.broker import india_connect
from broker import groww, indmoney
from engine.db.models import BrokerConnection, PaperOrder, User
from engine.db.session import async_session_factory

pytestmark = [pytest.mark.e2e, pytest.mark.usefixtures("e2e_db")]

IST = ZoneInfo("Asia/Kolkata")
ORDER_WORD = "order"


def _series(start: datetime, end: datetime) -> list[tuple[datetime, float, float, float, float, int]]:
    """A steady uptrend with a little wobble, one candle per weekday, ending
    yesterday; the same candle for the same day whatever window is asked."""
    today = datetime.now(IST).replace(hour=0, minute=0, second=0, microsecond=0)
    out = []
    for back in range(500, 0, -1):
        day = today - timedelta(days=back)
        if day.weekday() >= 5 or not start <= day <= end:
            continue
        i = 500 - back
        close = round(1500 + i * 3 + 12 * math.sin(i / 3), 2)
        out.append((day, close - 4, close + 14, close - 14, close, 5_000_000 + i * 1000))
    return out


def _last() -> float:
    return _series(datetime.now(IST) - timedelta(days=30), datetime.now(IST))[-1][4]


class _Broker:
    def __init__(self) -> None:
        self.seen: list[tuple[str, str]] = []
        self.price = _last()
        self.priced_at = lambda: datetime.now(IST)

    def __call__(self, request: httpx.Request) -> httpx.Response:
        path, q = request.url.path, dict(request.url.params)
        self.seen.append((request.method, path))
        bid, ask, last = self.price - 0.5, self.price + 0.5, self.price

        def ok_g(payload: Any) -> httpx.Response:
            return httpx.Response(200, json={"status": "SUCCESS", "payload": payload})

        def ok_i(data: Any) -> httpx.Response:
            return httpx.Response(200, json={"status": "success", "data": data})

        # Groww
        if path == "/v1/token/api/access":
            return httpx.Response(200, json={"token": "day-token", "expiry": "2099-01-01T06:00:00"})
        if path == "/v1/user/detail":
            return ok_g({"ucc": "924189"})
        if path == "/v1/margins/detail/user":
            return ok_g({"clear_cash": 1_000_000,
                         "equity_margin_details": {"cnc_balance_available": 1_000_000}})
        if path == "/instruments/instrument.csv":
            return httpx.Response(200, text=(
                "exchange,exchange_token,trading_symbol,groww_symbol,name,instrument_type,"
                "segment,tick_size\n"
                "NSE,2885,RELIANCE,NSE-RELIANCE,Reliance Industries,EQ,CASH,0.1\n"
                "NSE,NIFTY,NIFTY,NSE-NIFTY,NIFTY 50,IDX,CASH,\n"))
        if path == "/v1/historical/candles":
            lo, hi = (datetime.fromisoformat(q[k]).replace(tzinfo=IST)
                      for k in ("start_time", "end_time"))
            return ok_g({"candles": [
                [d.strftime("%Y-%m-%dT%H:%M:%S"), o, h, low, c, v, None]
                for d, o, h, low, c, v in _series(lo, hi)]})
        if path == "/v1/live-data/quote":
            return ok_g({"last_price": last, "depth": {"buy": [{"price": bid, "quantity": 100}],
                                                       "sell": [{"price": ask, "quantity": 100}]}})
        # The no-broker paper account
        if path == "/content/equities/EQUITY_L.csv":
            names = "".join(f"S{i},X, EQ\n" for i in range(600))
            return httpx.Response(200, text="SYMBOL,NAME OF COMPANY, SERIES\nRELIANCE,Reliance, EQ\n" + names)
        if path in ("/v8/finance/chart/RELIANCE.NS", "/v8/finance/chart/^NSEI"):
            candles = _series(*(datetime.fromtimestamp(int(q[k]), IST) for k in ("period1", "period2"))
                              ) if "period1" in q else []
            return httpx.Response(200, json={"chart": {"result": [{
                "meta": {"regularMarketPrice": last, "currency": "INR",
                         "regularMarketTime": int(self.priced_at().timestamp())},
                "timestamp": [int(c[0].timestamp()) for c in candles],
                "indicators": {"quote": [{k: [c[i] for c in candles] for i, k in enumerate(
                    ("open", "high", "low", "close", "volume"), 1)}]}}]}})
        # INDmoney
        if path == "/user/profile":
            return ok_i({"user_id": "1234567", "ucc": "1ABCDE2N7X"})
        if path == "/funds":
            return ok_i({"detailed_avl_balance": {"eq_cnc": 1_000_000}})
        if path == "/market/instruments":
            if q["source"] == "index":
                return httpx.Response(200, text="EXCH,SEGMENT,SECURITY_ID\nNSE,NIFTY 50,40000001\n")
            return httpx.Response(200, text=(
                "EXCH,SEGMENT,SECURITY_ID,TRADING_SYMBOL,TICK_SIZE,SERIES,SYMBOL_NAME\n"
                "NSE,E,2885,RELIANCE,10,EQ,RELIANCE\n"))
        if path == "/market/historical/1day":
            lo, hi = (datetime.fromtimestamp(int(q[k]) / 1000, IST)
                      for k in ("start_time", "end_time"))
            return httpx.Response(200, json={"success": True, "data": {q["scrip-codes"]: {
                "candles": [{"ts": int(d.timestamp()), "o": o, "h": h, "l": low, "c": c, "v": v}
                            for d, o, h, low, c, v in _series(lo, hi)]}}})
        if path == "/market/quotes/full":
            code = q["scrip-codes"]
            return ok_i({code: {"live_price": last, "market_depth": {code: {"depth": [
                {"buy": {"price": str(bid)}, "sell": {"price": str(ask)}}]}}}})
        raise AssertionError(f"unexpected broker call {request.method} {path}")


async def _set_account_number(broker: str, number: str) -> str:
    async with async_session_factory()() as s:
        row = (await s.execute(
            select(BrokerConnection).where(BrokerConnection.broker == broker))).scalar_one()
        previous, row.account_number = row.account_number, number
        await s.commit()
    return previous


@pytest.fixture
def india(monkeypatch: pytest.MonkeyPatch, mode: str) -> _Broker:
    from app.services.orders import kite_paper
    from engine.features import market_calendar
    from trading_agents import llm as llm_module

    for name in ("LIVE_TRADING_ENABLED", "ZERODHA_PAPER", "TRADING_MODE", "LLM_PROVIDER",
                 "MORROW_STRATEGY_PAUSES", "FRED_API_KEY"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("INDIA_PAPER", "1")
    monkeypatch.setenv("MORROW_MODE", mode)
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test-not-a-real-key-0000000000")
    # The server's Alpaca data keys are what switch real features on; nothing
    # for an NSE symbol calls Alpaca.
    monkeypatch.setenv("ALPACA_API_KEY", "test-alpaca-key")
    monkeypatch.setenv("ALPACA_SECRET_KEY", "test-alpaca-secret")

    async def _model(self: Any, *, system: str, user: str, model: str, **_: Any) -> Any:
        return llm_module._mock_response(system=system, user=user, model=model)

    monkeypatch.setattr(llm_module.LLM, "complete", _model)
    # An open NSE session whatever the wall clock says.
    monkeypatch.setattr(market_calendar, "is_in_market_open", lambda *_a: True)
    monkeypatch.setattr(kite_paper.KitePaperBroker, "_session_over", lambda *_a: False)
    groww.reset_instrument_cache_for_tests()
    indmoney.reset_instrument_cache_for_tests()
    broker = _Broker()
    monkeypatch.setattr(india_connect, "_transport", httpx.MockTransport(broker))
    # The adapters broker_use builds read the same transport.
    return broker


@pytest.mark.parametrize("name,credentials", [
    ("groww", {"api_key": "k", "api_secret": "s"}),
    ("indmoney", {"access_token": "day-token"}),
    ("nse_paper", None),
])
@pytest.mark.parametrize("mode", ["research", "quant"])
async def test_connect_analyse_approve_paper_fill_and_close(
    india: _Broker, mode: str, outbox: list[dict], monkeypatch: pytest.MonkeyPatch,
    name: str, credentials: dict[str, str] | None,
) -> None:
    feed = india
    if credentials is None:  # Paper whatever the switch says.
        monkeypatch.setenv("INDIA_PAPER", "0")
        half = round(feed.price * 0.0005, 2)
    else:
        half = 0.5
    async with async_session_factory()() as s:
        s.add(User(id=uuid.UUID(FIXTURE_USER), email="e2e@local.test", display_name="E2E"))
        await s.commit()

    async with api_client() as api:
        if credentials is None:
            r = await api.post("/api/v1/broker/connect/nse-paper")
        else:
            r = await api.post(f"/api/v1/broker/connect/{name}/credentials",
                               json={"credentials": credentials})
        assert r.status_code == 200, r.text
    await fleet_tick(monkeypatch, market_open={"US": False, "IN": True})  # first snapshot

    # The scheduled pass sizes NSE off this broker's book, under its own name.
    from trading_agents.jobs.daily_cron import _equity_resolver

    assert await _equity_resolver(FIXTURE_USER)(source="zerodha") == pytest.approx(1_000_000)

    async with api_client() as api:
        run = await api.post("/api/v1/agent/run",
                             json={"symbol": "NSE:RELIANCE", "instrumentPreference": "equity"})
        assert run.status_code == 200, run.text
        body = run.json()
        assert body["finalAction"] == "BUY" and body["riskApproved"], body
        proposal = body["proposal"]
        pending = (await api.get("/api/v1/approvals/pending")).json()
        assert [p["id"] for p in pending] == [proposal["id"]]
        r = await api.post(f"/api/v1/approvals/{proposal['id']}/decision",
                           json={"outcome": "approved", "exitMode": "agent"})
        assert r.status_code == 200 and r.json()["executed"] is True, r.text

    await fleet_tick(monkeypatch, market_open={"US": False, "IN": True})
    await fleet_tick(monkeypatch, market_open={"US": False, "IN": True})
    d = await decision_row(proposal["id"])
    assert d.reasoning["feature_source"] == name
    assert d.reasoning["execution_account"]["broker"] == name
    assert d.reasoning["council_mode"] == mode
    assert d.fill_qty == proposal["qty"] > 0
    assert float(d.fill_avg_price) == pytest.approx(feed.price + half, abs=0.011)

    async with api_client() as api:
        account = (await api.get("/api/v1/account", params={"broker": name})).json()
        assert (account["currency"], account["isPaper"], account["openPositions"]) == ("INR", True, 1)
        # A connection that now names another account may not exit this one.
        number = await _set_account_number(name, "SOMEONE-ELSE")
        refused = await api.post(f"/api/v1/positions/{d.id}/close")
        assert refused.json()["closed"] is False, refused.text
        await _set_account_number(name, number)
        r = await api.post(f"/api/v1/positions/{d.id}/close")
        assert r.status_code == 200, r.text
    for _ in range(3):
        await fleet_tick(monkeypatch, market_open={"US": False, "IN": True})

    d = await decision_row(proposal["id"])
    assert d.closed_at is not None and d.realized_pnl is not None, d.close_reason
    assert float(d.realized_pnl) == pytest.approx(-2 * half * d.fill_qty, abs=0.021 * d.fill_qty)  # one spread
    async with async_session_factory()() as s:
        orders = (await s.execute(select(PaperOrder).where(PaperOrder.broker == name))).scalars()
        # The entry, the paper GTT exit (cancelled by the close), the close.
        assert sorted((o.side, o.order_type == "GTT_OCO", o.status) for o in orders) == [
            ("BUY", False, "filled"), ("SELL", False, "filled"), ("SELL", True, "canceled")]

    assert not [c for c in feed.seen if ORDER_WORD in c[1]], "no order endpoint was ever called"
    assert [p for m, p in feed.seen if m != "GET"] == (
        ["/v1/token/api/access"] if name == "groww" else [])


@pytest.mark.parametrize("mode", ["quant"])
async def test_the_no_broker_account_never_fills_on_an_old_price(india: _Broker, mode: str) -> None:
    """Outside its own exchange the free feed runs fifteen minutes late."""
    from app.services.broker.broker_use import with_broker_client
    from broker.india import UnsupportedOrder
    from broker.types import OrderRequest, OrderStatus, OrderType, Side

    async with async_session_factory()() as s:
        s.add(User(id=uuid.UUID(FIXTURE_USER), email="e2e@local.test", display_name="E2E"))
        await s.commit()
    async with api_client() as api:
        assert (await api.post("/api/v1/broker/connect/nse-paper")).status_code == 200
        second = await api.post("/api/v1/broker/connect/groww/credentials",
                                json={"credentials": {"api_key": "k", "api_secret": "s"}})
        assert second.status_code == 409 and "NSE paper" in second.text
    buy = OrderRequest(symbol="NSE:RELIANCE", side=Side.BUY, qty=1, order_type=OrderType.MARKET)
    async with with_broker_client(FIXTURE_USER, broker="zerodha") as (paper, conn):
        assert (conn.broker, conn.is_paper) == ("nse_paper", True)
        india.priced_at = lambda: datetime.now(IST) - timedelta(minutes=15)
        with pytest.raises(UnsupportedOrder, match="no live quote"):
            await paper.place_order(buy)
        assert await paper.list_positions() == []
        india.priced_at = lambda: datetime.now(IST)
        assert (await paper.place_order(buy)).status is OrderStatus.FILLED
