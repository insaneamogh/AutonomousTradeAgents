from datetime import UTC, datetime, timedelta

import pytest

from app.services.council.paper_metrics import paper_metrics


def trade(i, pnl, **kwargs):
    when = datetime(2026, 1, 1, tzinfo=UTC) + timedelta(days=i)
    return dict(
        {
            "id": str(i),
            "strategy": "sma",
            "side": "BUY",
            "regime": "trend",
            "confidence": 0.8,
            "technical_score": 55,
            "reason": "stop",
            "pnl": pnl,
            "notional": 100,
            "entered_at": when,
            "closed_at": when,
            "model": "rules",
        },
        **kwargs,
    )


def test_realized_path_and_entry_segments():
    metrics = paper_metrics(
        [
            trade(4, 2),
            trade(2, 10),
            trade(3, -6),
            trade(1, -4),
            trade(5, 0, strategy="breakout", confidence=0.5),
            trade(6, None),
        ]
    )
    flat, sma = metrics["strategies"]
    assert flat["wins"] == 0
    assert sma["drawdown"] == 6
    assert sma["winRate"] == 0.5
    assert sma["expectancy"] == 0.5
    assert sma["pnl"] == 2
    assert sma["avgReturn"] == pytest.approx(0.005)
    assert {r["trades"] for r in metrics["entries"]} == {1, 4, 5}


def test_exit_peak_coverage():
    assert paper_metrics([trade(1, -7)])["exits"][0]["giveback"] is None
    result = paper_metrics([trade(1, -7, peak_pnl=3), trade(2, 8, peak_pnl=7), trade(3, 3)])[
        "exits"
    ][0]
    assert result["giveback"] == 10
    assert result["observed"] == 2


def test_matching_excludes_other_models_wrong_regime_side_and_old_entries():
    result = paper_metrics(
        [
            trade(0, 9),
            trade(37, 3, side="SELL"),
            trade(38, 4, regime="range"),
            trade(39, -5, model="other"),
            trade(40, 6, model="gemini"),
        ]
    )["comparison"]
    assert result == {"pairs": 0, "gemini": None, "deterministic": None}


def test_match_without_replacement():
    result = paper_metrics(
        [trade(30, 4, model="gemini"), trade(0, -2), trade(31, 7, model="gemini")]
    )["comparison"]
    assert result["pairs"] == 1
    assert result["gemini"]["pnl"] == 4
    assert result["deterministic"]["pnl"] == -2


def test_shadow_book_isolates_legacy_entries_and_connections():
    from datetime import timedelta

    from app.services.council.paper_performance import START, summarize

    def lot(n, day, pnl=None, conn="a"):
        return dict(id=str(n), entered_at=START + timedelta(days=day), connection=conn,
                    symbol="CAT", pnl=pnl, closed_at=None if pnl is None else START + timedelta(days=5),
                    side="BUY", model="rules", strategy="momentum", reason="stop")

    report = summarize([lot(1, -1, -300), lot(2, 0, 18.22), lot(3, 1), lot(4, -1), lot(5, 1, conn="b")])
    assert report["history"]["strategies"][0]["pnl"] == -281.78
    assert report["baseline"]["balance"] == 100018.22
    assert report["baseline"]["open"] == 2
    assert report["experiment"]["strategies"][0]["trades"] == 1
    assert report["overlaps"] == [{"symbol": "CAT", "lots": 2}]
