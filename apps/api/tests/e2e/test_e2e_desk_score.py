"""Scenarios: the scorecard fills itself in while the desk works."""

from __future__ import annotations

from datetime import timedelta
from typing import Any

import pytest
from e2e_harness import FIXTURE_USER, api_client
from sqlalchemy import select, update
from test_e2e_desk import (  # noqa: F401
    DOWN,
    UP,
    Quote,
    decisions,
    desk,
    history,
    new_high,
    nothing,
    take,
    world,
)

from app.services.council import desk_score
from engine.db.models import DeskSetup
from engine.db.session import async_session_factory

pytestmark = [pytest.mark.e2e, pytest.mark.usefixtures("e2e_db")]


async def rows() -> dict[str, DeskSetup]:
    async with async_session_factory()() as s:
        return {r.symbol: r for r in (await s.execute(select(DeskSetup))).scalars()}


async def score() -> Any:
    async with api_client() as api:
        return (await api.get("/api/v1/agent/desk")).json()["score"]


def flat(price: float) -> Quote:
    return Quote(price, price, price, price, 1e6)


@pytest.fixture
async def two(world):  # noqa: F811
    """AAPL and MSFT both show a new high; SPY trades at 200."""
    world.bars = {"SPY": history(UP), "AAPL": new_high(), "MSFT": new_high()}
    world.price = world.bars["AAPL"][-1].close
    for s in ("AAPL", "MSFT"):
        world.sim.set_price(s, world.price)
    world.quotes = {"SPY": flat(200.0), "AAPL": flat(world.price), "MSFT": flat(world.price * 1.01)}
    return world


async def test_what_was_taken_and_refused_is_remembered_with_its_price(two, outbox) -> None:
    result, _ = await two.run(take("shares"))
    [taken] = [p["symbol"] for p in result["picks"]]
    kept = await rows()
    assert {s: r.picked for s, r in kept.items()} == {s: s == taken for s in ("AAPL", "MSFT")}
    assert kept["MSFT"].price == pytest.approx(two.price * 1.01) and kept["AAPL"].spy_price == 200.0
    assert kept["AAPL"].ref_close == two.bars["AAPL"][-1].close and kept["AAPL"].ref_day == two.bars["AAPL"][-1].day


async def test_taking_it_later_the_same_day_makes_it_a_pick_at_the_later_price(two, outbox) -> None:
    await two.run(nothing)
    assert not any(r.picked for r in (await rows()).values())
    two.quotes["AAPL"] = two.quotes["MSFT"] = flat(two.price * 1.02)
    # Only a new setup makes the desk ask again while nothing is open.
    two.bars["NVDA"] = new_high()
    two.sim.set_price("NVDA", two.price)
    two.quotes["NVDA"] = flat(two.price)
    await two.run(lambda f: {**nothing(f), "picks": [
        {"id": "high_year:AAPL", "form": "shares", "hold": "3d", "conviction": 5, "reason": "Now."}]})
    kept = await rows()
    assert kept["AAPL"].picked and kept["AAPL"].price == pytest.approx(two.price * 1.02)
    assert not kept["MSFT"].picked and kept["MSFT"].price == pytest.approx(two.price * 1.01)


async def test_an_answer_that_failed_is_not_counted_as_a_refusal(two, outbox) -> None:
    await two.run(lambda _f: "not json")
    assert await rows() == {}


