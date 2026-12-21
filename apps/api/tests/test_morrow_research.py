from datetime import UTC, date, datetime, timedelta
from types import SimpleNamespace

import pytest

from app.services.council.research import study
from engine.features.technicals import DailyBar


def test_research_pairs_only_same_account_and_mature_reviews():
    start = date(2020, 1, 1)
    bars = [DailyBar(start + timedelta(days=i), 100, 110, 95, 102, 5000) for i in range(500)]
    account = {"connection_id": "a", "is_paper": True}

    def decision(day, scope):
        return SimpleNamespace(symbol="NVDA", triggered_at=datetime(2020, 1, 1, 15, tzinfo=UTC)
                               + timedelta(days=day), reasoning={
            "execution_account": scope, "feature_source": "alpaca", "selected_direction": "long",
            "hybrid_review": {"status": "completed", "verdict": "HOLD"},
        })
    result = study("NVDA", bars, [decision(3, account), decision(5, {}), decision(498, account)], account)
    assert len(result["strategies"]) == 5
    assert len(result["strategies"][0]["windows"]) == 4
    assert result["shadow"]["paired"] == result["shadow"]["pending"] == 1
    assert result["shadow"]["quantMeanPct"] == pytest.approx(2)
    assert result["shadow"]["hybridMeanPct"] == 0
    with pytest.raises(ValueError):
        study("NVDA", [bars[0], bars[0]], [], account)


def test_pause_requires_two_losing_samples_and_expires():
    from app.services.council.research import pause_candidates

    now = datetime.now(UTC)
    records = [("momentum", now - timedelta(hours=i), -1) for i in range(20)]
    assert not pause_candidates(records[:-1], now)
    assert not pause_candidates(records, now + timedelta(days=7))
    assert not pause_candidates([*records, ("momentum", now, 30)], now)
    assert "momentum" in pause_candidates(records, now)


def test_matched_windows_include_costs_drawdowns_exposure_and_model_attribution():
    from app.services.council.comparison import compare

    start = date(2025, 1, 1)
    bars = [DailyBar(start + timedelta(days=i), 100, 110, 80,
                     {1: 80, 5: 110, 12: 90}.get(i, 100), 5000) for i in range(16)]
    spy = [DailyBar(b.day, 100, 105, 100, 105, 5000) for b in bars]
    account = {"connection_id": "paper", "is_paper": True}

    def decision(day, verdict="AGREE", scope=account, veto=None):
        return SimpleNamespace(
            symbol="AAPL", triggered_at=datetime(2025, 1, 1, 15, tzinfo=UTC) + timedelta(days=day),
            selected_strategy="breakout", model_cost=.001,
            reasoning={
                "execution_account": scope, "feature_source": "alpaca", "selected_direction": "long",
                "hybrid_review": {"status": "completed", "verdict": verdict,
                                  "model": "test-model", "trigger": "news"},
                "risk_veto_rule": veto, "feature_snapshot": {"technicals": {"trend_regime": "up"}},
            },
        )

    signals = [decision(7, "HOLD"), decision(0), decision(1), decision(14),
               decision(3, scope={}), decision(7, None, veto="concentration")]
    result = compare("AAPL", bars, spy, signals, account, date(2025, 2, 1), fee_bps=0, slippage_bps=0)
    assert result["pairs"] == 2 and result["pending"] == 1 and result["overlapping"] == 1
    assert result["limited"]
    assert result["portfolios"]["Quant"]["netPct"] == pytest.approx(-1)
    assert result["portfolios"]["Hybrid"]["netPct"] == pytest.approx(10)
    assert result["portfolios"]["SPY"]["netPct"] == pytest.approx(5)
    assert result["portfolios"]["Quant"]["drawdownPct"] == pytest.approx(20)
    assert result["portfolios"]["Hybrid"]["exposurePct"] == pytest.approx(100 * 5 / 12)
    assert result["byModel"][0]["reviewDeltaPp"] == pytest.approx(5)
    assert result["byModel"][0]["recordedCostUsd"] == pytest.approx(.002)
    assert result["byStrategyRegime"][0]["label"] == "breakout · up"
    assert result["byTrigger"][0]["label"] == "news"
    assert result["byRiskRule"][0]["lossesAvoided"] == 1

    costed = compare("AAPL", bars, spy, signals, account, date(2025, 2, 1))
    hybrid = costed["portfolios"]["Hybrid"]
    assert hybrid["feesPct"] == pytest.approx(.021)
    assert hybrid["slippagePct"] == pytest.approx(.105)
    assert hybrid["netPct"] == pytest.approx(10 - .126)
    assert compare("AAPL", bars, [], signals, account, date(2025, 2, 1))["status"] == "benchmark_unavailable"
    assert compare("AAPL", bars, spy[2:], signals, account, date(2025, 2, 1))["pairs"] == 1
    mismatch = compare("AAPL", bars, spy[:2] + spy[3:], signals, account, date(2025, 2, 1))
    assert mismatch["unmatched"] == 2 and mismatch["pairs"] == 1
    with pytest.raises(ValueError):
        compare("AAPL", bars, spy, signals, account, date(2025, 2, 1), fee_bps=float("nan"))


@pytest.mark.asyncio
async def test_research_ticker_resolves_names_without_guessing_classes(monkeypatch):
    from fastapi import HTTPException

    from app.routers.strategies import _research_ticker
    from app.services.broker import symbol_search

    async def search(query, *, limit):
        return [
            SimpleNamespace(name="Tesla, Inc.", symbol="TSLA"),
            SimpleNamespace(name="Short Tesla Fund", symbol="TSLX"),
            SimpleNamespace(name="Alphabet Class A", symbol="GOOGL"),
            SimpleNamespace(name="Alphabet Class C", symbol="GOOG"),
        ]

    monkeypatch.setattr(symbol_search, "search_symbols", search)
    assert await _research_ticker("Tesla") == "TSLA"
    assert await _research_ticker("tsla") == "TSLA"
    with pytest.raises(HTTPException) as exc:
        await _research_ticker("Alphabet")
    assert exc.value.status_code == 422


def test_panel_outcome_supersedes_an_earlier_event_check():
    from app.services.council.comparison import recorded_review

    data = {"hybrid_review": {"status": "completed", "verdict": "AGREE"}}
    for status, expected in [("approved", "AGREE"), ("rejected", "HOLD"), ("unavailable", None)]:
        data["entry_review"] = {"status": status}
        assert recorded_review(data).get("verdict") == expected
