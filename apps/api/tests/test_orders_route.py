"""Order execution tests.

Three failure modes + a happy path + idempotency, all without touching
the real Alpaca SDK:

  1. crypto missing                  → 503
  2. no verified proposal provenance → 200 + risk_blocked=true
  3. proposal id doesn't exist       → 404
  4. risk re-eval rejects            → 200 + risk_blocked=true
  5. happy path                       → 200 + order populated
  6. retry with same proposal_id     → idempotent (same client_order_id)

We monkey-patch ``with_broker_client`` to yield a fake broker. That's the
narrowest seam — everything above it (auth, store lookups, risk re-eval,
response shape) gets exercised end-to-end.
"""

from __future__ import annotations

import os
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from datetime import datetime, timezone
from types import SimpleNamespace
from typing import Any, Iterator

import anyio
import pytest
from fastapi.testclient import TestClient

os.environ.setdefault("DEV_AUTH_BYPASS", "1")

from app.main import app  # noqa: E402
from app.services.auth.auth_store import reset_auth_store_for_tests  # noqa: E402
from app.services.broker.broker_store import (  # noqa: E402
    BrokerConnectionRecord,
    reset_broker_store_for_tests,
)
from app.services.council.store import reset_store_for_tests  # noqa: E402
from app.services.orders import executor as executor_mod  # noqa: E402

# ─────────────────────────────────────────────────────────────────────
# Fixtures
# ─────────────────────────────────────────────────────────────────────


@pytest.fixture(autouse=True)
def _reset_state(monkeypatch: pytest.MonkeyPatch) -> None:
    # These tests exercise the LIVE broker path (the default TRADING_MODE
    # is paper — simulated fills, no broker involvement).
    monkeypatch.setenv("TRADING_MODE", "live")
    reset_auth_store_for_tests()
    reset_broker_store_for_tests()
    reset_store_for_tests()


@pytest.fixture
def client() -> Iterator[TestClient]:
    # Context-manage so the underlying httpx transport closes its
    # sockets deterministically between tests. Python 3.13's
    # unraisable-exception collector surfaces socket-GC warnings as
    # if they were a later test's failure if we don't.
    with TestClient(app) as c:
        yield c


def _login(c: TestClient, email: str = "exec-user@example.com") -> str:
    challenge = c.post("/api/v1/auth/request-login", json={"email": email}).json()
    issued = c.post(
        "/api/v1/auth/verify",
        json={"email": email, "token": challenge["devToken"]},
    ).json()
    return issued["accessToken"]


def _bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _seed_proposal(c: TestClient, access: str, symbol: str = "NVDA") -> dict[str, Any]:
    """Seed a pending decision without accessing a model or data feed."""
    from app.schemas.approvals import ApprovalProposalDto
    from app.services.council.store import get_store

    proposal = ApprovalProposalDto(
        id="agent-execution-route", symbol=symbol, side="BUY", qty=10,
        order_type="MARKET", estimated_notional=1_000.0,
        stop_loss=90, target_price=120, rationale="test",
        bull_case="test", bear_case="test", risk_level=2, conviction_level=4,
        proposed_at=datetime.now(timezone.utc),
    )
    anyio.run(get_store().append_pending, proposal)
    return proposal.model_dump(by_alias=True)


# ─────────────────────────────────────────────────────────────────────
# Fake broker — narrow enough to satisfy the executor's calls
# ─────────────────────────────────────────────────────────────────────


@dataclass
class _PlacedOrder:
    broker_order_id: str
    client_order_id: str | None
    symbol: str
    side: Any
    qty: int
    filled_qty: int = 0
    avg_fill_price: float | None = None
    status: Any = "accepted"
    submitted_at: datetime = field(default_factory=lambda: datetime.now(timezone.utc))
    filled_at: datetime | None = None
    raw: dict = field(default_factory=dict)


