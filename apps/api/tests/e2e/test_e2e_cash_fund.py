"""Scenarios: idle cash in SPY, a tenth of the account always in cash."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any

import pytest
from e2e_harness import FIXTURE_USER, SimBroker, _Held, fleet_tick, patch_broker, seed_account
from sqlalchemy import select

from app.services.orders import cash_fund, executor
from engine.db.models import Order
from engine.db.session import async_session_factory

pytestmark = [pytest.mark.e2e, pytest.mark.usefixtures("e2e_db")]
PRICE = 500.0


@pytest.fixture
async def fund(monkeypatch: pytest.MonkeyPatch) -> SimpleNamespace:
    monkeypatch.setenv("DESK_CASH_FUND", "SPY")
    for name in ("LIVE_TRADING_ENABLED", "TRADING_MODE", "RISK_PROFILE"):
        monkeypatch.delenv(name, raising=False)
    sim = SimBroker()
    connection = await seed_account(auto_approve=True)
    patch_broker(monkeypatch, sim, connection)
    sim.set_price("SPY", PRICE)
    conn = SimpleNamespace(user_id=FIXTURE_USER, id=connection.id, is_paper=True, auto_approve_consent=True)

    async def run(**kw: Any) -> Any:
        made = await cash_fund.rebalance(conn, PRICE, session_factory=async_session_factory(), **kw)
        await fleet_tick(monkeypatch)
        return made

    return SimpleNamespace(sim=sim, conn=conn, run=run, monkeypatch=monkeypatch)


def held(sim: SimBroker) -> int:
    return sim.held["SPY"].qty if "SPY" in sim.held else 0


async def test_cash_goes_in_until_a_tenth_is_left_then_stays_put(fund, outbox) -> None:
    assert (await fund.run())["side"] == "BUY"
    assert held(fund.sim) == 180 and fund.sim.cash == pytest.approx(10_000)
    assert await fund.run() is None
    async with async_session_factory()() as s:
        [order] = (await s.execute(select(Order))).scalars()
    assert (order.symbol, order.status, order.agent_decision_id, order.is_paper) == ("SPY", "filled", None, True)


async def test_spy_is_sold_to_make_room_for_a_trade(fund, outbox) -> None:
    await fund.run()
    fund.sim.set_price("AAPL", 100.0)
    fund.sim.held["AAPL"] = _Held(qty=50, avg=100.0)
    fund.sim.cash -= 5_000
    made = await fund.run()
    assert made["side"] == "SELL" and held(fund.sim) in (169, 170)
    assert fund.sim.cash >= 10_000


async def test_a_full_book_leaves_no_spy_and_never_goes_short(fund, outbox) -> None:
    fund.sim.held["SPY"] = _Held(qty=10, avg=PRICE)
    fund.sim.set_price("GILD", 100.0)
    fund.sim.held["GILD"] = _Held(qty=950, avg=100.0)
    fund.sim.cash = 0.0
    assert (await fund.run())["qty"] == 10
    assert held(fund.sim) == 0 and await fund.run() is None


async def test_a_falling_market_turns_spy_into_cash_and_a_better_one_brings_it_back(fund, outbox) -> None:
    await fund.run()
    fund.sim.set_price("GLD", 100.0)
    fund.sim.held["GLD"] = _Held(qty=50, avg=100.0)
    fund.sim.cash -= 5_000
    made = await fund.run(falling=True)
    assert (made["side"], made["qty"], held(fund.sim)) == ("SELL", 180, 0)
    assert fund.sim.held["GLD"].qty == 50  # Trades are left alone.
    assert await fund.run(falling=True) is None
    assert (await fund.run())["side"] == "BUY" and held(fund.sim) == 170


async def test_a_halt_does_not_stop_the_move_to_cash(fund, outbox, monkeypatch) -> None:
    from dataclasses import replace

    await fund.run()
    real = executor._build_risk_context

    async def halted(*a: Any, **k: Any) -> Any:
        return replace(await real(*a, **k), drawdown_halted=True, drawdown_halt_reason="test")

    monkeypatch.setattr(executor, "_build_risk_context", halted)
    assert (await fund.run(falling=True))["side"] == "SELL" and held(fund.sim) == 0


async def test_a_halt_stops_buying(fund, outbox, monkeypatch) -> None:
    from dataclasses import replace

    real = executor._build_risk_context

    async def halted(*a: Any, **k: Any) -> Any:
        return replace(await real(*a, **k), drawdown_halted=True, drawdown_halt_reason="test")

    monkeypatch.setattr(executor, "_build_risk_context", halted)
    assert await fund.run() is None and held(fund.sim) == 0


@pytest.mark.parametrize("change", [
    {"DESK_CASH_FUND": ""}, {"TRADING_MODE": "live"}, {"LIVE_TRADING_ENABLED": "1"}, "no consent", "real money",
])
async def test_it_only_runs_where_it_was_allowed(fund, outbox, change) -> None:
    if change == "no consent":
        fund.conn.auto_approve_consent = False
    elif change == "real money":
        fund.conn.is_paper = False
    else:
        for name, value in change.items():
            fund.monkeypatch.setenv(name, value)
    assert await fund.run() is None and held(fund.sim) == 0


@pytest.mark.parametrize(("shares", "trades", "expected"), [
    (0, 0, 180), (180, 0, 0), (178, 0, 0), (170, 0, 10), (180, 400, 0), (180, 20_000, -41), (10, 95_000, -10), (0, 95_000, 0),
])
def test_the_order_is_the_gap_and_small_gaps_wait(shares: int, trades: float, expected: int) -> None:
    assert cash_fund.order_for(100_000, shares, PRICE, trades) == expected


def test_spy_does_not_use_up_a_trades_place_and_other_limits_stay() -> None:
    import os

    from engine.risk import PortfolioPosition, RiskCaps, RiskContext, RiskProposal, Side, evaluate

    def context(*positions: PortfolioPosition) -> RiskContext:
        return RiskContext(account_equity=100_000, cash=10_000, buying_power=100_000, open_positions=positions)

    def position(symbol: str, value: float) -> PortfolioPosition:
        return PortfolioPosition(symbol=symbol, qty=10, avg_entry_price=value / 10, market_value=value, sector="etf_broad")

    buy = RiskProposal(symbol="QQQ", side=Side.BUY, qty=8, estimated_notional=4_000, last_price=500, confidence=1.0)
    book = context(position("SPY", 80_000))
    os.environ["DESK_CASH_FUND"] = "SPY"
    try:
        assert evaluate(buy, cash_fund.without_cash_fund(book), RiskCaps()).approved
        full = context(position("SPY", 80_000), position("IWM", 24_000))
        assert not evaluate(buy, cash_fund.without_cash_fund(full), RiskCaps()).approved
    finally:
        del os.environ["DESK_CASH_FUND"]
    assert not evaluate(buy, cash_fund.without_cash_fund(book), RiskCaps()).approved
