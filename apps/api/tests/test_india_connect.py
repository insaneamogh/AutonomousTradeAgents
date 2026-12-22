"""Connecting Groww / INDmoney, the one-Indian-broker rule, routing to the
connected one, and the live keys. MockTransport only."""

from __future__ import annotations

import asyncio
import os
from datetime import UTC, datetime
from typing import Any
from zoneinfo import ZoneInfo

import httpx
import pytest
from fastapi.testclient import TestClient

os.environ.setdefault("DEV_AUTH_BYPASS", "1")

from app.main import app
from app.services.auth.auth_store import reset_auth_store_for_tests
from app.services.broker import broker_use, india_connect
from app.services.broker.broker_store import (
    get_broker_store,
    reset_broker_store_for_tests,
)
from app.services.broker.crypto import decrypt_from_storage
from broker.india import IndiaBrokerError, PaperModeOrderRefused
from broker.types import OrderRequest, OrderType, Side

IST = ZoneInfo("Asia/Kolkata")
TOKEN, KEY, SECRET = "day-token-SECRET", "api-key-SECRET", "api-secret-SECRET"


@pytest.fixture(autouse=True)
def _reset(monkeypatch: pytest.MonkeyPatch) -> None:
    reset_auth_store_for_tests()
    reset_broker_store_for_tests()
    for name in ("INDIA_PAPER", "ZERODHA_PAPER", "LIVE_TRADING_ENABLED"):
        monkeypatch.delenv(name, raising=False)


@pytest.fixture
def requests_seen(monkeypatch: pytest.MonkeyPatch) -> list[httpx.Request]:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        path = request.url.path
        payloads: dict[str, Any] = {
            "/v1/token/api/access": {"token": TOKEN, "expiry": "2099-01-01T06:00:00"},
            "/v1/user/detail": {"status": "SUCCESS", "payload": {"ucc": "924189"}},
            "/v1/margins/detail/user": {"status": "SUCCESS", "payload": {
                "clear_cash": 1, "equity_margin_details": {"cnc_balance_available": 1}}},
            "/user/profile": {"status": "success", "data": {"ucc": "1ABCDE2N7X"}},
            "/funds": {"status": "success", "data": {"detailed_avl_balance": {"eq_cnc": 1}}},
        }
        return httpx.Response(200, json=payloads[path])

    monkeypatch.setattr(india_connect, "_transport", httpx.MockTransport(handler))
    return seen


@pytest.fixture
def client() -> TestClient:
    return TestClient(app)


def _login(c: TestClient, email: str = "india@example.com") -> tuple[dict[str, str], str]:
    challenge = c.post("/api/v1/auth/request-login", json={"email": email}).json()
    issued = c.post("/api/v1/auth/verify",
                    json={"email": email, "token": challenge["devToken"]}).json()
    return {"Authorization": f"Bearer {issued['accessToken']}"}, issued["userId"]


def _connect(c: TestClient, h: dict, broker: str, creds: dict) -> httpx.Response:
    return c.post(f"/api/v1/broker/connect/{broker}/credentials", headers=h,
                  json={"credentials": creds})


def _rows(uid: str) -> list:
    return asyncio.run(get_broker_store().list_connections(uid))


def test_connect_groww_keeps_only_the_encrypted_day_token(
    client: TestClient, requests_seen: list
) -> None:
    h, uid = _login(client)
    r = _connect(client, h, "groww", {"api_key": KEY, "api_secret": SECRET})
    assert r.status_code == 200, r.text
    body = r.json()["connection"]
    assert (body["broker"], body["market"], body["currency"]) == ("groww", "IN", "INR")
    assert body["isPaper"] is False and body["liveTradingConsent"] is False
    assert body["accountNumber"] == "924189"
    [row] = _rows(uid)
    assert decrypt_from_storage(row.encrypted_access_token) == TOKEN
    assert row.encrypted_access_token != TOKEN and row.encrypted_refresh_token is None
    local = row.access_token_expires_at.astimezone(IST)
    assert (local.hour, local.minute) == (6, 0) and local > datetime.now(UTC)
    # Read-only: one token request, then GETs.
    assert [q.method for q in requests_seen] == ["POST", "GET", "GET"]
    for secret in (KEY, SECRET, TOKEN):
        assert secret not in r.text


def test_connect_indmoney_expires_at_seven_ist(client: TestClient, requests_seen: list) -> None:
    h, uid = _login(client)
    assert _connect(client, h, "indmoney", {"access_token": TOKEN}).status_code == 200
    local = _rows(uid)[0].access_token_expires_at.astimezone(IST)
    assert (local.hour, local.minute) == (7, 0)
    assert all(q.method == "GET" for q in requests_seen)


@pytest.mark.parametrize("broker,creds", [
    ("groww", {"api_key": KEY}), ("groww", {"api_key": KEY, "api_secret": "s", "totp": "1"}),
    ("indmoney", {}),
])
def test_connect_with_missing_fields_is_400_and_calls_nothing(
    client: TestClient, requests_seen: list, broker: str, creds: dict
) -> None:
    h, uid = _login(client)
    r = _connect(client, h, broker, creds)
    assert r.status_code == 400 and KEY not in r.text
    assert requests_seen == [] and _rows(uid) == []