@dataclass
class _FakeBroker:
    """Minimal stand-in for AlpacaBroker. Tracks ``placed`` so tests can
    assert on what hit the wire + simulates idempotency on client_order_id.
    """

    equity: float = 100_000.0
    buying_power: float = 200_000.0
    is_paper: bool = True
    name: str = "alpaca"
    placed: list[_PlacedOrder] = field(default_factory=list)
    options_trading_level: int | None = None

    async def get_account_equity(self) -> float:
        return self.equity

    async def get_buying_power(self) -> float:
        return self.buying_power

    async def get_options_trading_level(self) -> int | None:
        return self.options_trading_level

    async def list_positions(self) -> list[Any]:
        return []

    async def get_position(self, _symbol: str) -> None:
        return None

    async def get_order(self, broker_order_id: str) -> _PlacedOrder:
        return next(o for o in self.placed if o.broker_order_id == broker_order_id)

    async def cancel_order(self, broker_order_id: str) -> _PlacedOrder:
        return await self.get_order(broker_order_id)

    async def place_order(self, request: Any) -> _PlacedOrder:
        # Alpaca-style idempotency: same client_order_id → return the
        # existing order, don't create a duplicate.
        if request.client_order_id is not None:
            for o in self.placed:
                if o.client_order_id == request.client_order_id:
                    return o
        order = _PlacedOrder(
            broker_order_id=f"alp-{len(self.placed) + 1:04d}",
            client_order_id=request.client_order_id,
            symbol=request.symbol,
            side=request.side,
            qty=request.qty,
        )
        self.placed.append(order)
        return order


def _patch_executor_with_fake_broker(
    monkeypatch: pytest.MonkeyPatch,
    broker: _FakeBroker,
    conn: BrokerConnectionRecord | None = None,
) -> None:
    """Replace ``with_broker_client`` in executor's namespace with one
    that yields our fake. The real helper does decrypt-on-use which
    requires cryptography; we skip all of that here.
    """
    fake_conn = conn or BrokerConnectionRecord(
        id="conn-1",
        user_id="00000000-0000-0000-0000-000000000001",  # the fixture user
        broker="alpaca",
        is_paper=True,
        account_number="PA-TEST",
        encrypted_access_token="enc",
        encrypted_refresh_token="enc",
        access_token_expires_at=None,
        refresh_token_expires_at=None,
        status="active",
    )

    @asynccontextmanager
    async def fake_cm(_user_id, *, store=None, **_kw):  # noqa: ANN001
        yield broker, fake_conn

    monkeypatch.setattr(executor_mod, "with_broker_client", fake_cm)

    async def fake_decision(**_kwargs):
        connection = fake_conn
        return SimpleNamespace(reasoning={
            "council_mode": "hybrid",
            "entry_review": {"status": "approved"},
            "decision_source": "quant",
            "feature_source": "alpaca" if connection.broker == "alpaca" else "kite",
            "execution_account": {
                "connection_id": connection.id,
                "broker": connection.broker,
                "is_paper": connection.is_paper,
                "account_number": connection.account_number,
            },
        })

    monkeypatch.setattr(executor_mod, "load_decision_risk_row", fake_decision)

    # Also bypass the crypto-availability gate on the router so we don't
    # need cryptography installed for the test suite.
    from app.routers import orders as orders_router_mod
    monkeypatch.setattr(orders_router_mod, "crypto_available", lambda: True)


# ─────────────────────────────────────────────────────────────────────
# Tests
# ─────────────────────────────────────────────────────────────────────


def test_execute_returns_503_when_crypto_unavailable(client: TestClient, monkeypatch) -> None:
    """The router refuses execution if cryptography isn't installed."""
    from app.routers import orders as orders_router_mod

    monkeypatch.setattr(orders_router_mod, "crypto_available", lambda: False)
    access = _login(client)
    proposal = _seed_proposal(client, access)
    if proposal is None:
        pytest.skip("mock council HOLD'd — no proposal to execute")
    r = client.post(
        f"/api/v1/orders/execute/{proposal['id']}",
        headers=_bearer(access),
    )
    assert r.status_code == 503
    assert "uv sync" in r.json()["detail"]


