"""GET /api/v1/agent/autonomy — the readiness report."""

from __future__ import annotations

import os
from collections.abc import Iterator
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

os.environ.setdefault("DEV_AUTH_BYPASS", "1")

from app.main import app
from app.services.auth.auth_store import reset_auth_store_for_tests
from app.services.broker import broker_use
from app.services.council import scheduler as sch
from app.services.platform import autonomy as svc
from app.services.platform import circuit_breaker_service as cb

SECRET = "sk-super-secret-value-123"


@pytest.fixture(autouse=True)
def _env(monkeypatch: pytest.MonkeyPatch) -> None:
    for k in (
        "USE_POSTGRES", "LLM_PROVIDER", "ANTHROPIC_API_KEY", "GLM_API_KEY",
        "OPENAI_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY",
        "ZAI_API_KEY", "TYPESAFE_API_KEY", "COUNCIL_SCHEDULER_ENABLED",
        "AUTO_APPROVE_ENABLED", "LIVE_TRADING_ENABLED", "MORROW_MODE",
    ):
        monkeypatch.delenv(k, raising=False)
    reset_auth_store_for_tests()


@pytest.fixture
def client() -> Iterator[TestClient]:
    with TestClient(app) as c:
        yield c


def _checks(body: dict) -> dict[str, dict]:
    return {c["id"]: c for c in body["checks"]}


def _healthy(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("MORROW_MODE", "hybrid")
    monkeypatch.setenv("LLM_PROVIDER", "glm")
    monkeypatch.setenv("GLM_API_KEY", SECRET)
    monkeypatch.setenv("COUNCIL_SCHEDULER_ENABLED", "1")
    monkeypatch.setattr(
        sch, "get_council_scheduler", lambda: SimpleNamespace(last_run_at=None)
    )
    monkeypatch.setattr(svc, "_market_open", lambda now: True)

    async def _conn(user_id, **kw):
        return SimpleNamespace(broker="alpaca", access_token_expires_at=None, encrypted_access_token="",
                               status="active", auto_approve_consent=False)

    monkeypatch.setattr(broker_use, "get_active_broker_connection", _conn)


def test_quant_without_llm_key_is_ready(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    _healthy(monkeypatch)
    monkeypatch.setenv("MORROW_MODE", "quant")
    monkeypatch.delenv("LLM_PROVIDER")
    monkeypatch.delenv("GLM_API_KEY")
    response = client.get("/api/v1/agent/autonomy")
    assert response.status_code == 200
    body = response.json()
    assert body["state"] == "running"
    checks = _checks(body)
    assert checks["llm"]["ok"] and checks["llm"]["severity"] == "info"
    assert "Quant mode" in checks["llm"]["detail"]
    assert all(
        "No API key configured" in checks[f"model_{provider}"]["detail"]
        for provider in ("openai", "gemini", "anthropic")
    )
    assert checks["spend"]["ok"] and checks["spend"]["severity"] == "info"
    assert "asOf" in body and "lastSweepAt" in body and "nextSweepAt" in body


def test_healthy_desk_is_running(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    _healthy(monkeypatch)
    body = client.get("/api/v1/agent/autonomy").json()
    assert body["state"] == "running", body
    c = _checks(body)
    assert c["llm"]["ok"] and c["scheduler"]["ok"] and c["broker"]["ok"]
    assert c["auto_approve"]["ok"] is False and c["auto_approve"]["severity"] == "warning"
    assert body["nextSweepAt"] is not None


def test_closed_market_is_idle(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    _healthy(monkeypatch)
    monkeypatch.setattr(svc, "_market_open", lambda now: False)
    assert client.get("/api/v1/agent/autonomy").json()["state"] == "idle"


def test_latched_breaker_blocks(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    _healthy(monkeypatch)

    async def _halted(user_id):
        return cb.CircuitBreakerStatus(halted=True, reason="drawdown -3.01%")

    monkeypatch.setattr(cb, "get_status", _halted)
    body = client.get("/api/v1/agent/autonomy").json()
    assert body["state"] == "blocked"
    br = _checks(body)["breaker"]
    assert br["ok"] is False and br["fix"] == "Acknowledge the breaker"


def test_a_raising_check_does_not_fail_the_endpoint(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    _healthy(monkeypatch)

    async def _boom(user_id):
        raise RuntimeError("db down")

    monkeypatch.setattr(cb, "get_status", _boom)
    r = client.get("/api/v1/agent/autonomy")
    assert r.status_code == 200
    br = _checks(r.json())["breaker"]
    assert br["ok"] is False and br["severity"] == "warning"
    assert br["detail"] == "could not be read"


def test_no_key_value_in_the_json(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    _healthy(monkeypatch)
    monkeypatch.setenv("ANTHROPIC_API_KEY", SECRET + "-anthropic")
    text = client.get("/api/v1/agent/autonomy").text
    assert SECRET not in text


def test_model_order_and_latest_failure_in_autonomy(
    client: TestClient, monkeypatch: pytest.MonkeyPatch,
) -> None:
    from trading_agents import routing

    _healthy(monkeypatch)
    monkeypatch.setenv("LLM_PROVIDER", "openai")
    monkeypatch.setenv("OPENAI_API_KEY", SECRET + "-openai")
    monkeypatch.setenv("GEMINI_API_KEY", SECRET + "-gemini")
    monkeypatch.setattr(routing, "diagnostics", lambda: [
        {"provider": "openai", "model": "gpt-test", "status": "rate_limited",
         "configured": True, "preferred": True},
        {"provider": "gemini", "model": "gemini-test", "status": "healthy",
         "configured": True, "preferred": False},
        {"provider": "anthropic", "model": "claude-test", "status": "missing",
         "configured": False, "preferred": False},
    ])

    response = client.get("/api/v1/agent/autonomy")
    assert response.status_code == 200
    assert SECRET not in response.text
    body = response.json()
    assert body["state"] == "running"
    checks = _checks(body)
    assert "OpenAI → Gemini" in checks["llm"]["detail"]
    assert "next configured provider" in checks["llm_fallback"]["detail"]
    assert checks["model_openai"]["severity"] == "warning"
    assert "rate limited" in checks["model_openai"]["detail"]
    assert "Latest model call succeeded" in checks["model_gemini"]["detail"]
    assert "No API key configured" in checks["model_anthropic"]["detail"]


def test_data_configuration_is_redacted(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    _healthy(monkeypatch)
    monkeypatch.setenv("ALPACA_STOCK_FEED", "sip")
    monkeypatch.setenv("FRED_API_KEY", "private-fred")
    monkeypatch.setenv("SEC_USER_AGENT", "Morrow ops@example.com")
    monkeypatch.delenv("FINNHUB_API_KEY", raising=False)
    response = client.get("/api/v1/agent/autonomy")
    data = _checks(response.json())["data"]
    assert "SIP requested" in data["detail"] and "Finnhub" in data["detail"]
    assert "private-fred" not in response.text and "ops@example.com" not in response.text
