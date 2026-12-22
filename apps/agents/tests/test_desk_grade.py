"""A finished trade's automatic grade."""

from __future__ import annotations

import pytest

from trading_agents.desk.grade import TradeFacts, grade


def shares(result: float, spy: float | None = 0.0, best: float | None = None, worst: float | None = None) -> TradeFacts:
    return TradeFacts("shares", result, 8.0, spy, best, worst)


@pytest.mark.parametrize(("trade", "letter", "says"), [
    (shares(9.5, -1, 10, -1), "A", "Beat SPY"),
    (shares(-2, -1, 2, -3), "C", "normal loss"),
    (shares(-8, 0, 1, -8), "D", "Never worked"),
    (shares(-20, 0, 1, -20), "F", "more than the 8% planned"),
    (shares(1, 3, 2, -1), "D", "SPY did better"),
    (shares(-1, 1, 7, -1), "C", "not protected"),
    (TradeFacts("option", -100, 40, ended="expired"), "F", "Expired worthless"),
    (TradeFacts("option", -7, 40, ended="exercised"), "F", "turned into 100 shares"),
    (TradeFacts("option", 43, 40), "A", "Sold at a profit"),
    (shares(0.2, 0, 0.6, -0.4), "D", "before it had time"),
    (shares(3, 0, 8, -1), "C", "kept only 3.0% of a 8.0% gain"),
    (shares(-0.1, 4.6, 5.7, -1), "C", "not protected"),
])
def test_letters_and_lessons(trade: TradeFacts, letter: str, says: str) -> None:
    report = grade(trade)
    assert report.letter == letter and says in report.lesson, report


def test_the_same_gain_is_worth_less_when_the_market_made_it() -> None:
    assert grade(shares(4, 0, 5, -1)).score > grade(shares(4, 6, 5, -1)).score


def test_giving_back_a_gain_scores_below_keeping_it() -> None:
    assert grade(shares(2, 0, 2.2, -1)).score > grade(shares(2, 0, 9, -1)).score


def test_missing_prices_drop_a_part_and_stay_out_of_100() -> None:
    report = grade(shares(4, None))
    assert [p["name"] for p in report.parts] == ["Result", "Exit"]
    assert 0 <= report.score <= 100
    assert all(0 <= p["points"] <= p["outOf"] for r in (-300, 0, 300) for p in grade(shares(r, 0, 1, -1)).parts)
