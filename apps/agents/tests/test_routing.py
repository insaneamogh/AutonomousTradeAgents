from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from trading_agents import budget, chat_transport, routing
from trading_agents.llm import LLM, active_provider
from trading_agents.mode import council_mode


@pytest.fixture(autouse=True)
def isolated(monkeypatch):
    monkeypatch.setattr(routing, "_health", {})
    monkeypatch.setenv("LLM_PROVIDER", "auto")
    monkeypatch.setenv("LLM_FALLBACK_ENABLED", "1")
    for provider in routing.MODELS:
        monkeypatch.setenv(provider.upper() + "_API_KEY", "fake-" + provider)


@pytest.mark.asyncio
async def test_cross_provider_fallback_and_recovery(monkeypatch, caplog):
    reject = AsyncMock()
    monkeypatch.setattr(budget, "rejected", reject)
    monkeypatch.setattr(LLM, "_get_client", lambda self: object())
    primary = AsyncMock(side_effect=chat_transport.ChatFailure("anthropic", 401, "fake-secret"))
    monkeypatch.setattr(budget, "send", primary)
    reply = SimpleNamespace(content=[SimpleNamespace(type="text", text="ok")])
    send = AsyncMock(
        side_effect=[
            chat_transport.ChatFailure("gemini", 429, "busy", retry_after=200),
            reply,
            reply,
        ]
    )
    monkeypatch.setattr(chat_transport, "send_chat", send)
    llm = LLM()
    for _ in range(2):
        result = await llm.complete(system="technical", user="sample")
        assert result.provider == "openai" and result.model == "gpt-4.1-mini"
        assert result.text == "ok" and result.fallback
    assert primary.await_count == 1
    assert reject.await_count == 2
    assert [call.args[:2] for call in send.await_args_list] == [
        ("gemini", "fake-gemini"),
        ("openai", "fake-openai"),
        ("openai", "fake-openai"),
    ]
    rows = routing.diagnostics()
    assert [r["status"] for r in rows] == ["auth_failed", "rate_limited", "healthy"]
    assert rows[-1]["preferred"]
    assert "fake-" not in str(rows) + caplog.text
    monkeypatch.setenv("ANTHROPIC_API_KEY", "rotated")
    assert active_provider() == "anthropic"


def test_disabled_or_missing_providers(monkeypatch):
    monkeypatch.setenv("ENV", "production")
    monkeypatch.setenv("LLM_PROVIDER", "gemini")
    monkeypatch.setenv("GEMINI_API_KEY", "placeholder")
    assert active_provider() == "anthropic"
    monkeypatch.setenv("LLM_FALLBACK_ENABLED", "0")
    assert council_mode() == "quant"
    monkeypatch.setenv("LLM_FALLBACK_ENABLED", "1")
    for p in routing.candidates():
        routing.failure(p, "fake-" + p, 403)
    assert council_mode() == "quant"
    monkeypatch.setenv("OPENAI_API_KEY", "changed")
    assert council_mode() == "hybrid" and active_provider() == "openai"


@pytest.mark.asyncio
async def test_fail_closed_on_budget_or_invalid_request(monkeypatch):
    monkeypatch.setenv("LLM_PROVIDER", "gemini")
    send = AsyncMock(side_effect=chat_transport.ChatFailure("gemini", 400, "bad"))
    monkeypatch.setattr(chat_transport, "send_chat", send)
    with pytest.raises(RuntimeError, match="rejected request"):
        await LLM().complete(system="technical", user="sample")
    monkeypatch.setattr(budget, "reserve", AsyncMock(side_effect=budget.BudgetBlocked()))
    with pytest.raises(budget.BudgetBlocked):
        await LLM().complete(system="technical", user="sample")
    assert send.await_count == 1
    assert len(routing.candidates()) == 3


def test_retry_after(monkeypatch):
    now = routing.time.monotonic()
    routing.failure("anthropic", "fake-anthropic", 429, 300)
    monkeypatch.setattr(routing, "time", SimpleNamespace(monotonic=lambda: now + 200))
    assert active_provider() == "gemini"
    monkeypatch.setattr(routing, "time", SimpleNamespace(monotonic=lambda: now + 301))
    assert active_provider() == "anthropic"


@pytest.mark.asyncio
async def test_task_routing_respects_key_health_and_explicit_provider(monkeypatch):
    assert routing.for_task("event_veto")[0] == "gemini"
    assert routing.for_task("unlisted")[0] == "anthropic"
    reply = SimpleNamespace(content=[SimpleNamespace(type="text", text="ok")])
    transport = AsyncMock(return_value=reply)
    monkeypatch.setattr(chat_transport, "send_chat", transport)
    response = await LLM().complete(system="test", user="test", task="macro")
    assert response.provider == "openai"
    assert transport.await_count == 1
    routing.failure("openai", "fake-openai", 401)
    assert "openai" not in routing.for_task("fundamental")
    monkeypatch.setenv("LLM_PROVIDER", "gemini")
    monkeypatch.setenv("LLM_FALLBACK_ENABLED", "0")
    assert routing.for_task("fundamental") == ["gemini"]


def test_only_configured_fallback(monkeypatch):
    monkeypatch.setenv("LLM_PROVIDER", "anthropic")
    monkeypatch.setenv("MORROW_FALLBACK_PROVIDER", "gemini")
    assert routing.for_task("event_veto") == ["anthropic", "gemini"]
    routing.failure("anthropic", "fake-anthropic", 429)
    assert routing.candidates() == ["gemini"]
    routing.failure("gemini", "fake-gemini", 401)
    assert routing.candidates() == []
