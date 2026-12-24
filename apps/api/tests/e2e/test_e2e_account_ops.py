"""Scenarios: operating the account — the kill switch, and a lost broker ack.

Same harness as test_e2e_option_lifecycle.py: a private Postgres database,
SimBroker, the real HTTP routes and the production fleet tick.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from decimal import Decimal

import pytest
from e2e_harness import (
    FIXTURE_USER,
    SimBroker,
    _Held,
    api_client,
    decision_row,
    fleet_tick,
    occ_for,
    option_proposal,
    order_rows,
    patch_broker,
    seed_account,
    seed_pending_proposal,
)

from broker.types import AccountActivity

pytestmark = [pytest.mark.e2e, pytest.mark.usefixtures("e2e_db")]


@pytest.fixture
def options_on(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ALLOW_OPTIONS", "1")
    monkeypatch.delenv("TRADING_MODE", raising=False)


async def _approve(occ: str, expiry, *, exit_mode: str = "agent") -> str:
    await seed_pending_proposal(option_proposal(
        occ=occ, underlying="NVDA", strike=250.0, expiry=expiry, limit=2.55,
    ))
    async with api_client() as api:
        pid = (await api.get("/api/v1/approvals/pending")).json()[0]["id"]
        r = await api.post(f"/api/v1/approvals/{pid}/decision",
                           json={"outcome": "approved", "exitMode": exit_mode})
        assert r.status_code == 200 and r.json()["executed"], r.text
    return pid


async def test_flatten_all_closes_everything_and_turns_auto_approve_off(
    monkeypatch: pytest.MonkeyPatch, options_on: None, outbox: list[dict],
) -> None:
    from sqlalchemy import select

    from engine.db.models import BrokerConnection
    from engine.db.session import async_session_factory

    sim = SimBroker()
    expiry = (datetime.now(UTC) + timedelta(days=30)).date()
    occ = occ_for("NVDA", expiry, "call", 250.0)
    sim.set_price(occ, 2.50)
    sim.set_price("AAPL", 200.0)
    sim.held["AAPL"] = _Held(10, 190.0)  # bought by hand at the broker: no decision
    patch_broker(monkeypatch, sim, await seed_account(auto_approve=True))
    pid = await _approve(occ, expiry)
    await fleet_tick(monkeypatch)  # fill, stop, and a snapshot that lists AAPL

    async with api_client() as api:
        listed = {p["symbol"] for p in (await api.get("/api/v1/positions")).json()}
        assert listed == {"NVDA", "AAPL"}
        sim.set_price(occ, 3.10)
        r = await api.post("/api/v1/positions/flatten-all")
        assert r.status_code == 200, r.text
        body = r.json()

    assert body["autoApproveRevoked"] == 1
    assert sorted((p["symbol"], p["closed"]) for p in body["positions"]) == [
        ("AAPL", True), ("NVDA", True)]
    assert sim.held == {}, "every position must be gone at the broker"

    await fleet_tick(monkeypatch, market_open=False)
    d = await decision_row(pid)
    assert d.close_reason == "user_kill_switch"
    assert d.realized_pnl == Decimal("55.00")  # (3.10 - 2.55) x 100
    async with async_session_factory()() as s:
        consent = (await s.execute(select(BrokerConnection.auto_approve_consent))).scalar_one()
    assert consent is False


async def test_a_lost_broker_ack_still_leaves_the_position_managed_and_closable(
    monkeypatch: pytest.MonkeyPatch, options_on: None, outbox: list[dict],
) -> None:
    """The order reached the broker but its acknowledgement was never
    stored (a DB hiccup between submit and stamp): the orders row stays
    `pending` with no broker id. Orphan adoption must still give the
    decision its fill, and once the row is past the grace, a close the user
    makes at the broker must still be detected."""
    from app.services.orders import executor, order_sync

    async def _lost(**_kw: object) -> None:
        raise RuntimeError("connection reset while stamping the ack")

    sim = SimBroker()
    expiry = (datetime.now(UTC) + timedelta(days=30)).date()
    occ = occ_for("NVDA", expiry, "call", 250.0)
    sim.set_price(occ, 2.50)
    patch_broker(monkeypatch, sim, await seed_account())
    monkeypatch.setattr(executor, "persist_order_result", _lost)
    pid = await _approve(occ, expiry)

    await fleet_tick(monkeypatch)
    d = await decision_row(pid)
    assert d.fill_qty == 1, "orphan adoption must heal the fill"
    rows = await order_rows(pid)
    assert [(r.status, r.broker_order_id) for r in rows if not
            r.client_order_id.startswith("agent-protstop-")] == [("pending", None)]

    sim.held.pop(occ)  # the user sells it in the Alpaca app
    sim.set_price(occ, 2.00)
    await fleet_tick(monkeypatch, market_open=False)
    assert (await decision_row(pid)).closed_at is None, "inside the grace: still in flight"

    # Another contract's expiry must not be read as this one's.
    sim.activities.append(AccountActivity(
        activity_id="x", activity_type="OPEXP", symbol=occ_for("NVDA", expiry, "call", 260.0),
        qty=-1.0, day=datetime.now(UTC).date(),
    ))
    monkeypatch.setattr(order_sync, "UNACKED_ORDER_GRACE", timedelta(0))
    await fleet_tick(monkeypatch, market_open=False)
    d = await decision_row(pid)
    assert d.close_reason == "external_broker"
    # From the last snapshot mark before it vanished (2.50), per contract x 100.
    assert d.realized_pnl == Decimal("-5.00")


async def test_a_failed_activities_read_still_records_the_close(
    monkeypatch: pytest.MonkeyPatch, options_on: None, outbox: list[dict],
) -> None:
    sim = SimBroker()
    expiry = (datetime.now(UTC) + timedelta(days=30)).date()
    occ = occ_for("NVDA", expiry, "call", 250.0)
    sim.set_price(occ, 2.50)
    patch_broker(monkeypatch, sim, await seed_account())
    pid = await _approve(occ, expiry, exit_mode="manual")
    await fleet_tick(monkeypatch)

    sim.expire(occ)
    sim.activities_error = RuntimeError("403 from the activities endpoint")
    await fleet_tick(monkeypatch, market_open=False)
    assert (await decision_row(pid)).close_reason == "external_broker"


async def test_the_status_screen_shows_your_account_and_nobody_elses() -> None:
    """On 2026-12-24 it showed another account's halt and that account's old runs."""
    import uuid
    from datetime import UTC, datetime, timedelta

    from app.services.platform.health import build_health_report
    from engine.db.models import AgentDecision, CircuitBreakerState, PositionsSnapshot, User
    from engine.db.session import async_session_factory

    mine, other = uuid.UUID(FIXTURE_USER), uuid.uuid4()
    now = datetime.now(UTC)
    async with async_session_factory()() as s:
        for uid, mail in ((mine, "me@local.test"), (other, "other@local.test")):
            if await s.get(User, uid) is None:
                s.add(User(id=uid, email=mail, display_name="x"))
        await s.flush()
        s.add(CircuitBreakerState(user_id=other, status="halted", halted_at=now, halt_reason="theirs"))
        for uid, age in ((mine, 5), (other, 0)):
            s.add(PositionsSnapshot(user_id=uid, captured_at=now - timedelta(minutes=age), source="alpaca",
                                    account_equity=1, cash=1, buying_power=1, open_positions=[], raw={}))
        s.add(AgentDecision(user_id=mine, symbol="SPY", horizon="short", triggered_at=now, final_action="HOLD"))
        await s.commit()
    report = await build_health_report(user_id=FIXTURE_USER)
    assert "HALTED" not in report.reconciler.label and "5m ago" in report.reconciler.label
    assert report.council.label.startswith("1 run in last 24h"), report.council.label
    theirs = await build_health_report(user_id=str(other))
    assert theirs.reconciler.status == "danger" and theirs.council.status == "warning"


async def test_a_refused_order_keeps_the_reason(monkeypatch: pytest.MonkeyPatch) -> None:
    import uuid

    from app.services.orders.order_store import (
        mark_order_submit_failed,
        persist_linked_order_submit,
    )
    from engine.db.models import Order
    from engine.db.session import async_session_factory

    conn = await seed_account()
    row = await persist_linked_order_submit(
        user_id=FIXTURE_USER, broker_connection_id=conn.id, decision_id=None, client_order_id="c-1",
        symbol="PG", side="SELL", qty=1, is_paper=True, order_type="MARKET")
    await mark_order_submit_failed(row, RuntimeError("insufficient qty available"))
    async with async_session_factory()() as s:
        saved = await s.get(Order, uuid.UUID(str(row)))
        assert (saved.status, saved.rejected_reason) == ("rejected", "RuntimeError: insufficient qty available")
