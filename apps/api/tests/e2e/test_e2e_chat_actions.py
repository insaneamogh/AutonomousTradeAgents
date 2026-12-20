"""Paper chat through the API, real persistence and execution stack, simulated broker."""

import asyncio
from uuid import uuid4

import pytest
from e2e_harness import (
    SimBroker,
    api_client,
    decision_row,
    equity_proposal,
    fleet_tick,
    patch_broker,
    seed_account,
    seed_pending_proposal,
)
from fastapi import HTTPException
from sqlalchemy import text

from app.services.orders.chat_actions import _consume
from engine.db import async_session_factory

pytestmark = [pytest.mark.e2e, pytest.mark.usefixtures("e2e_db")]


@pytest.fixture
async def paper(monkeypatch):
    monkeypatch.setenv("LIVE_TRADING_ENABLED", "0")
    monkeypatch.setenv("TRADING_MODE", "paper")
    monkeypatch.setenv("MORROW_MODE", "quant")
    sim = SimBroker()
    sim.set_price("AAPL", 200)
    patch_broker(monkeypatch, sim, await seed_account())
    proposal = equity_proposal(symbol="AAPL", qty=10, last=200.0, stop=190.0, target=220.0)
    await seed_pending_proposal(proposal)
    return sim, proposal.id


async def preview(api, command):
    r = await api.post("/api/v1/chat", json={"question": command})
    assert r.status_code == 200, r.text
    assert "preview" in r.json(), r.text
    return r.json()["preview"]["token"]


async def decide(api, token, confirm=True):
    return await api.post("/api/v1/chat/confirm", json={"token": token, "confirm": confirm})


async def test_confirm_once_then_close(monkeypatch, paper, outbox):
    sim, pid = paper
    async with api_client() as api:
        token = await preview(api, "Approve AAPL")
        assert not sim.held
        with pytest.raises(HTTPException) as denied:
            await _consume(str(uuid4()), token)
        assert denied.value.status_code == 409
        a, b = await asyncio.gather(decide(api, token), decide(api, token))
        assert sorted([a.status_code, b.status_code]) == [200, 409], (a.text, b.text)
        await fleet_tick(monkeypatch)
        assert (await decision_row(pid)).fill_qty == 10
        token = await preview(api, "Close my AAPL position")
        assert "AAPL" in sim.held
        close = await decide(api, token)
        assert close.status_code == 200, close.text
        await fleet_tick(monkeypatch)
        assert "AAPL" not in sim.held
        assert (await decision_row(pid)).closed_at is not None


async def test_cancel_decline_and_expire(paper, outbox):
    sim, pid = paper
    async with api_client() as api:
        old = await preview(api, "Buy 10 AAPL")
        current = await preview(api, "Approve AAPL")
        assert (await decide(api, old)).status_code == 409
        assert (await decide(api, current, False)).status_code == 200
        assert (await decide(api, current)).status_code == 409
        expired = await preview(api, "Approve AAPL")
        async with async_session_factory()() as session, session.begin():
            await session.execute(
                text("UPDATE chat_action_previews SET expires_at=now()-interval '1 second'")
            )
        assert (await decide(api, expired)).status_code == 409
        token = await preview(api, "Decline AAPL")
        assert (await decide(api, token)).status_code == 200
        assert (await decision_row(pid)).user_response == "declined"
        assert not sim.held


async def test_side_size_or_mode_change_blocks(paper, monkeypatch, outbox):
    sim, pid = paper
    async with api_client() as api:
        for cmd in ("Buy 99 AAPL", "Sell AAPL", "Close all", "Approve TSLA"):
            response = await api.post("/api/v1/chat", json={"question": cmd})
            assert response.status_code == 200 and "preview" not in response.json(), response.text
        token = await preview(api, "Approve AAPL")
        monkeypatch.setenv("LIVE_TRADING_ENABLED", "1")
        assert (await decide(api, token)).status_code == 409
        assert not sim.held
        assert (await decision_row(pid)).user_response is None
