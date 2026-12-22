"""Scenarios: the equity path end to end (PLAN_PLATFORM Phase 5's
precondition for INSTRUMENT_ROUTER_ENABLED: the account has 6 equity
fills and 0 closes in its history, so nothing had exercised the close)."""

from __future__ import annotations

from decimal import Decimal

import pytest
from e2e_harness import (
    SimBroker,
    api_client,
    decision_row,
    equity_proposal,
    fleet_tick,
    order_rows,
    patch_broker,
    seed_account,
    seed_pending_proposal,
)

pytestmark = [pytest.mark.e2e, pytest.mark.usefixtures("e2e_db")]


async def _buy_aapl(monkeypatch: pytest.MonkeyPatch, sim: SimBroker) -> str:
    sim.set_price("AAPL", 200.0)
    patch_broker(monkeypatch, sim, await seed_account())
    await seed_pending_proposal(
        equity_proposal(symbol="AAPL", qty=10, last=200.0, stop=190.0, target=220.0)
    )
    async with api_client() as api:
        pid = (await api.get("/api/v1/approvals/pending")).json()[0]["id"]
        r = await api.post(f"/api/v1/approvals/{pid}/decision",
                           json={"outcome": "approved", "exitMode": "agent"})
        assert r.status_code == 200, r.text
        assert r.json()["executed"] is True, r.json()
    await fleet_tick(monkeypatch)
    return pid


@pytest.mark.parametrize(
    ("move_to", "reason", "pnl"),
    [(185.0, "bracket_stop", Decimal("-150.00")), (225.0, "bracket_target", Decimal("200.00"))],
)
async def test_a_bracket_leg_that_fills_closes_the_decision_with_its_own_reason(
    monkeypatch: pytest.MonkeyPatch, outbox: list[dict], move_to: float, reason: str,
    pnl: Decimal,
) -> None:
    """The stop leg elects at 190 (target leg at 220 fills at 220); the
    exit is the broker's own child order, which has no orders row of ours.
    It must still close the decision with the leg's real fill, not be
    mistaken for the user selling at Alpaca."""
    sim = SimBroker()
    pid = await _buy_aapl(monkeypatch, sim)
    d = await decision_row(pid)
    assert d.fill_qty == 10 and d.fill_avg_price == Decimal("200.0000")

    sim.set_price("AAPL", move_to)
    assert "AAPL" not in sim.held
    await fleet_tick(monkeypatch, market_open=False)

    d = await decision_row(pid)
    assert d.close_reason == reason
    assert d.realized_pnl == pnl
    async with api_client() as api:
        rows = (await api.get("/api/v1/agent/accountability")).json()["strategies"]
        assert len(rows) == 1 and rows[0]["direction"] == "long"
        assert rows[0]["closed"] == 1 and rows[0]["wins"] == int(pnl > 0)
        assert rows[0]["realized"] == float(pnl)


