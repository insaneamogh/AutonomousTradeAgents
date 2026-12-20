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
