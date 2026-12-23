"""Scenarios: what ends a drawdown halt, and that the breaker is armed again after one."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from e2e_harness import FIXTURE_USER, SimBroker, api_client, fleet_tick, patch_broker, seed_account
from sqlalchemy.dialects.postgresql import insert

from engine.db.models import CircuitBreakerState
from engine.db.session import async_session_factory
from engine.reconciler import next_session_open, start_session

pytestmark = [pytest.mark.e2e, pytest.mark.usefixtures("e2e_db")]
UID = uuid.UUID(FIXTURE_USER)
MONDAY = datetime(2026, 12, 21, 18, 0, tzinfo=UTC)
TUESDAY_OPEN = datetime(2026, 12, 22, 14, 30, tzinfo=UTC)


async def put(status: str, at: datetime) -> None:
    values: dict[str, Any] = {"status": status, "halted_at": at, "halt_reason": "Down 3.2%.",
                              "acknowledged_at": at if status == "manual_override" else None}
    async with async_session_factory()() as s:
        await s.execute(insert(CircuitBreakerState).values(user_id=UID, **values)
                        .on_conflict_do_update(index_elements=["user_id"], set_=values))
        await s.commit()


async def state() -> str | None:
    async with async_session_factory()() as s:
        row = await s.get(CircuitBreakerState, UID)
        return row.status if row else None


async def begin(now: datetime, *, restart: bool) -> str | None:
    async with async_session_factory()() as s:
        return await start_session(s, user_id=UID, now=now, restart_halts=restart)


@pytest.fixture
async def paper(monkeypatch: pytest.MonkeyPatch, outbox) -> Any:
    """`paper(consent)` connects an account and returns its simulated broker."""
    monkeypatch.setenv("MORROW_DESK", "agent")
    monkeypatch.setenv("MORROW_MODE", "quant")
    for name in ("LIVE_TRADING_ENABLED", "TRADING_MODE"):
        monkeypatch.delenv(name, raising=False)

    async def connect(consent: bool) -> SimBroker:
        sim = SimBroker()
        patch_broker(monkeypatch, sim, await seed_account(auto_approve=consent))
        await fleet_tick(monkeypatch)
        return sim

    return connect


@pytest.mark.parametrize(("halted_at", "opens"), [
    (MONDAY, TUESDAY_OPEN),
    (datetime(2026, 12, 22, 2, 0, tzinfo=UTC), TUESDAY_OPEN),  # Monday evening in New York
    (datetime(2026, 12, 22, 12, 0, tzinfo=UTC), datetime(2026, 12, 23, 14, 30, tzinfo=UTC)),  # before Tuesday's open
    (datetime(2026, 12, 24, 16, 0, tzinfo=UTC), datetime(2026, 12, 28, 14, 30, tzinfo=UTC)),  # Christmas, weekend
])
def test_a_halt_covers_the_rest_of_its_own_day(halted_at, opens) -> None:
    assert next_session_open(halted_at) == opens


async def test_a_halt_ends_at_the_next_open_and_not_before(paper) -> None:
    await paper(True)
    await put("halted", MONDAY)
    assert await begin(TUESDAY_OPEN - timedelta(minutes=1), restart=True) is None
    assert await state() == "halted"
    assert await begin(TUESDAY_OPEN, restart=False) is None, "only accounts that restart by themselves"
    assert await state() == "halted"
    assert await begin(TUESDAY_OPEN, restart=True) == "halted"
    assert await state() == "normal"


async def test_an_acknowledged_halt_arms_the_breaker_again_for_everyone(paper) -> None:
    """It used to stay off for good: found on the owner's account on 2026-12-23."""
    await paper(False)
    await put("manual_override", MONDAY)
    assert await begin(MONDAY + timedelta(hours=1), restart=False) is None
    assert await begin(TUESDAY_OPEN, restart=False) == "manual_override"
    assert await state() == "normal"


@pytest.mark.parametrize(("consent", "desk", "live", "after"), [
    (True, "agent", None, "normal"),
    (False, "agent", None, "halted"),
    (True, "", None, "halted"),
    (True, "agent", "1", "halted"),
])
async def test_only_the_autonomous_paper_desk_restarts_by_itself(
        paper, monkeypatch, outbox, consent, desk, live, after) -> None:
    await paper(consent)
    monkeypatch.setenv("MORROW_DESK", desk)
    if live:
        monkeypatch.setenv("LIVE_TRADING_ENABLED", live)
    await put("halted", datetime.now(UTC) - timedelta(days=9))
    async with api_client() as api:
        shown = (await api.get("/api/v1/circuit-breaker")).json()
    assert shown["halted"] and bool(shown["resumesAt"]) == (after == "normal")
    await fleet_tick(monkeypatch)
    assert await state() == after


async def test_a_new_loss_halts_a_restarted_account_again(paper, monkeypatch) -> None:
    sim = await paper(True)
    await put("halted", datetime.now(UTC) - timedelta(days=9))
    sim.cash = 96_000.0
    await fleet_tick(monkeypatch)
    assert await state() == "halted", "a day that is already down 4% stays halted"
    await fleet_tick(monkeypatch)
    assert await state() == "halted", "and is not restarted within the same day"
    async with api_client() as api:
        shown = (await api.get("/api/v1/circuit-breaker")).json()
    assert shown["observedDrawdownPct"] == pytest.approx(-4.0, abs=0.01)