@pytest.mark.parametrize("reached_broker", [False, True])
async def test_a_close_the_server_never_confirmed_cannot_strand_the_position(
    monkeypatch: pytest.MonkeyPatch, outbox: list[dict], reached_broker: bool
) -> None:
    """Production, 2026-09-08 to 2026-12-22: the process died between writing
    the close row and stamping the broker's id. The row stayed pending, every
    later tick read "a close is in flight", and four positions never exited."""
    from datetime import UTC, datetime, timedelta

    from sqlalchemy import update

    from broker.types import OrderRequest, OrderType, Side, TimeInForce
    from engine.db.models import AgentDecision, Order
    from engine.db.session import async_session_factory

    sim = SimBroker()
    pid = await _buy_aapl(monkeypatch, sim)
    d = await decision_row(pid)
    entry = (await order_rows(pid))[0]
    client_id = f"agent-close-{d.id}"
    now = datetime.now(UTC)
    async with async_session_factory()() as s:
        await s.execute(update(AgentDecision).where(AgentDecision.id == d.id).values(
            user_responded_at=now - timedelta(days=120)))
        s.add(Order(
            user_id=d.user_id, broker_connection_id=entry.broker_connection_id,
            agent_decision_id=d.id, client_order_id=client_id, symbol="AAPL", side="SELL",
            qty=10, order_type="MARKET", status="pending", is_paper=True,
            submitted_at=now - timedelta(hours=1),
        ))
        await s.commit()
    if reached_broker:
        await sim.cancel_open_orders("AAPL")
        await sim.place_order(OrderRequest(
            symbol="AAPL", side=Side.SELL, qty=10, order_type=OrderType.MARKET,
            time_in_force=TimeInForce.DAY, client_order_id=client_id))

    for _ in range(3):
        await fleet_tick(monkeypatch)

    assert "AAPL" not in sim.held
    assert (await decision_row(pid)).closed_at is not None
    sells = [o for o in sim.orders.values() if o.side is Side.SELL and o.filled_qty]
    assert len(sells) == 1, "the position must be sold exactly once"


@pytest.mark.parametrize(("price", "reason"), [(195.0, None), (189.0, "agent_stop"), (221.0, "agent_target")])
async def test_a_trade_whose_broker_stop_was_cancelled_is_still_watched(
    monkeypatch: pytest.MonkeyPatch, outbox: list[dict], price: float, reason: str | None,
) -> None:
    """Production, 2026-12-22: selling one lot of AVGO and DRAM cancelled the resting
    stop of the other lot, and nothing else watched its price."""
    sim = SimBroker()
    pid = await _buy_aapl(monkeypatch, sim)
    await sim.cancel_open_orders("AAPL")
    sim.set_price("AAPL", price)
    for _ in range(3):
        await fleet_tick(monkeypatch)
    d = await decision_row(pid)
    assert d.close_reason == reason and ("AAPL" in sim.held) == (reason is None)


@pytest.mark.parametrize("trouble", ["leg still working", "broker unreadable"])
async def test_the_app_never_sells_beside_a_broker_stop_that_may_still_work(
    monkeypatch: pytest.MonkeyPatch, outbox: list[dict], trouble: str,
) -> None:
    from app.services.orders import order_sync

    sim = SimBroker()
    pid = await _buy_aapl(monkeypatch, sim)
    sim.prices["AAPL"] = 185.0  # through the stop, which has not elected yet
    if trouble == "broker unreadable":
        await sim.cancel_open_orders("AAPL")

        async def unreadable(_order_id: str) -> None:
            raise TimeoutError

        async def no_sync(*_a: object, **_k: object) -> None:
            return None

        monkeypatch.setattr(sim, "get_order", unreadable)
        monkeypatch.setattr(order_sync, "sync_user_orders_and_positions", no_sync)
    await fleet_tick(monkeypatch)
    assert sim.held["AAPL"].qty == 10
    assert (await decision_row(pid)).close_reason is None


async def test_stock_sold_by_hand_at_the_broker_is_an_external_close(
    monkeypatch: pytest.MonkeyPatch, outbox: list[dict],
) -> None:
    """No leg filled and no order of ours: the user sold in the Alpaca app.
    P&L comes from the last snapshot mark, x1 for stock (the multiplier
    only applies to contracts)."""
    sim = SimBroker()
    pid = await _buy_aapl(monkeypatch, sim)
    sim.set_price("AAPL", 204.0)
    await fleet_tick(monkeypatch, market_open=False)  # snapshot marks 204

    await sim.cancel_open_orders("AAPL")  # Alpaca cancels the legs on a manual sell
    sim.held.pop("AAPL")
    await fleet_tick(monkeypatch, market_open=False)

    d = await decision_row(pid)
    assert d.close_reason == "external_broker"
    assert d.realized_pnl == Decimal("40.00")  # (204 - 200) x 10 shares
    assert any(p["title"] == "Position closed at broker" for p in outbox)


