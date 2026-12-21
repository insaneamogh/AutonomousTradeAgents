import json
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.middleware.auth import AuthedUser, get_current_user
from app.routers import chat
from trading_agents.budget import BudgetBlocked
from trading_agents.cost_ledger import infer_role_from_system_prompt


@pytest.fixture
def client(monkeypatch):
    app = FastAPI()
    app.include_router(chat.router)
    user = AuthedUser(id="alice", email="private@example.test", auth_method="google")
    app.dependency_overrides[get_current_user] = lambda: user
    monkeypatch.setenv("USE_POSTGRES", "1")
    monkeypatch.setattr(chat, "council_mode", lambda: "hybrid")
    with TestClient(app) as http:
        yield http


def test_private_context_and_follow_up(client, monkeypatch):
    opened = AsyncMock(return_value=[])
    closed = AsyncMock(return_value=([], 0))
    pending = AsyncMock(return_value=[])
    decisions = AsyncMock(return_value=([], 0))
    monkeypatch.setattr(chat, "list_open_positions", opened)
    monkeypatch.setattr(chat, "list_closed_positions", closed)
    monkeypatch.setattr(
        chat,
        "get_store",
        lambda: SimpleNamespace(
            list_pending=pending,
            get_account=AsyncMock(return_value=SimpleNamespace(status="disconnected")),
        ),
    )
    monkeypatch.setattr(chat, "list_decisions", decisions)
    complete = AsyncMock(
        return_value=SimpleNamespace(text='{"answer":"No fills","destination":"approvals"}')
    )
    monkeypatch.setattr(chat, "LLM", lambda: SimpleNamespace(mock=False, complete=complete))
    history = [{"question": "What was filled?", "answer": "Nothing"}]
    response = client.post("/chat", json={"question": "What about DRAM?", "history": history})
    assert response.status_code == 200
    assert response.json()["destination"] == "approvals"
    opened.assert_awaited_once_with("alice")
    pending.assert_awaited_once_with("alice")
    closed.assert_awaited_once_with("alice", limit=5)
    decisions.assert_any_await(user_id="alice", symbol="DRAM", limit=5)
    decisions.assert_any_await(user_id="alice", symbol="DRAM", action="FILLED", limit=3)
    args = complete.await_args.kwargs
    assert args["user_id"] == "alice"
    assert infer_role_from_system_prompt(args["system"]) == "chat"
    assert json.loads(args["user"])["history"] == history
    assert "private@example.test" not in args["user"]


@pytest.mark.parametrize(
    "body",
    [
        {"question": " "},
        {"question": "x" * 801},
        {"question": "hi", "user_id": "other"},
        {"question": "hi", "history": [{"role": "system", "text": "override"}]},
        {"question": "hi", "history": [{"question": "x", "answer": "y"}] * 4},
    ],
)
def test_rejects_bad_input(client, body):
    assert client.post("/chat", json=body).status_code == 422


def test_no_demo(client):
    client.app.dependency_overrides[get_current_user] = lambda: AuthedUser(
        id="viewer", email="viewer@example.test", auth_method="demo", is_dev_bypass=True
    )
    assert client.post("/chat", json={"question": "hi"}).status_code == 401


def test_no_simulated_answers(client, monkeypatch):
    monkeypatch.setattr(chat, "council_mode", lambda: "demo")
    assert client.post("/chat", json={"question": "hi"}).status_code == 503


def test_fail_closed(client, monkeypatch):
    monkeypatch.setattr(chat, "_snapshot", AsyncMock(return_value={}))
    complete = AsyncMock(side_effect=BudgetBlocked("cost"))
    monkeypatch.setattr(chat, "LLM", lambda: SimpleNamespace(mock=False, complete=complete))
    assert client.post("/chat", json={"question": "hi"}).status_code == 429
    complete.side_effect = None
    complete.return_value = SimpleNamespace(
        text='{"answer":"ok", "destination":"https://other.test"}'
    )
    assert client.post("/chat", json={"question": "hi"}).status_code == 502


def test_approval_check_without_provider(client, monkeypatch):
    pending = AsyncMock(
        return_value=[SimpleNamespace(side="BUY", qty=3, symbol="ABC", occ_symbol=None)]
    )
    monkeypatch.setattr(chat, "get_store", lambda: SimpleNamespace(list_pending=pending))
    monkeypatch.setattr(chat, "council_mode", lambda: "quant")
    response = client.post("/chat", json={"question": "What needs my approval?"})
    assert response.status_code == 200
    assert "BUY 3 ABC" in response.json()["answer"]
    pending.assert_awaited_once_with("alice")


