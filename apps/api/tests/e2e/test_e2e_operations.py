"""Scenarios: the operator console. Admin-only, audited breaker reset,
heartbeats that survive a restart, and a paper panel that never sees ghost P&L."""

from __future__ import annotations

import asyncio
import json
import uuid

import pytest
from e2e_harness import (
    FIXTURE_USER,
    SimBroker,
    api_client,
    decision_row,
    equity_proposal,
    fleet_tick,
    patch_broker,
    seed_account,
    seed_pending_proposal,
)

from app.services.platform import heartbeat
from app.services.platform import operations as ops

pytestmark = [pytest.mark.e2e, pytest.mark.usefixtures("e2e_db")]
ME = "e2e@local.test"
RESET = "/api/v1/circuit-breaker/reset"


@pytest.fixture(autouse=True)
def _fresh_process(monkeypatch: pytest.MonkeyPatch) -> None:
    heartbeat._written.clear()
    monkeypatch.setenv("ADMIN_EMAILS", ME)
    monkeypatch.delenv("LIVE_TRADING_ENABLED", raising=False)


async def _halt(user_id: str = FIXTURE_USER) -> None:
    from engine.db.models import CircuitBreakerState
    from engine.db.session import async_session_factory

    async with async_session_factory()() as s:
        s.add(CircuitBreakerState(user_id=uuid.UUID(user_id), status="halted", halt_reason="drawdown",
                                  halt_observed_drawdown_pct=-3.5))
        await s.commit()


async def _audit(key: str) -> list:
    from app.services.platform.trading_mode import get_setting_store

    return await get_setting_store().audit(key)


async def _paper_fill(monkeypatch: pytest.MonkeyPatch) -> str:
    sim = SimBroker()
    sim.set_price("AAPL", 200.0)
    patch_broker(monkeypatch, sim, await seed_account())
    await seed_pending_proposal(equity_proposal(symbol="AAPL", qty=10, last=200.0, stop=190.0, target=220.0))
    async with api_client() as api:
        pid = (await api.get("/api/v1/approvals/pending")).json()[0]["id"]
        r = await api.post(f"/api/v1/approvals/{pid}/decision", json={"outcome": "approved", "exitMode": "agent"})
        assert r.json()["executed"] is True, r.text
    await fleet_tick(monkeypatch)
    return pid


async def test_operations_and_reset_are_admin_only(monkeypatch: pytest.MonkeyPatch) -> None:
    await seed_account()
    await _halt()
    monkeypatch.setenv("ADMIN_EMAILS", "someone-else@example.com")
    async with api_client() as api:
        assert (await api.get("/api/v1/admin/operations")).status_code == 403
        assert (await api.post(RESET, json={"note": "a perfectly long note"})).status_code == 403
        monkeypatch.setenv("ADMIN_EMAILS", ME)
        body = (await api.get("/api/v1/admin/operations")).json()
    assert set(body) >= {"runtime", "safety", "paper", "funnel", "spend", "errors"}
    assert body["errors"] == {}
    assert body["safety"]["breaker"]["halted"] is True  # the 403 attempt changed nothing


@pytest.mark.parametrize("note", ["", "   ", "too short"])
async def test_reset_requires_a_real_note(note: str) -> None:
    await seed_account()
    await _halt()
    async with api_client() as api:
        assert (await api.post(RESET, json={"note": note})).status_code == 422
        assert (await api.post(RESET, json={})).status_code == 422
    assert await _audit(f"breaker.reset.{FIXTURE_USER}") == []
    from app.services.platform import circuit_breaker_service as cb

    assert (await cb.get_status(FIXTURE_USER)).halted is True


async def test_reset_audits_and_leaves_trading_mode_and_consent_alone() -> None:
    from app.services.platform import circuit_breaker_service as cb
    from app.services.platform import trading_mode as tm
    from engine.db.models import BrokerConnection
    from engine.db.session import async_session_factory

    conn = await seed_account(live_consent=True)
    await _halt()
    await tm.set_live_trading(False, changed_by="setup")
    async with api_client() as api:
        r = await api.post(RESET, json={"note": "  drawdown reviewed, cleared  "})
        assert r.status_code == 200 and r.json()["halted"] is False
        # nothing left to reset
        assert (await api.post(RESET, json={"note": "second attempt here"})).status_code == 409
        board = (await api.get("/api/v1/admin/operations")).json()["safety"]
    rows = await _audit(f"breaker.reset.{FIXTURE_USER}")
    assert len(rows) == 1 and rows[0].changed_by == ME
    saved = json.loads(rows[0].new_value)
    assert saved["note"] == "drawdown reviewed, cleared"
    assert saved["previous"]["status"] == "halted" and saved["previous"]["reason"] == "drawdown"
    assert board["breaker"]["lastReset"]["note"] == "drawdown reviewed, cleared"
    assert (await cb.get_status(FIXTURE_USER)).halted is False
    assert (await tm.live_trading_state()).enabled is False
    assert len(await tm.get_setting_store().audit(tm.SETTING_KEY)) == 1  # only the setup write
    async with async_session_factory()() as s:
        row = await s.get(BrokerConnection, uuid.UUID(conn.id))
        assert row.live_trading_consent is True and row.status == "active"


async def test_reset_only_touches_the_admins_own_breaker() -> None:
    from app.services.platform import circuit_breaker_service as cb
    from engine.db.models import User
    from engine.db.session import async_session_factory

    await seed_account()
    other = uuid.uuid4()
    async with async_session_factory()() as s:
        s.add(User(id=other, email="other@local.test", display_name="O"))
        await s.commit()
    await _halt()
    await _halt(str(other))
    async with api_client() as api:
        assert (await api.post(RESET, json={"note": "clearing my own halt"})).status_code == 200
    assert (await cb.get_status(str(other))).halted is True


