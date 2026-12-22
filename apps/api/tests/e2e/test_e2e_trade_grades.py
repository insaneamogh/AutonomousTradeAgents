"""Scenarios: past trades corrected from the broker's records, then graded."""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any

import pytest
from e2e_harness import FIXTURE_USER, SimBroker, api_client, fleet_tick, patch_broker, seed_account
from sqlalchemy import select

from app.services.council import trade_grades
from app.services.orders import order_sync
from broker.types import AccountActivity
from engine.db.models import AgentDecision
from engine.db.session import async_session_factory
from engine.features.technicals import DailyBar

pytestmark = [pytest.mark.e2e, pytest.mark.usefixtures("e2e_db")]
OPENED = datetime(2026, 12, 1, 15, 0, tzinfo=UTC)
CLOSED = datetime(2026, 12, 8, 20, 0, tzinfo=UTC)
OCC = "XLF261204C00058000"


async def add(symbol: str, *, user: str = FIXTURE_USER, side: str = "BUY", qty: int = 10, price: str = "100",
              pnl: str | None, reason: str = "agent_time", **proposal: Any) -> uuid.UUID:
    ident = uuid.uuid4()
    async with async_session_factory()() as s:
        s.add(AgentDecision(
            id=ident, user_id=uuid.UUID(user), symbol=symbol, horizon="short", triggered_at=OPENED, final_action=side,
            risk_approved=True, user_response="approved", user_responded_at=OPENED, fill_qty=qty,
            fill_avg_price=Decimal(price), closed_at=CLOSED, close_reason=reason,
            realized_pnl=Decimal(pnl) if pnl is not None else None, selected_strategy="momentum",
            proposal={"side": side, **proposal}, reasoning={}, exit_mode="agent"))
        await s.commit()
    return ident


async def test_an_old_expiry_gets_its_loss_back_and_a_real_sale_is_left_alone(monkeypatch, outbox) -> None:
    order_sync._options_asked.clear()
    sim = SimBroker()
    patch_broker(monkeypatch, sim, await seed_account())
    option = {"isOption": True, "multiplier": 100}
    expired = await add("XLF", qty=5, price="1.25", pnl=None, reason="external_broker", occSymbol=OCC, **option)
    exercised = await add("GILD", qty=2, price="5.8", pnl="-80", reason="external_broker",
                          occSymbol="GILD261204C00150000", **option)
    sold = await add("F", qty=1, price="1", pnl=None, reason="external_broker",
                     occSymbol="F261204C00015000", **option)
    sim.activities = [
        AccountActivity(activity_id="a", activity_type="OPEXP", symbol=OCC, qty=-5, day=date(2026, 12, 4)),
        AccountActivity(activity_id="a", activity_type="OPEXC", symbol="GILD261204C00150000", qty=-2, day=date(2026, 12, 4)),
    ]
    await fleet_tick(monkeypatch, market_open=False)
    async with async_session_factory()() as s:
        rows = {d.id: d for d in (await s.execute(select(AgentDecision))).scalars()}
    assert (rows[expired].close_reason, rows[expired].realized_pnl) == ("option_expired", Decimal("-625.00"))
    assert (rows[exercised].close_reason, rows[exercised].realized_pnl) == ("option_exercised", Decimal("-80.00"))
    assert (rows[sold].close_reason, rows[sold].realized_pnl) == ("external_broker", None)
    assert not [p for p in outbox if p.get("title") == "Option expired"], "no alert for an old expiry"


async def test_the_report_grades_every_closed_trade_of_this_user_only(monkeypatch) -> None:
    await seed_account()

    async def bars(_symbols: Any) -> dict:
        days = [OPENED.date() + timedelta(days=i) for i in range(8)]
        return {"SPY": [DailyBar(d, 500, 505, 495, 500, 1e6) for d in days],
                "WIN": [DailyBar(d, 100 + i, 101 + i, 99 + i, 100 + i, 1e6) for i, d in enumerate(days)],
                "DOWN": [DailyBar(d, 100 - i, 101 - i, 99 - i, 100 - i, 1e6) for i, d in enumerate(days)]}

    monkeypatch.setattr(trade_grades, "_bars", bars)
    await add("WIN", pnl="70", stopLoss=92)
    await add("DOWN", pnl="70", side="SELL", stopLoss=108)
    await add("XLF", qty=5, price="1.25", pnl="-625", reason="option_expired", isOption=True, multiplier=100)
    await add("OPEN", pnl=None)
    async with api_client() as api:
        report = (await api.get("/api/v1/review/report")).json()
    assert {t["symbol"]: t["grade"] for t in report["trades"]} == {"WIN": "A", "DOWN": "A", "XLF": "F"}
    assert [(g["name"], g["trades"], g["wins"], g["pnl"]) for g in report["groups"]] == [
        ("Shares bought", 1, 1, 70.0), ("Shares sold short", 1, 1, 70.0), ("Options", 1, 0, -625.0)]
    assert report["pnl"] == -485.0


async def test_missing_prices_still_give_a_grade(monkeypatch) -> None:
    await seed_account()

    async def down(*_a: Any) -> dict:
        raise RuntimeError("no data")

    trade_grades._cache.clear()
    monkeypatch.setattr(trade_grades.data, "daily_bars", down)
    await add("WIN", pnl="70")
    async with api_client() as api:
        [trade] = (await api.get("/api/v1/review/report")).json()["trades"]
    assert trade["spyPct"] is None and trade["grade"] in "ABC"