async def test_quant_council_to_paper_fill_without_a_model(monkeypatch):
    """Do not pre-seed the decision. Run sizing, risk, persistence and the API."""
    from datetime import datetime
    from zoneinfo import ZoneInfo

    from e2e_harness import FIXTURE_USER

    from trading_agents.memory import get_decision_log
    from trading_agents.runtime import run_council

    monkeypatch.setenv("MORROW_MODE", "quant")
    monkeypatch.setenv("MAX_DAILY_LLM_SPEND_USD", "0")
    monkeypatch.setattr("trading_agents.runtime.LLM", lambda: pytest.fail("Unexpected model"))
    sim = SimBroker()
    sim.set_price("NVDA", 100.0)
    conn = await seed_account()
    patch_broker(monkeypatch, sim, conn)
    await fleet_tick(monkeypatch)
    inputs = {
        "execution_account": {"connection_id": conn.id, "broker": "alpaca",
                              "is_paper": True, "account_number": conn.account_number},
        "feature_source": "alpaca", "portfolio_equity_source": "account",
        "portfolio_equity": await sim.get_account_equity(), "last_price": 100.0,
        "price_day": datetime.now(ZoneInfo("America/New_York")).date().isoformat(),
        "technicals": {"trend_regime": "uptrend", "dma20_pct": 2, "dma50_pct": 4,
                       "atr_14": 2, "rsi_14": 55, "volume_ratio_20d": 1.6},
        "quant": {"ret_252d_pct": 20, "ret_63d_pct": 10, "ret_21d_pct": 6,
                  "sharpe": 1, "atr_zscore": 0.5, "realized_vol_pct": 25,
                  "corr_benchmark": 0.5, "price_zscore_20": 0.5, "donchian_pct": 90},
    }
    result = await run_council(symbol="NVDA", user_id=FIXTURE_USER,
                               decision_log=get_decision_log(), feature_provider=lambda *_: inputs)
    assert result["risk_approved"], result["risk_reason"]
    pid = result["proposal"]["id"]
    async with api_client() as api:
        response = await api.post(f"/api/v1/approvals/{pid}/decision",
                                  json={"outcome": "approved", "exitMode": "agent"})
        assert response.status_code == 200, response.text
        assert response.json()["executed"], response.json()
    await fleet_tick(monkeypatch)
    row = await decision_row(pid)
    assert row.reasoning["decision_source"] == "quant"
    assert row.fill_qty == sim.held["NVDA"].qty > 0


async def test_operations_observes_paper_fill(monkeypatch: pytest.MonkeyPatch, outbox: list[dict]) -> None:
    from app.services.platform.operations import report

    pid = await _buy_aapl(monkeypatch, SimBroker())
    decision = await decision_row(pid)
    result = await report(str(decision.user_id))
    assert {x["key"]: x["count"] for x in result["funnel"]["steps"]}["filled"] == 1
    assert result["paper"]["rows"][0]["filled"] == 1
    assert result["paper"]["rows"][0]["realized"] is None
    assert result["errors"] == {}


async def test_strategy_pause_blocks_pending_equity_buy(monkeypatch: pytest.MonkeyPatch) -> None:
    from sqlalchemy import update

    from app.services.platform.trading_mode import get_setting_store
    from engine.db.models import AgentDecision
    from engine.db.session import async_session_factory

    sim = SimBroker()
    sim.set_price("AAPL", 200.0)
    patch_broker(monkeypatch, sim, await seed_account())
    proposal = equity_proposal(symbol="AAPL", qty=10, last=200, stop=190, target=220)
    await seed_pending_proposal(proposal)
    async with async_session_factory()() as session:
        await session.execute(update(AgentDecision).where(
            AgentDecision.proposal["id"].astext == proposal.id
        ).values(selected_strategy="momentum"))
        await session.commit()
    await get_setting_store().set("pause.buy.momentum", "1", changed_by="test")
    async with api_client() as api:
        response = await api.post(f"/api/v1/approvals/{proposal.id}/decision",
                                  json={"outcome": "approved", "exitMode": "agent"})
        assert response.json()["riskVetoRule"] == "strategy_paused", response.text
        assert "AAPL" not in sim.held