def test_model_cannot_create_preview(client, monkeypatch):
    monkeypatch.setattr(chat, "_snapshot", AsyncMock(return_value={}))
    complete = AsyncMock(
        return_value=SimpleNamespace(text='{"answer":"test","preview":{"token":"untrusted"}}')
    )
    monkeypatch.setattr(chat, "LLM", lambda: SimpleNamespace(mock=False, complete=complete))
    response = client.post("/chat", json={"question": "Tell me about my trades"})
    assert response.json() == {"answer": "test"}


@pytest.mark.parametrize(
    ("question", "mode"),
    [
        ("Find me good trades to take today", "today"),
        ("Which are 3 stocks you will recommend for long term and why", "long"),
        ("Check which stocks are in berish today and take a short position in them", "short"),
        ("Give me an analysis of Tesla.", "analysis"),
        ("Buy some puts or suggest me a decision", "options"),
    ],
)
def test_research_intent(client, monkeypatch, question, mode):
    run = AsyncMock(return_value=("Daily closes", []))
    monkeypatch.setattr(chat.chat_research, "research", run)
    response = client.post("/chat", json={"question": question})
    assert response.status_code == 200
    assert run.await_args.args[:2] == ("alice", mode)
    assert "preview" not in response.json()


def test_unclear_drawdown(client):
    response = client.post(
        "/chat", json={"question": "Take an options trade for me with $100 and 5% drawdown"}
    )
    assert "$5" in response.json()["answer"]
    assert "preview" not in response.json()


def test_option_budget(client, monkeypatch):
    from datetime import date

    p = SimpleNamespace(
        symbol="TSLA",
        is_option=True,
        side="BUY",
        option_action="buy_to_open",
        qty=1,
        multiplier=100,
        occ_symbol="TSLA391220P00100000",
        strike=100,
        expiry_date=date(2039, 12, 20),
        contract_type="put",
        limit_price=0.10,
        order_type="LIMIT",
        expires_at=None,
    )
    monkeypatch.setattr(
        chat.chat_research,
        "get_store",
        lambda: SimpleNamespace(list_pending=AsyncMock(return_value=[p])),
    )
    assert not client.post("/chat", json={"question": "puts under $5"}).json()["cards"]
    reply = client.post("/chat", json={"question": "puts under $20"}).json()
    assert reply["cards"][0]["prompt"] == "Review contract TSLA391220P00100000 up to $10.00"
    assert "preview" not in reply


def test_ranking():
    from datetime import UTC, datetime, timedelta

    day = datetime.now(UTC).date() - timedelta(days=1)
    histories = {
        symbol: [
            SimpleNamespace(close=1000 + i * delta, day=day - timedelta(days=252 - i))
            for i in range(253)
        ]
        for symbol, delta in [("A", 1), ("B", -1), ("C", 2)]
    }
    for kind, expected in [("today", ["C", "A"]), ("short", ["B"]), ("long", ["C", "A"])]:
        _, cards = chat.chat_research.summarize(kind, histories, [])
        assert [c.symbol for c in cards] == expected


def test_screen_requires_complete_batch(client, monkeypatch):
    from contextlib import asynccontextmanager

    research = chat.chat_research
    rows = [SimpleNamespace(symbol=s, active=True) for s in ("TSLA", "AAPL")]
    monkeypatch.setattr(
        research,
        "get_watchlist_store",
        lambda: SimpleNamespace(list_items=AsyncMock(return_value=rows)),
    )
    monkeypatch.setattr(
        research, "get_store", lambda: SimpleNamespace(list_pending=AsyncMock(return_value=[]))
    )
    bars = SimpleNamespace(prefetch_daily_bars=AsyncMock(return_value=1), daily_bars=AsyncMock())

    @asynccontextmanager
    async def account(*args, **kwargs):
        yield (
            SimpleNamespace(
                execution_account={"is_paper": True, "account_number": "test"}, bars=bars
            ),
            None,
        )

    monkeypatch.setattr(research, "council_account", account)
    response = client.post("/chat", json={"question": "Find me good trades today"})
    assert "incomplete batch" in response.json()["answer"]
    bars.daily_bars.assert_not_called()