async def test_heartbeats_survive_a_fresh_process() -> None:
    await seed_account()
    heartbeat.completed("Reconciler")
    heartbeat.completed("Reconciler")  # throttled: one write
    await asyncio.gather(*heartbeat._pending)
    heartbeat._written.clear()  # a restart forgets everything held in memory
    async with api_client() as api:
        tasks = {t["key"]: t for t in (await api.get("/api/v1/admin/operations")).json()["runtime"]["tasks"]}
    assert tasks["reconciler"]["at"] is not None and tasks["reconciler"]["lagSeconds"] < 60
    assert tasks["order_sync"]["at"] is None and tasks["order_sync"]["lagSeconds"] is None


async def test_heartbeat_writes_are_throttled(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[str] = []

    async def spy(key, at):
        calls.append(key)

    monkeypatch.setattr(heartbeat, "_persist", spy)
    for _ in range(5):
        heartbeat.completed("Order sync")
    await asyncio.gather(*heartbeat._pending)
    assert calls == ["hb.order_sync"]


async def test_failed_heartbeat_write_does_not_break_the_tick(monkeypatch: pytest.MonkeyPatch) -> None:
    import engine.db.session as db_session

    def boom():
        raise RuntimeError("database gone")

    monkeypatch.setattr(db_session, "async_session_factory", boom)
    heartbeat.completed("Position manager")  # must not raise
    await asyncio.gather(*heartbeat._pending)
    assert "hb.position_manager" not in heartbeat._written  # so the next tick retries


async def test_a_full_fleet_tick_records_heartbeats(monkeypatch: pytest.MonkeyPatch, outbox: list[dict]) -> None:
    await _paper_fill(monkeypatch)
    await asyncio.gather(*heartbeat._pending)
    async with api_client() as api:
        tasks = {t["key"]: t for t in (await api.get("/api/v1/admin/operations")).json()["runtime"]["tasks"]}
    assert tasks["reconciler"]["at"] is not None and tasks["order_sync"]["at"] is not None


async def test_shared_broker_account_is_detected() -> None:
    from e2e_harness import SimConnection

    from engine.db.models import BrokerConnection, User
    from engine.db.session import async_session_factory

    await seed_account()
    other = uuid.uuid4()
    async with async_session_factory()() as s:
        s.add(User(id=other, email="other@local.test", display_name="O"))
        await s.flush()
        s.add(BrokerConnection(id=uuid.uuid4(), user_id=other, broker="alpaca", is_paper=True,
                               encrypted_access_token="x", status="active",
                               account_number=SimConnection.account_number))
        await s.commit()
    async with api_client() as api:
        shared = (await api.get("/api/v1/admin/operations")).json()["spend"]["sharedAccounts"]
    assert shared == 1


async def test_ghost_pnl_never_enters_paper_results(monkeypatch: pytest.MonkeyPatch, outbox: list[dict]) -> None:
    from decimal import Decimal

    from engine.db.models import GhostOutcome
    from engine.db.session import async_session_factory

    pid = await _paper_fill(monkeypatch)
    decision = await decision_row(pid)
    before = await ops.report(str(decision.user_id))
    async with async_session_factory()() as s:
        s.add(GhostOutcome(decision_id=decision.id, reason="vetoed", side="buy", qty=10,
                           entry_price=Decimal("200"), entry_source="test", status="final",
                           ghost_pnl=Decimal("999999.00")))
        await s.commit()
    after = await ops.report(str(decision.user_id))
    assert after["paper"] == before["paper"]
    assert "999999" not in json.dumps(after["paper"], default=str)
    assert "ghost" not in json.dumps(after["paper"], default=str).lower()


@pytest.mark.parametrize("rule", ["event_veto", "event_check_failed"])
async def test_an_event_veto_passed_risk_and_stopped_there(
    monkeypatch: pytest.MonkeyPatch, outbox: list[dict], rule: str
) -> None:
    from sqlalchemy import update

    from engine.db.models import AgentDecision
    from engine.db.session import async_session_factory

    decision = await decision_row(await _paper_fill(monkeypatch))

    async def steps() -> tuple[dict, list]:
        funnel = (await ops.report(str(decision.user_id)))["funnel"]
        return {x["key"]: x["count"] for x in funnel["steps"]}, funnel["vetoes"]

    assert (await steps())[0]["event"] == 1
    for stored, kind, risk in ((rule, "event", 1), ("max_position_pct", "risk", 0)):
        async with async_session_factory()() as s:
            await s.execute(update(AgentDecision).where(AgentDecision.id == decision.id).values(
                risk_approved=False, risk_veto_rule=stored))
            await s.commit()
        counts, vetoes = await steps()
        assert counts["risk"] == risk and counts["event"] == 0
        assert vetoes == [{"kind": kind, "rule": stored, "total": 1}]


async def test_a_garbled_review_does_not_break_the_report(monkeypatch: pytest.MonkeyPatch, outbox: list[dict]) -> None:
    from sqlalchemy import update

    from engine.db.models import AgentDecision
    from engine.db.session import async_session_factory

    decision = await decision_row(await _paper_fill(monkeypatch))
    async with async_session_factory()() as s:
        await s.execute(update(AgentDecision).where(AgentDecision.id == decision.id).values(
            reasoning={**decision.reasoning, "hybrid_review": "garbage"}))
        await s.commit()
    got = await ops.report(str(decision.user_id))
    assert got["errors"] == {} and got["funnel"]["modelReviews"] == 0