async def test_the_app_gets_the_score_with_real_money_beside_it(two, outbox, monkeypatch) -> None:
    result, _ = await two.run(take("shares"))
    [taken] = [p["symbol"] for p in result["picks"]]
    first = await score()
    assert first["taken"]["setups"] == 0 and first["waiting"] == 2 and first["verdict"]["state"] == "early"

    # Near the close: the stock is up 5% and SPY 2%.
    [d] = await decisions()
    two.sim.set_price(taken, two.price * 1.05)
    two.quotes = {"SPY": flat(204.0), "AAPL": flat(two.price * 1.05), "MSFT": flat(two.price * 0.99)}
    monkeypatch.setattr(desk, "minutes_left", lambda _now: 25)
    await two.run(nothing)
    after = await score()
    assert after["taken"]["setups"] == after["refused"]["setups"] == 1 and after["waiting"] == 0
    bought = two.price if taken == "AAPL" else two.price * 1.01
    assert after["taken"]["gainPct"] == pytest.approx((two.price * 1.05 / bought - 1) * 100 - 0.1, abs=0.01)
    assert after["taken"]["vsSpyPct"] == pytest.approx(after["taken"]["gainPct"] - 2.0, abs=0.01)
    paid = float(d.fill_avg_price) * d.fill_qty
    assert after["money"]["trades"] == 1
    assert after["money"]["pnl"] == pytest.approx(d.fill_qty * (two.price * 1.05 - float(d.fill_avg_price)), abs=0.02)
    assert after["money"]["spyPnl"] == pytest.approx(paid * 0.02, abs=0.02)


async def test_a_stock_that_left_the_list_is_still_followed(two, outbox, monkeypatch) -> None:
    await two.run(nothing)
    async with async_session_factory()() as s:
        await s.execute(update(DeskSetup).values(day=DeskSetup.day - timedelta(days=3), ref_day=DeskSetup.ref_day - timedelta(days=3)))
        await s.commit()
    gone, asked = two.bars.pop("MSFT"), []

    async def download(symbols: Any, _today: Any) -> dict:
        asked.append(symbols)
        return {"MSFT": gone, "SPY": history(DOWN)}

    monkeypatch.setattr(desk_score.data, "daily_bars", download)
    monkeypatch.setattr(desk, "minutes_left", lambda _now: 25)
    await two.run(nothing)
    assert asked == [["MSFT"]] and (await score())["refused"]["setups"] == 2


async def test_a_broken_scorecard_never_stops_the_desk(two, outbox, monkeypatch) -> None:
    async def broken(*_a: Any, **_k: Any) -> None:
        raise RuntimeError("no table")

    monkeypatch.setattr(desk_score, "remember", broken)
    result, _ = await two.run(take("shares"))
    assert result["picks"] and two.sim.held and await desk_score.saved(FIXTURE_USER) is None
    assert (await desk.status(FIXTURE_USER))["latest"]["picks"]


async def test_real_money_is_compared_with_spy_over_the_hours_it_was_held(two, outbox, monkeypatch) -> None:
    """IEF was sold two minutes after the open on 2026-12-23, and SPY was credited with the whole day."""
    await two.run(take("shares"))
    [d] = await decisions()
    sold = d.user_responded_at + timedelta(minutes=30)
    async with async_session_factory()() as s:
        await s.execute(update(type(d)).values(closed_at=sold, realized_pnl=-2))
        await s.commit()
    two.sim.held.clear()
    two.spy_then = lambda when: 200.0 if when < sold else 201.0
    two.quotes["SPY"] = flat(210.0)  # SPY's rise after the sale is not the trade's to match.
    monkeypatch.setattr(desk, "minutes_left", lambda _now: 25)
    await two.run(nothing)
    money = (await score())["money"]
    assert money["pnl"] == -2 and money["spyPnl"] == pytest.approx(float(d.fill_avg_price) * d.fill_qty * 0.005, abs=0.02)


async def test_the_record_can_start_on_a_chosen_day(two, outbox, monkeypatch) -> None:
    """Setups and trades from before the trial stay stored but are not scored."""
    await two.run(take("shares"))
    [d] = await decisions()
    async with async_session_factory()() as s:
        await s.execute(update(DeskSetup).where(DeskSetup.symbol == d.symbol).values(
            day=DeskSetup.day - timedelta(days=3)))
        await s.execute(update(type(d)).values(user_responded_at=d.user_responded_at - timedelta(days=3)))
        await s.commit()
    assert (await score())["since"] == desk_score.datetime.now(desk_score._NY).date().isoformat()
    today = desk_score.datetime.now(desk_score._NY).date()
    monkeypatch.setenv("DESK_RECORD_START", today.isoformat())
    await two.run(nothing)
    after = await score()
    assert after["since"] == today.isoformat() and after["money"]["trades"] == 0
    assert len(await rows()) == 2
