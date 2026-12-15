"""Exercise market-backed quant and selective hybrid council modes offline."""

from __future__ import annotations

import json
from datetime import datetime
from zoneinfo import ZoneInfo

import pytest

from engine.risk import RiskCaps
from trading_agents.llm import LLMResponse
from trading_agents.memory import InMemoryDecisionLog
from trading_agents.nodes import quant
from trading_agents.runtime import run_council


def _features(*, mixed: bool = False) -> dict:
    return {
        "feature_source": "alpaca",
        "portfolio_equity_source": "account",
        "portfolio_equity": 100_000.0,
        "last_price": 100.0,
        "price_day": datetime.now(ZoneInfo("America/New_York")).date().isoformat(),
        "execution_account": {
            "connection_id": "paper-account", "broker": "alpaca", "is_paper": True,
        },
        "technicals": {
            "trend_regime": "uptrend", "dma20_pct": 2.0, "dma50_pct": 0.0 if mixed else 4.0,
            "rsi_14": 55.0, "atr_14": 2.0, "volume_ratio_20d": 1.6,
        },
        "quant": {
            "ret_252d_pct": 0.0 if mixed else 20.0, "ret_63d_pct": 0.0 if mixed else 10.0,
            "ret_21d_pct": 0.0 if mixed else 6.0, "sharpe": 1.0, "atr_zscore": 0.5,
            "realized_vol_pct": 25.0, "corr_benchmark": 0.5,
            "price_zscore_20": 0.5, "donchian_pct": 90.0,
        },
    }


@pytest.fixture(autouse=True)
def _local_environment(monkeypatch):
    monkeypatch.setenv("USE_POSTGRES", "0")
    monkeypatch.delenv("ALLOW_SHORTS", raising=False)
    quant._review_cache.clear()


class _ReviewModel:
    mock = False

    def __init__(self, verdict: str = "AGREE") -> None:
        self.verdict = verdict
        self.calls = []

    async def complete(self, **kwargs) -> LLMResponse:
        self.calls.append(kwargs)
        return LLMResponse(
            model="fake-model",
            text=json.dumps({
                "verdict": self.verdict, "rationale": "Checks are mixed.",
                "bull_case": "Trend support.", "bear_case": "Weak momentum.",
            }),
        )


@pytest.mark.parametrize("linear", [False, True])
async def test_quant_sizes_applies_risk_and_persists_provenance(monkeypatch, linear) -> None:
    monkeypatch.setenv("MORROW_MODE", "quant")

    def _unexpected_llm():
        pytest.fail("Quant council initialized a model")

    monkeypatch.setattr("trading_agents.runtime.LLM", _unexpected_llm)
    log = InMemoryDecisionLog()
    events = []

    async def _collect(event):
        events.append(event)

    result = await run_council(
        symbol="NVDA", user_id="u", decision_log=log, feature_provider=lambda *_: _features(),
        progress_cb=_collect if linear else None,
    )

    assert result["final_action"] == "BUY"
    assert result["risk_approved"]
    assert result["proposal"]["stopLoss"] == 96.0
    assert result["proposal"]["targetPrice"] == 110.0
    assert result["proposal"]["bullCase"] == ""
    assert result["technical"] is None
    assert result["reasoning"]["decision_source"] == "quant"
    assert result["reasoning"]["feature_source"] == "alpaca"
    assert result["reasoning"]["execution_account"]["connection_id"] == "paper-account"
    [entry] = await log.all_decisions(user_id="u")
    assert entry.id == result["decision_id"]
    assert entry.reasoning == result["reasoning"]
    if linear:
        assert any(event.node == "technical" and event.status == "skipped" for event in events)


async def test_quant_risk_veto_and_unsupported_inputs(monkeypatch) -> None:
    monkeypatch.setenv("MORROW_MODE", "quant")
    result = await run_council(
        symbol="NVDA", risk_caps=RiskCaps(min_council_confidence=0.99),
        feature_provider=lambda *_: _features(),
    )
    assert result["final_action"] == "VETOED"
    assert result["proposal"] is None
    assert result["risk_veto_rule"] == "min_council_confidence"
    for changes, preference, reason in (
        ({"feature_source": "synthetic"}, None, "market features"),
        ({"portfolio_equity_source": "fixture"}, None, "account equity"),
        ({"price_day": "2000-01-01"}, None, "stale"),
        ({}, "option", "Options"),
    ):
        result = await run_council(
            symbol="NVDA", instrument_preference=preference,
            feature_provider=lambda *_, overrides=changes: {**_features(), **overrides},
        )
        assert result["final_action"] == "HOLD"
        assert result["proposal"] is None
        assert reason in result["reasoning"]["drafter_rationale"]
        if changes.get("feature_source") == "synthetic":
            assert result["reasoning"]["decision_source"] == "synthetic"