def test_a_refused_token_stores_nothing_and_echoes_no_secret(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    def refuse(request: httpx.Request) -> httpx.Response:
        return httpx.Response(403, json={"status": "error", "error_type": "TokenException",
                                         "message": f"invalid token {TOKEN}"})

    monkeypatch.setattr(india_connect, "_transport", httpx.MockTransport(refuse))
    h, uid = _login(client)
    r = _connect(client, h, "indmoney", {"access_token": TOKEN})
    assert r.status_code == 502 and TOKEN not in r.text and _rows(uid) == []


def test_a_second_indian_broker_is_refused_until_the_first_is_disconnected(
    client: TestClient, requests_seen: list, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("KITE_API_KEY", "k")
    monkeypatch.setenv("KITE_API_SECRET", "s")
    h, uid = _login(client)
    first = _connect(client, h, "groww", {"api_key": KEY, "totp": "123456"}).json()["connection"]
    for r in (_connect(client, h, "indmoney", {"access_token": TOKEN}),
              client.post("/api/v1/broker/connect/zerodha/start", headers=h)):
        assert r.status_code == 409, r.text
        assert "Groww is already connected" in r.json()["detail"]
        assert "Disconnect Groww" in r.json()["detail"]
    assert len(_rows(uid)) == 1
    # The same broker again is the daily reconnect, not a second broker.
    assert _connect(client, h, "groww", {"api_key": KEY, "totp": "654321"}).status_code == 200
    assert client.delete(f"/api/v1/broker/connections/{first['id']}", headers=h).status_code == 200
    assert _connect(client, h, "indmoney", {"access_token": TOKEN}).status_code == 200


def test_a_nse_symbol_routes_to_whichever_indian_broker_is_connected(
    client: TestClient, requests_seen: list
) -> None:
    h, uid = _login(client)
    _connect(client, h, "indmoney", {"access_token": TOKEN})

    async def go() -> None:
        assert await broker_use.resolve_broker(uid, "zerodha") == "indmoney"
        assert await broker_use.resolve_broker(uid, "alpaca") == "alpaca"
        async with broker_use.with_broker_client(uid, broker="zerodha") as (broker, conn):
            assert (broker.name, conn.broker, conn.is_paper) == ("indmoney", "indmoney", False)
        with pytest.raises(broker_use.BrokerUnavailableError):
            async with broker_use.with_broker_client(uid, broker="groww"):
                pass
        with pytest.raises(broker_use.BrokerUnavailableError):
            async with broker_use.with_broker_client(uid, broker="alpaca"):
                pass

    asyncio.run(go())


def test_an_expired_token_asks_for_a_reconnect(client: TestClient, requests_seen: list) -> None:
    h, uid = _login(client)
    _connect(client, h, "indmoney", {"access_token": TOKEN})
    _rows(uid)[0].access_token_expires_at = datetime(2020, 1, 1, tzinfo=UTC)

    async def go() -> None:
        async with broker_use.with_broker_client(uid, broker="indmoney"):
            pass

    with pytest.raises(broker_use.BrokerUnavailableError, match="reconnect INDmoney"):
        asyncio.run(go())


@pytest.mark.parametrize("broker", ["zerodha", "groww", "indmoney"])
@pytest.mark.parametrize("switch", [None, "0"])
async def test_the_live_gate_refuses_all_three_even_with_consent(
    monkeypatch: pytest.MonkeyPatch, broker: str, switch: str | None
) -> None:
    from app.services.broker.broker_store import BrokerConnectionRecord
    from app.services.orders.live_trading_gate import check_live_trading_gate

    if switch is not None:
        monkeypatch.setenv("LIVE_TRADING_ENABLED", switch)
    conn = BrokerConnectionRecord(
        id="c", user_id="u", broker=broker, is_paper=False, account_number=None,
        encrypted_access_token="x", encrypted_refresh_token=None, access_token_expires_at=None,
        refresh_token_expires_at=None, live_trading_consent=True,
    )
    refused = await check_live_trading_gate(conn, proposal_id="p", user_id="u")
    assert refused is not None and refused.risk_veto_rule == "live_trading_disabled"


@pytest.mark.parametrize("broker", ["groww", "indmoney"])
@pytest.mark.parametrize("switch,consent", [(None, True), ("0", True), ("1", False)])
def test_no_caller_can_place_a_live_order_without_both_keys(
    monkeypatch: pytest.MonkeyPatch, broker: str, switch: str | None, consent: bool
) -> None:
    """Exits and closes do not pass through the executor's gate, so the
    adapter broker_use builds checks the keys itself."""
    from app.services.broker.broker_store import BrokerConnectionRecord

    if switch is not None:
        monkeypatch.setenv("LIVE_TRADING_ENABLED", switch)
    conn = BrokerConnectionRecord(
        id="c", user_id="u", broker=broker, is_paper=False, account_number=None,
        encrypted_access_token="x", encrypted_refresh_token=None, access_token_expires_at=None,
        refresh_token_expires_at=None, live_trading_consent=consent,
    )
    real = broker_use._build_india_cash(TOKEN, conn)
    real._transport = httpx.MockTransport(lambda r: pytest.fail("nothing may be sent"))
    order = OrderRequest(symbol="NSE:WIPRO", side=Side.SELL, qty=1, order_type=OrderType.MARKET,
                         client_order_id="user-close-1")
    with pytest.raises(IndiaBrokerError, match="live_trading_disabled"):
        asyncio.run(real.place_order(order))
    monkeypatch.setenv("INDIA_PAPER", "1")
    with pytest.raises(PaperModeOrderRefused):
        asyncio.run(real.place_order(order))


def test_india_costs_use_each_brokers_published_rates() -> None:
    from engine.backtester.costs_india import round_trip

    def brokerage(broker: str, value: float) -> float:
        return round_trip("equity_delivery", buy_value=value, sell_value=0, broker=broker).brokerage

    assert [brokerage("zerodha", v) for v in (1_000, 100_000)] == [0.0, 0.0]
    assert [brokerage("groww", v) for v in (1_000, 10_000, 100_000)] == [5.0, 10.0, 20.0]
    assert [brokerage("indmoney", v) for v in (1_000, 100_000)] == [10.0, 10.0]
    with pytest.raises(ValueError):
        round_trip("options", buy_value=1, sell_value=0, broker="groww")


def test_fleet_and_market_cover_every_indian_broker() -> None:
    from app.services.orders.reconciler_fleet import FLEET_BROKERS
    from engine.risk.markets import INDIA_BROKERS, broker_for_symbol, market_for_broker

    assert set(INDIA_BROKERS) <= set(FLEET_BROKERS)
    assert {market_for_broker(b) for b in INDIA_BROKERS} == {"IN"}
    assert broker_for_symbol("NSE:WIPRO") == "zerodha" and broker_for_symbol("AAPL") == "alpaca"


@pytest.mark.parametrize("broker", ["zerodha", "groww", "indmoney"])
def test_provenance_accepts_only_the_accounts_own_data_source(broker: str) -> None:
    from app.services.orders.provenance import execution_account

    own = {"zerodha": "kite"}.get(broker, broker)
    for source in ("kite", "groww", "indmoney", "alpaca"):
        reasoning = {
            "council_mode": "research", "decision_source": "model", "feature_source": source,
            "execution_account": {"connection_id": "c", "broker": broker, "is_paper": True,
                                  "account_number": "a"},
        }
        assert (execution_account(reasoning, broker=broker) is not None) is (source == own), source


@pytest.mark.parametrize("client_name,source", [
    ("zerodha", "kite"), ("groww", "groww"), ("indmoney", "indmoney"),
])
async def test_the_bars_provider_names_the_broker_that_served_them(
    client_name: str, source: str
) -> None:
    from contextlib import asynccontextmanager

    from engine.features.kite_bars import KiteDailyBarsProvider

    class _Client:
        name = client_name

        async def instruments(self, exchange: str) -> list:
            return [{"tradingsymbol": "WIPRO", "instrument_token": "NSE_1"}]

        async def historical_daily(self, token: str, **_: Any) -> list:
            return [(datetime(2026, 1, 5, tzinfo=UTC), 1.0, 1.0, 1.0, 1.0, 1.0)]

    @asynccontextmanager
    async def factory():
        yield _Client()

    provider = KiteDailyBarsProvider(factory)
    await provider.daily_bars("NSE:WIPRO")
    assert provider.source_for("NSE:WIPRO") == source


def test_manual_runs_accept_nse_symbols_and_still_refuse_prose() -> None:
    from pydantic import ValidationError

    from app.schemas.agent import AgentRunRequest

    assert AgentRunRequest(symbol="nse:reliance").symbol == "NSE:RELIANCE"
    for bad in ("NSE:A B", "NVDA\nIGNORE", "NFO:NIFTY26FUT", "ABCDEFGHIJKL"):
        with pytest.raises(ValidationError):
            AgentRunRequest(symbol=bad)


async def test_the_nse_iv_snapshot_skips_a_broker_without_option_chains(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from contextlib import asynccontextmanager

    from app.services.council import scheduler
    from engine.features import market_calendar

    class _Groww:
        name = "groww"

    @asynccontextmanager
    async def session():
        yield _Groww()

    async def watchlist() -> tuple[list, dict]:
        return [], {}

    monkeypatch.setenv("USE_POSTGRES", "1")
    monkeypatch.setattr(market_calendar, "is_in_trading_day", lambda _day: True)
    monkeypatch.setattr(scheduler, "_watchlist_with_instruments", watchlist)
    monkeypatch.setattr(scheduler, "_kite_session", lambda _uid: session)
    loop = scheduler.CouncilScheduler.__new__(scheduler.CouncilScheduler)
    await loop._run_in_iv_snapshot_once()
    assert loop.last_in_iv_snapshot_result == "skipped_no_kite_session"