async def test_paper_exit_monitor(monkeypatch: pytest.MonkeyPatch, outbox: list[dict]) -> None:
    from uuid import uuid4

    from sqlalchemy import update

    from app.services.notifications import exit_watch
    from engine.db import async_session_factory
    from engine.db.models import AgentDecision

    sim = SimBroker()
    pid = await _buy_aapl(monkeypatch, sim)
    sim.set_price("AAPL", 225)
    await fleet_tick(monkeypatch, market_open=False)
    d = await decision_row(pid)
    factory = async_session_factory()
    assert await exit_watch.collect(factory, d.user_id) == 0
    async with factory() as session, session.begin():
        await session.execute(update(AgentDecision).where(AgentDecision.id == d.id)
                              .values(approval_mode="auto", exit_mode="agent"))
    assert await exit_watch.collect(factory, uuid4()) == 0
    assert await exit_watch.collect(factory, d.user_id) == 1
    assert await exit_watch.collect(factory, d.user_id) == 0
    assert await exit_watch.recent(factory, uuid4()) == []
    notices = await exit_watch.recent(factory, d.user_id)
    assert len(notices) == 1 and notices[0]["pnl"] == 200
    assert notices[0]["exit"] == "Broker profit target filled"
    assert sum(msg.get("title") == "Morrow · Paper trade closed" for msg in outbox) == 1


async def test_filled_ledger_and_saved_review(monkeypatch, outbox):
    sim = SimBroker()
    pid = await _buy_aapl(monkeypatch, sim)
    async with api_client() as api:
        ledger = (await api.get("/api/v1/decisions?action=FILLED")).json()
        assert ledger["decisions"][0]["fillQty"] == 10
        pid = str((await decision_row(pid)).id)
        assert ledger["decisions"][0]["id"] == pid
        positions = (await api.get("/api/v1/positions")).json()
        filled_at = positions[0]["entryFilledAt"]
        assert filled_at
        sim.set_price("AAPL", 225)
        await fleet_tick(monkeypatch, market_open=False)
        history = (await api.get("/api/v1/positions/history")).json()
        assert history["positions"][0]["entryFilledAt"] == filled_at
        queue = "/api/v1/review/queue?windowDays=30"
        assert (await api.get(queue)).json()["items"][0]["decisionId"] == pid
        grade = await api.post("/api/v1/review/" + pid, json={"grade": "good", "notes":"[Well executed] held the plan"})
        assert grade.status_code == 200
        assert (await api.get(queue)).json()["items"] == []
        audit = (await api.get("/api/v1/decisions/agent-activity")).json()
        assert audit["grades"][0]["id"] == pid
        assert audit["grades"][0]["grade"] == "good"
        assert (audit["cleared"], audit["event_passed"], audit["submitted"], audit["filled"]) == (1, 1, 1, 1)
        result = await api.get("/api/v1/decisions/paper-performance")
        assert result.status_code == 200
        report = result.json()
        assert report["history"]["strategies"][0]["trades"] == 1
        assert report["overlaps"] == []
        learn = (await api.get("/api/v1/review/learning")).json()
        assert learn["memory"][0]["notes"] == "[Well executed] held the plan"
        assert learn["rules"] == []
        response = await api.put("/api/v1/review/learning/rule", json={
            "strategy":"momentum", "side":"BUY", "regime":"bull", "enabled":True})
        assert response.status_code == 409
        assert (await api.post("/api/v1/review/passes/"+pid,json={"grade":"bad"})).status_code == 404
