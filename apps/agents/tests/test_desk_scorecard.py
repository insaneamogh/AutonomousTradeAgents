"""The scorecard's arithmetic, on prices small enough to check by hand."""

from __future__ import annotations

from datetime import date, timedelta

import pytest

from engine.features.technicals import DailyBar
from trading_agents.desk import scorecard as sc

START = date(2026, 1, 1)


def bars(closes: list[float], **at: tuple[float, float, float]) -> list[DailyBar]:
    """`at` sets open, high and low of one day, as d3=(open, high, low)."""
    out = []
    for i, c in enumerate(closes):
        o, h, low = at.get(f"d{i}", (c, c, c))
        out.append(DailyBar(START + timedelta(days=i), o, h, low, c, 1e6))
    return out


def setup(kind: str = "gap_run", day: int = 1, *, symbol: str = "AAA", picked: bool = True, price: float = 100.0,
          ref_close: float = 100.0) -> sc.Setup:
    return sc.Setup(START + timedelta(days=day), symbol, kind, picked, price, 50.0,
                    START + timedelta(days=day - 1), ref_close, 50.0)


def test_a_long_is_measured_against_the_spy_sold_to_buy_it() -> None:
    r = sc.follow(setup(), bars([100, 101, 103]), bars([50, 50, 51]))
    assert (r.gain_pct, r.vs_spy_pct) == (pytest.approx(2.9), pytest.approx(0.9)) and not r.finished


def test_a_short_gains_when_the_price_falls_and_owes_spy_nothing(monkeypatch) -> None:
    monkeypatch.setattr(sc, "exit_rule", lambda *_: None)
    r = sc.follow(setup("fade"), bars([100, 99, 97]), bars([50, 50, 51]))
    assert r.gain_pct == r.vs_spy_pct == pytest.approx(2.9)


def test_nothing_is_measured_before_a_close_or_without_history() -> None:
    spy = bars([50, 50])
    assert sc.follow(setup(day=2), bars([100, 101]), spy) is None
    assert sc.follow(setup(), [], spy) is None
    assert sc.follow(setup(), bars([100, 101]), []) is None


def test_the_typical_hold_ends_it() -> None:
    n = sc.KINDS["gap_run"].hold
    r = sc.follow(setup(), bars([100] * (n + 1) + [110, 500]), bars([50] * (n + 3)))
    assert r.finished and r.end == START + timedelta(days=n + 1) and r.gain_pct == pytest.approx(9.9)


def test_a_dip_that_recovers_is_held_and_a_bad_close_is_sold() -> None:
    spy = bars([50] * 5)
    held = sc.follow(setup(), bars([100, 100, 95, 96], d2=(100, 100, 90)), spy)
    assert not held.finished
    sold = sc.follow(setup(), bars([100, 100, 91, 120]), spy)
    assert sold.finished and sold.gain_pct == pytest.approx(-9.1)


@pytest.mark.parametrize(("kind", "day", "expected"), [
    ("gap_run", (100, 100, 80), -16.1),  # the 16% emergency stop
    ("gap_run", (70, 90, 70), -30.1),  # opened below it: sold at the open
    ("fade", (100, 130, 100), -12.1),
    ("fade", (140, 140, 120), -40.1),
])
def test_the_emergency_stop_fills_at_the_stop_or_at_a_worse_open(monkeypatch, kind, day, expected) -> None:
    monkeypatch.setattr(sc, "exit_rule", lambda *_: None)
    r = sc.follow(setup(kind), bars([100, 100, 100], d2=day), bars([50] * 3))
    assert r.finished and r.gain_pct == pytest.approx(expected)


def test_a_low_on_the_first_day_may_have_come_before_the_purchase() -> None:
    assert not sc.follow(setup(), bars([100, 100], d1=(100, 100, 50)), bars([50, 50])).finished


def test_the_setups_own_exit_is_used(monkeypatch) -> None:
    monkeypatch.setattr(sc, "exit_rule", lambda _k, rows: "Left" if rows[-1].close == 98 else None)
    r = sc.follow(setup(), bars([100, 100, 98, 150]), bars([50] * 4))
    assert r.finished and r.gain_pct == pytest.approx(-2.1)


def test_a_split_does_not_look_like_a_crash() -> None:
    """Seen at $200 before a two-for-one split; history now reads $100 for the day before."""
    r = sc.follow(setup(price=202.0, ref_close=200.0), bars([100, 101, 101]), bars([50] * 3))
    assert r.gain_pct == pytest.approx(-0.1)