async def test_hybrid_reviews_only_mixed_evidence_and_scopes_cache(monkeypatch) -> None:
    monkeypatch.setattr("trading_agents.runtime.council_mode", lambda: "hybrid")
    llm = _ReviewModel()
    common = {"symbol": "NVDA", "llm": llm, "user_id": "u"}

    clear = await run_council(**common, feature_provider=lambda *_: _features())
    assert clear["risk_approved"]
    assert clear["reasoning"]["decision_source"] == "quant"
    assert llm.calls == []

    def mixed_features(*_):
        return _features(mixed=True)

    mixed = await run_council(**common, feature_provider=mixed_features)
    assert mixed["risk_approved"]
    assert mixed["reasoning"]["decision_source"] == "model"
    assert mixed["proposal"]["bullCase"] == "Trend support."
    assert mixed["reasoning"]["hybrid_review"]["trigger"] == "mixed_directional_evidence"
    assert len(llm.calls) == 1
    assert "portfolio_equity" not in llm.calls[0]["user"]

    cached = await run_council(**common, feature_provider=mixed_features)
    assert cached["reasoning"]["hybrid_review"]["cached"] is True
    assert len(llm.calls) == 1

    later = quant.monotonic() + quant._REVIEW_CACHE_TTL_SECONDS + 1
    monkeypatch.setattr(quant, "monotonic", lambda: later)
    expired = await run_council(**common, feature_provider=mixed_features)
    assert expired["reasoning"]["hybrid_review"]["cached"] is False

    llm.verdict = "HOLD"
    different_user = await run_council(symbol="NVDA", llm=llm, user_id="v",
                                       feature_provider=mixed_features)
    assert different_user["final_action"] == "HOLD"
    assert different_user["proposal"] is None
    assert len(llm.calls) == 3


async def test_hybrid_invalid_verdict_is_neither_retried_nor_cached(monkeypatch) -> None:
    monkeypatch.setattr("trading_agents.runtime.council_mode", lambda: "hybrid")
    llm = _ReviewModel(verdict="BUY")
    for count in (1, 2):
        result = await run_council(
            symbol="NVDA", llm=llm, user_id="u", feature_provider=lambda *_: _features(mixed=True)
        )
        assert result["final_action"] == "HOLD"
        assert result["reasoning"]["hybrid_review"]["status"] == "failed"
        assert len(llm.calls) == count


async def test_hybrid_news_review_uses_coverage_counts_and_holds_without_model(monkeypatch) -> None:
    monkeypatch.setattr("trading_agents.runtime.council_mode", lambda: "hybrid")

    def feature_provider(*_):
        return {
            **_features(),
            "news": {
                "coverage_burst": True, "headline_count_48h": 12, "headline_count_7d": 14,
                "headlines": [{"headline": "Raw news text stays local"}],
            },
        }

    llm = _ReviewModel()
    result = await run_council(symbol="NVDA", llm=llm, feature_provider=feature_provider)
    assert result["reasoning"]["hybrid_review"]["trigger"] == "news_coverage_burst"
    evidence = llm.calls[0]["user"]
    assert json.loads(evidence)["news"]["headline_count_48h"] == 12
    assert "Raw news text stays local" not in evidence
    llm.mock = True
    unavailable = await run_council(symbol="NVDA", llm=llm, feature_provider=feature_provider)
    assert unavailable["final_action"] == "HOLD"
    assert unavailable["reasoning"]["hybrid_review"]["status"] == "unavailable"
    assert len(llm.calls) == 1


def test_paused_or_stale_quant_stops_before_review():
    features = _features()
    state = {"symbol": "NVDA", "selected_strategy": "momentum", "context": features}
    features["price_day"] = "2000-01-01"
    assert "stale" in quant.quant_hold_reason(state)
    features["strategy_pauses"] = {"momentum": "2099-01-01"}
    assert "paused" in quant.quant_hold_reason(state)


async def test_earnings_review_and_evidence_keep_private_fields_local(monkeypatch):
    monkeypatch.setattr("trading_agents.runtime.council_mode", lambda: "hybrid")
    llm = _ReviewModel()
    features = {
        **_features(),
        "events": {"earnings_in_horizon": True, "eps_surprise_pct": 0},
        "options_context": {"days_to_earnings": 0, "next_earnings_date": "2026-12-15"},
        "fundamentals": {"revenue_usd": 50000, "net_margin_pct": -1.2, "label": "private"},
        "liquidity": {"spread_bps": None},
        "news": {"headline_count_48h": 0},
    }
    result = await run_council(symbol="NVDA", llm=llm, user_id="u", feature_provider=lambda *_: features)
    audit = result["reasoning"]
    assert audit["hybrid_review"]["model"] == "fake-model"
    assert llm.calls[0]["task"] == "earnings_in_horizon"
    assert "private" not in llm.calls[0]["user"]
    assert json.loads(llm.calls[0]["user"])["fundamentals"]["net_margin_pct"] == -1.2
    assert "Spread" in audit["evidence"]["missing"]
    assert {"News coverage", "Financials", "Next earnings"} <= set(audit["evidence"]["available"])
    features["execution_account"]["connection_id"] = "different-account"
    await run_council(symbol="NVDA", llm=llm, user_id="u", feature_provider=lambda *_: features)
    assert len(llm.calls) == 2