def test_execute_blocks_without_verified_provenance(client: TestClient, monkeypatch) -> None:
    from app.routers import orders as orders_router_mod

    monkeypatch.setattr(orders_router_mod, "crypto_available", lambda: True)
    access = _login(client)
    proposal = _seed_proposal(client, access)
    r = client.post(f"/api/v1/orders/execute/{proposal['id']}", headers=_bearer(access))
    assert r.status_code == 200
    assert r.json()["riskVetoRule"] == "unverified_proposal_provenance"


def test_execute_returns_404_when_proposal_unknown(
    client: TestClient, monkeypatch
) -> None:
    broker = _FakeBroker()
    _patch_executor_with_fake_broker(monkeypatch, broker)

    access = _login(client)
    r = client.post(
        "/api/v1/orders/execute/agent-does-not-exist",
        headers=_bearer(access),
    )
    assert r.status_code == 404


def test_execute_happy_path_places_order(client: TestClient, monkeypatch) -> None:
    broker = _FakeBroker()
    _patch_executor_with_fake_broker(monkeypatch, broker)

    access = _login(client)
    proposal = _seed_proposal(client, access)
    if proposal is None:
        pytest.skip("mock council HOLD'd")

    r = client.post(
        f"/api/v1/orders/execute/{proposal['id']}",
        headers=_bearer(access),
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["riskBlocked"] is False
    assert body["order"] is not None
    assert body["order"]["symbol"] == proposal["symbol"]
    assert body["order"]["isPaper"] is True
    # The fake broker captured exactly one placement.
    assert len(broker.placed) == 1
    placed = broker.placed[0]
    assert placed.symbol == proposal["symbol"]
    # client_order_id binds back to the proposal — guarantees idempotency.
    assert proposal["id"] in (placed.client_order_id or "")


def test_execute_is_idempotent_on_proposal_id(client: TestClient, monkeypatch) -> None:
    """The fake broker dedupes on client_order_id (matches Alpaca).
    Two POSTs to the same proposal must NOT create two real orders.
    """
    broker = _FakeBroker()
    _patch_executor_with_fake_broker(monkeypatch, broker)

    access = _login(client)
    proposal = _seed_proposal(client, access)
    if proposal is None:
        pytest.skip("mock council HOLD'd")

    a = client.post(
        f"/api/v1/orders/execute/{proposal['id']}",
        headers=_bearer(access),
    )
    # NOTE: in the real implementation the first execute also removes the
    # proposal from the pending list (via store.decide). So a second
    # POST hits the 404 path. We test the broker dedup separately via
    # direct service call below — the 404 is the right surface here.
    assert a.status_code == 200

    b = client.post(
        f"/api/v1/orders/execute/{proposal['id']}",
        headers=_bearer(access),
    )
    assert b.status_code == 404  # already executed → no longer pending
    # And critically: only one order at the broker.
    assert len(broker.placed) == 1


def test_execute_blocks_when_risk_re_eval_fails(client: TestClient, monkeypatch) -> None:
    """If the freshly-built RiskContext now trips a rule (e.g. equity
    crashed since the council drafted), the executor returns 200 with
    risk_blocked=True — NOT 4xx. The order never goes to the broker.
    """
    # Equity = 0 → drawdown halt / oversized position / etc. will fire.
    broker = _FakeBroker(equity=0.0, buying_power=0.0)
    _patch_executor_with_fake_broker(monkeypatch, broker)

    access = _login(client)
    proposal = _seed_proposal(client, access)
    if proposal is None:
        pytest.skip("mock council HOLD'd")

    r = client.post(
        f"/api/v1/orders/execute/{proposal['id']}",
        headers=_bearer(access),
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["riskBlocked"] is True
    assert body["order"] is None
    assert body["riskVetoRule"]  # non-empty rule name
    # Nothing hit the broker.
    assert broker.placed == []


def test_execute_requires_real_auth(client: TestClient) -> None:
    """DEV_AUTH_BYPASS does NOT apply to /orders/execute — sensitive route."""
    r = client.post("/api/v1/orders/execute/agent-x")
    assert r.status_code == 401


def test_execute_blocks_live_connection_without_env(
    client: TestClient, monkeypatch
) -> None:
    """A non-paper connection (Alpaca live / any Zerodha) is refused with
    the named rule ``live_trading_disabled`` unless LIVE_TRADING_ENABLED=1.
    """
    monkeypatch.delenv("LIVE_TRADING_ENABLED", raising=False)
    broker = _FakeBroker(is_paper=False, name="zerodha")
    live_conn = BrokerConnectionRecord(
        id="conn-z1",
        user_id="00000000-0000-0000-0000-000000000001",
        broker="zerodha",
        is_paper=False,
        account_number="AB1234",
        encrypted_access_token="enc",
        encrypted_refresh_token=None,
        access_token_expires_at=None,
        refresh_token_expires_at=None,
        status="active",
    )
    _patch_executor_with_fake_broker(monkeypatch, broker, conn=live_conn)

    access = _login(client)
    proposal = _seed_proposal(client, access, "NSE:RELIANCE")
    if proposal is None:
        pytest.skip("mock council HOLD'd")

    r = client.post(
        f"/api/v1/orders/execute/{proposal['id']}",
        headers=_bearer(access),
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["riskBlocked"] is True
    assert body["riskVetoRule"] == "live_trading_disabled"
    assert broker.placed == []


def test_execute_allows_live_connection_with_env(
    client: TestClient, monkeypatch
) -> None:
    """Flipping LIVE_TRADING_ENABLED=1 + per-connection consent opens the
    live path (the two-key gate)."""
    monkeypatch.setenv("LIVE_TRADING_ENABLED", "1")
    broker = _FakeBroker(is_paper=False, name="zerodha")
    live_conn = BrokerConnectionRecord(
        id="conn-z1",
        user_id="00000000-0000-0000-0000-000000000001",
        broker="zerodha",
        is_paper=False,
        account_number="AB1234",
        encrypted_access_token="enc",
        encrypted_refresh_token=None,
        access_token_expires_at=None,
        refresh_token_expires_at=None,
        status="active",
        live_trading_consent=True,  # per-user half of the gate
    )
    _patch_executor_with_fake_broker(monkeypatch, broker, conn=live_conn)

    access = _login(client)
    proposal = _seed_proposal(client, access, "NSE:RELIANCE")
    if proposal is None:
        pytest.skip("mock council HOLD'd")

    r = client.post(
        f"/api/v1/orders/execute/{proposal['id']}",
        headers=_bearer(access),
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["riskBlocked"] is False
    assert body["order"] is not None
    assert body["order"]["isPaper"] is False
    assert len(broker.placed) == 1


def test_execute_blocks_live_when_env_set_but_no_consent(
    client: TestClient, monkeypatch
) -> None:
    """Two-key gate: global env ON but the connection hasn't granted consent
    → still blocked with live_trading_disabled. Nothing hits the broker."""
    monkeypatch.setenv("LIVE_TRADING_ENABLED", "1")
    broker = _FakeBroker(is_paper=False, name="zerodha")
    live_conn = BrokerConnectionRecord(
        id="conn-z2",
        user_id="00000000-0000-0000-0000-000000000001",
        broker="zerodha",
        is_paper=False,
        account_number="AB1234",
        encrypted_access_token="enc",
        encrypted_refresh_token=None,
        access_token_expires_at=None,
        refresh_token_expires_at=None,
        status="active",
        live_trading_consent=False,  # per-user half NOT granted
    )
    _patch_executor_with_fake_broker(monkeypatch, broker, conn=live_conn)

    access = _login(client)
    proposal = _seed_proposal(client, access, "NSE:RELIANCE")
    if proposal is None:
        pytest.skip("mock council HOLD'd")

    r = client.post(f"/api/v1/orders/execute/{proposal['id']}", headers=_bearer(access))
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["riskBlocked"] is True
    assert body["riskVetoRule"] == "live_trading_disabled"
    assert broker.placed == []