def test_a_setup_shown_every_day_is_one_trade_until_that_trade_ends() -> None:
    def r(day: int, end: int, finished: bool, symbol: str = "AAA") -> sc.Result:
        return sc.Result(setup(day=day, symbol=symbol), 1.0, 1.0, finished, START + timedelta(days=end))

    kept = sc.once([r(3, 9, True), r(1, 4, True), r(4, 9, True), r(5, 9, False), r(6, 9, False), r(3, 9, True, "BBB")])
    assert [(k.setup.symbol, (k.setup.day - START).days) for k in kept] == [("AAA", 1), ("BBB", 3), ("AAA", 5)]


def many(values: list[float], finished: bool = True, kind: str = "high_year", one_day: bool = False) -> list[sc.Result]:
    return [sc.Result(setup(kind, day=1 if one_day else i), v, v, finished, START) for i, v in enumerate(values)]


def test_the_verdict_waits_for_enough_finished_setups_on_both_sides() -> None:
    good, bad = many([5.0, 6.0] * 10), many([-5.0, -6.0] * 10)
    assert sc.verdict(good, bad)["state"] == "better"
    assert sc.verdict(bad, good)["state"] == "worse"
    assert sc.verdict(good[1:], bad)["state"] == "early" and sc.verdict(good, bad[1:])["state"] == "early"
    assert sc.verdict(good, bad[1:] + many([-5.0], finished=False))["state"] == "early"


def test_a_small_gap_is_not_called_a_win() -> None:
    out = sc.verdict(many([10.0, -9.0] * 10), many([-10.0, 9.0] * 10))
    assert out["state"] == "unclear" and "gained 0.5 points" in out["text"]


def test_twenty_setups_on_one_day_are_not_twenty_pieces_of_evidence() -> None:
    good, bad = many([5.0, 6.0] * 10, one_day=True), many([-5.0, -6.0] * 10)
    assert sc.verdict(good, bad)["state"] == "early"
    # Two setups a day that move together: the same average, half the evidence.
    one = many([4.0, -3.4] * 10)
    twice = [r for r in one for _ in range(2)]
    none = many([0.0] * 20)
    assert sc._gap(twice, none)[1] == pytest.approx(sc._gap(one, none)[1])


def test_the_ai_is_compared_within_a_kind_not_between_kinds() -> None:
    """It takes good kinds and refuses poor ones at random. That is the kind's merit, not its own."""
    taken = many([5.0] * 20) + many([-5.0] * 2, kind="gap_run")
    refused = many([5.0] * 2) + many([-5.0] * 20, kind="gap_run")
    gap, _ = sc._gap(taken, refused)
    assert gap == pytest.approx(0)
    assert sc.verdict(many([5.0] * 20), many([-5.0] * 20, kind="gap_run"))["state"] == "early"


def test_a_refusal_of_what_was_taken_the_next_day_is_not_counted_against_it() -> None:
    history = {"SPY": bars([50] * 6), "AAA": bars([100] * 6)}
    later = setup(day=2)
    assert sc.score([setup(picked=False), later], history)["refused"]["setups"] == 0
    assert sc.score([setup(picked=False)], history)["refused"]["setups"] == 1


def test_money_compares_longs_with_spy_and_counts_shorts_in_full() -> None:
    out = sc.money([sc.Money(100, 1000, True, 50, 51), sc.Money(-5, 1000, False, 50, 60)])
    assert out == {"trades": 2, "pnl": 95, "spyPnl": 20}


def test_the_score_keeps_taken_and_refused_apart() -> None:
    history = {"SPY": bars([50, 50, 50]), "AAA": bars([100, 100, 103]), "BBB": bars([100, 100, 95])}
    out = sc.score([setup(), setup(symbol="BBB", picked=False), setup(symbol="GONE")], history)
    assert (out["taken"]["gainPct"], out["refused"]["gainPct"]) == (2.9, -5.1)
    assert out["every"]["setups"] == 2 and out["waiting"] == 1 and out["since"] == START + timedelta(days=1)


def test_a_price_is_read_from_the_five_minutes_it_falls_in() -> None:
    from datetime import UTC, datetime, timedelta
    from types import SimpleNamespace

    from trading_agents.desk.data import price_at

    nine = datetime(2026, 12, 23, 14, 30, tzinfo=UTC)
    bars = [SimpleNamespace(timestamp=nine + timedelta(minutes=5 * i), open=100 + i, close=100.5 + i) for i in range(3)]
    at = lambda minutes: price_at(bars, nine + timedelta(minutes=minutes))  # noqa: E731
    assert [at(-1), at(0), at(2), at(3), at(5), at(14), at(300)] == [None, 100, 100, 100.5, 101, 102.5, 102.5]
