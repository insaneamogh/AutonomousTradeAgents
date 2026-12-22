"""Only final, broker-priced ghosts can measure veto outcomes."""

import uuid

import pytest
from e2e_harness import (
    api_client,
    decision_row,
    equity_proposal,
    seed_account,
    seed_pending_proposal,
)

from app.services.council.accountability import accountability
from engine.db.models import AgentDecision, GhostOutcome
from engine.db.session import async_session_factory

pytestmark = [pytest.mark.e2e, pytest.mark.usefixtures("e2e_db")]


async def test_veto_attribution_and_partial_reviews():
    await seed_account()
    for pnl, status, source, complete in [
        (-25, "final", "alpaca", True),
        (10, "final", "alpaca", True),
        (-999, "partial", "alpaca", True),
        (-999, "final", "synthetic", True),
        (-999, "final", "alpaca", False),
    ]:
        proposal = equity_proposal(symbol="AAPL", qty=10, last=100, stop=95, target=110)
        await seed_pending_proposal(proposal)
        row = await decision_row(proposal.id)
        async with async_session_factory()() as db:
            d = await db.get(AgentDecision, row.id)
            d.reasoning = dict(row.reasoning, council_mode="hybrid",
                               shadow_rank={"rank": 1 if complete else 2},
                               entry_review={"status": "rejected" if complete else "unavailable"})
            d.risk_approved = False
            d.risk_veto_rule = "entry_review_veto" if complete else "entry_review_unavailable"
            d.technical = {"decision": "VETO"}
            d.macro = {"decision": "VETO"}
            d.fundamental = {"decision": "APPROVE"} if complete else None
            db.add(GhostOutcome(decision_id=row.id, side="BUY", reason="vetoed", qty=10,
                                entry_price=100, entry_source="proposal_limit",
                                ghost_pnl=pnl, status=status, price_source=source))
            await db.commit()

    async with api_client() as api:
        result = await api.get("/api/v1/agent/accountability")
    assert result.status_code == 200, result.text
    data = result.json()
    assert data["incomplete"] == 1
    assert data["strategies"] == []
    assert len(data["rankings"]) == 1
    assert data["rankings"][0]["symbol"] == "AAPL"
    assert data["rankings"][0]["rank"] == 2
    assert data["rankings"][0]["at"]
    assert len(data["analysts"]) == 3
    for analyst in data["analysts"]:
        if analyst["analyst"] == "fundamental":
            assert analyst["matured"] == analyst["pending"] == 0
        else:
            assert analyst["matured"] == analyst["pending"] == 2
            assert analyst["avoided"] == 25 and analyst["missed"] == 10
            assert analyst["net"] == 15
    async with async_session_factory()() as db:
        other = await accountability(db, str(uuid.uuid4()))
        assert not other["incomplete"] and not other["rankings"]
        assert all(not r["matured"] and not r["pending"] for r in other["analysts"])
