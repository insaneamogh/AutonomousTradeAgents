"""Read-only shadow ranking with a reconciled paper account."""

from datetime import UTC, datetime, timedelta

import pytest
from e2e_harness import (
    FIXTURE_USER,
    SimBroker,
    decision_row,
    equity_proposal,
    fleet_tick,
    patch_broker,
    seed_account,
    seed_pending_proposal,
)

from engine.db.models import AgentDecision
from engine.db.session import async_session_factory
from trading_agents.jobs.shadow_rank import shadow_ranks
from trading_agents.strategies.portfolio_rank import Candidate

pytestmark = [pytest.mark.e2e, pytest.mark.usefixtures("e2e_db")]


async def test_shadow_uses_only_closed_account_matched_equities(monkeypatch):
    patch_broker(monkeypatch, SimBroker(), await seed_account())
    await fleet_tick(monkeypatch)
    now = datetime.now(UTC)
    for age in [1, 181]:
        proposal = equity_proposal(symbol="AAPL", qty=10, last=100, stop=95, target=110)
        await seed_pending_proposal(proposal)
        row = await decision_row(proposal.id)
        account = row.reasoning["execution_account"]
        async with async_session_factory()() as db:
            d = await db.get(AgentDecision, row.id)
            d.selected_strategy = "momentum"
            d.closed_at = now - timedelta(days=age)
            d.fill_qty, d.fill_avg_price, d.realized_pnl = 10, 100, -50
            await db.commit()
    pool = [Candidate("AAA", "momentum", "long", .9, .7),
            Candidate("BBB", "momentum", "short", .9, .7)]
    ranks = await shadow_ranks(FIXTURE_USER, account, pool)
    assert ranks["AAA"]["samples"] == 1
    assert ranks["BBB"]["samples"] == 0
    assert ranks["AAA"]["rank"] == 2
    assert ranks["AAA"]["alternatives"] == ["BBB"]
    assert await shadow_ranks(FIXTURE_USER, dict(account, connection_id="other"), pool) == {}
