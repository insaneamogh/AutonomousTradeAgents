"""The replay is only worth its cost if it cannot see the answer and cannot flatter the model."""

from __future__ import annotations

import json
import random
from datetime import date, timedelta

import pytest
from tests.eval import ai_replay as replay

from engine.features.technicals import DailyBar

FIRST = date(2025, 1, 1)
DAY = FIRST + timedelta(days=300)


def rising(days: int = 300, jump: float = 0.0, volume: float = 1_000.0) -> list[DailyBar]:
    closes = [100 + i * 0.1 for i in range(days)]
    bars = [DailyBar(FIRST + timedelta(days=i), c, c + 0.5, c - 0.5, c, 1_000.0) for i, c in enumerate(closes)]
    c = closes[-1] + jump
    return [*bars[:-1], DailyBar(bars[-1].day, c, c + 0.5, c - 0.5, c, volume)]


def ask(hidden: bool) -> dict:
    q = replay.question(DAY, rising(), {"ACME": rising(jump=5, volume=3_000)}, {"GLD": rising()}, hidden=hidden)
    assert q is not None
    return q


@pytest.mark.parametrize("late", ["spy", "stock", "fund"])
def test_a_question_built_with_the_answer_in_it_is_refused(late: str) -> None:
    def upto(who: str) -> list[DailyBar]:
        return rising(301 if who == late else 300)

    with pytest.raises(ValueError, match="answer"):
        replay.question(DAY, upto("spy"), {"ACME": upto("stock")}, {"GLD": upto("fund")}, hidden=False)


def test_hidden_names_and_dates_never_leave() -> None:
    q = ask(hidden=True)
    sent = json.dumps(replay.for_model(q))
    assert not any(word in sent for word in ("ACME", "GLD", "2025"))
    assert set(q["real"].values()) == {"ACME", "GLD"}
    assert "ACME" in json.dumps(replay.for_model(ask(hidden=False)))


def test_a_setup_shown_again_counts_once_on_its_first_showing() -> None:
    bars = {"SPY": rising(340), "ACME": rising(340), "GLD": rising(340)}
    q = ask(hidden=False)
    again = q | {"day": (DAY + timedelta(days=1)).isoformat()}
    rows = replay.results([q, again], {q["day"]: set(), again["day"]: {"high_year:ACME"}}, bars)
    assert [(r.setup.day, r.setup.picked) for r in rows] == [(DAY, False)]


def test_buying_more_on_good_mornings_is_not_counted_as_choosing() -> None:
    good = [[(9.0, True), (9.0, True), (9.0, False)]] * 20
    bad = [[(-9.0, True), (-9.0, False), (-9.0, False)]] * 20
    everything = [[(9.0, True)] * 3] * 20
    assert replay.edge([*good, *bad, *everything]) == 0


def test_skill_is_found_and_guessing_is_not() -> None:
    rng = random.Random(1)
    mornings = [[rng.gauss(0, 10) for _ in range(5)] for _ in range(80)]
    skilled = [[(x, x >= sorted(xs)[2]) for x in xs] for xs in mornings]
    guess = [[(x, i < 3) for i, x in enumerate(xs)] for xs in mornings]
    assert replay.luck(skilled, 500) < 0.01
    assert replay.luck(guess, 500) > 0.05
    low, high = replay.spread(guess, 500)
    assert low < 0 < high
