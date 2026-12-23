"""The scoring replay must not see the answer, and must not accept a partial one."""

from __future__ import annotations

import random
from datetime import date, timedelta

import pytest
from tests.eval import ai_rating as rating

from engine.features.technicals import DailyBar

FIRST = date(2025, 1, 1)
DAY = FIRST + timedelta(days=300)


def bars(days: int = 300, jump: float = 5.0, volume: float = 3e6) -> list[DailyBar]:
    closes = [100 + i * 0.1 for i in range(days)]
    rows = [DailyBar(FIRST + timedelta(days=i), c, c + 0.5, c - 0.5, c, 1e6) for i, c in enumerate(closes)]
    c = closes[-1] + jump
    return [*rows[:-1], DailyBar(rows[-1].day, c, c + 0.5, c - 0.5, c, volume)]


def ask(**stocks: list[DailyBar]) -> dict | None:
    return rating.question(DAY, bars(jump=0), stocks, random.Random(1))


def test_only_new_highs_on_volume_are_shown() -> None:
    q = ask(A=bars(), B=bars(), QUIET=bars(volume=1.1e6), FLAT=bars(jump=-1), OLD=bars(299))
    assert q is not None
    assert {o["symbol"] for o in q["stocks"]} == {"A", "B"}
    assert ask(A=bars()) is None


def test_the_second_run_shows_only_other_highs() -> None:
    def peaked(at: int) -> list[DailyBar]:
        rows = bars()
        b = rows[at]
        return [*rows[:at], DailyBar(b.day, b.open, 200.0, b.low, b.close, b.volume), *rows[at + 1 :]]

    # A year high, one 100 days ago that is still above, and one inside the last 55 days.
    stocks = {"YEAR": bars(), "A": peaked(200), "B": peaked(200), "RECENT": peaked(280)}
    q = rating.question(DAY, bars(jump=0), stocks, random.Random(1), quarter=True)
    assert q is not None and {o["symbol"] for o in q["stocks"]} == {"A", "B"}
    assert "three-month" in rating.SYSTEM_QUARTER and "three-month" not in rating.SYSTEM


def test_a_later_bar_is_refused() -> None:
    with pytest.raises(ValueError, match="answer"):
        ask(A=bars(), B=bars(301))


def test_a_long_list_is_cut_and_the_date_is_not_sent() -> None:
    q = ask(**{f"N{i}": bars() for i in range(30)})
    assert q is not None and len(q["stocks"]) == rating.MOST
    sent = rating.prompt(q, {q["stocks"][0]["symbol"]: ["Raises guidance"], "OTHER": ["not on the list"]})
    assert "Raises guidance" in sent and "not on the list" not in sent
    assert "2025" not in sent


def reply(*rows: tuple[str, object]) -> dict:
    return {"scores": [{"symbol": s, "score": v, "why": "x"} for s, v in rows]}


@pytest.mark.parametrize("answer", [
    reply(("A", 90)), reply(("A", 90), ("A", 10)), reply(("A", 90), ("A", 10), ("B", 5)), reply(("A", 90), ("B", "high")), reply(("A", 90), ("B", 101)),
    reply(("A", 90), ("B", 10), ("C", 5)), reply(("A", True), ("B", 10)), {"scores": "none"}, None,
])
def test_an_incomplete_answer_is_thrown_away(answer: object) -> None:
    assert rating.read(answer, {"stocks": [{"symbol": "A"}, {"symbol": "B"}]}) is None


def test_the_higher_half_is_what_it_scored_higher() -> None:
    q = {"stocks": [{"symbol": s} for s in "ABC"]}
    scores = rating.read(reply(("A", 10), ("B", 90), ("C", 50.5)), q)
    assert scores is not None and rating.better_half(scores) == {"B"}


def test_an_outcome_is_measured_from_the_open_and_against_spy() -> None:
    def after(gap: float, daily: float) -> list[DailyBar]:
        rows = bars(jump=0)
        c = rows[-1].close * (1 + gap)
        for i in range(25):
            o, c = c, c * (1 + daily)
            rows.append(DailyBar(DAY + timedelta(days=i), o, c, o, c, 1e6))
        return rows

    q = {"day": DAY.isoformat(), "stocks": [{"symbol": "A"}]}
    got = rating.outcomes(q, {"SPY": after(0, 0.001), "A": after(0.20, 0.004)})
    # 21 closes from the open; the 20% gap before it is not earned.
    assert got["A"] == pytest.approx((1.004**21 - 1.001**21) * 100 - 0.1, abs=0.01)
