"""The earnings-surprise lab: calendar, profit and trade arithmetic, on made-up data."""

import sys
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest

LAB = str(Path(__file__).parent / "lab")


@pytest.fixture
def lab(monkeypatch):
    monkeypatch.syspath_prepend(LAB)
    sys.modules.pop("earnings_surprise", None)
    import earnings_surprise

    return earnings_surprise


DAYS = ["2024-01-04", "2024-01-05", "2024-01-08", "2024-01-09"]


@pytest.mark.parametrize(("stamp", "day"), [
    ("2024-01-05T12:00:00Z", "2024-01-05"),   # 07:00 in New York: that session
    ("2024-01-05T20:59:00Z", "2024-01-05"),   # a minute before the close
    ("2024-01-05T21:05:00Z", "2024-01-08"),   # after Friday's close: Monday
    ("2024-01-08T01:00:00Z", "2024-01-08")])  # Sunday evening
def test_a_release_belongs_to_the_first_session_that_closes_after_it(lab, stamp, day):
    assert DAYS[lab.reaction_day(stamp, DAYS)] == day


def profit(change):
    """Quarters of $5bn growing by `change` a year; the fourth is only in the yearly figure."""
    ends = [("01-01", "03-31"), ("04-01", "06-30"), ("07-01", "09-30")]
    rows = []
    for year in range(2016, 2022):
        each = 5_000_000_000 + change * (year - 2016)
        rows += [[f"{year}-{a}", f"{year}-{b}", f"{year}-{b[:2]}-31", each] for a, b in ends]
        rows.append([f"{year}-01-01", f"{year}-12-31", f"{year + 1}-02-10", 4 * each])
    return rows


def test_the_fourth_quarter_is_the_year_less_three_and_large_numbers_hold(lab):
    q = lab.quarters(profit(4_000_000_000))
    assert len(q) == 24 and {v for _, v in q.values()} == {5e9 + 4e9 * k for k in range(6)}
    surprises = lab.profit_surprises(profit(4_000_000_000))
    assert surprises and all(x == pytest.approx(1.0) for _, _, x in surprises)
    assert all(x == pytest.approx(-1.0) for _, _, x in lab.profit_surprises(profit(-4_000_000)))


def market(path):
    n = len(path)
    C = np.column_stack([path, np.linspace(100, 110, n)])
    return SimpleNamespace(T=n, N=2, spy=1, O=C - .5, C=C, F=C, days=np.array([f"2024-{1 + i // 28:02}-{1 + i % 28:02}" for i in range(n)]))


@pytest.mark.parametrize("side", [1, -1])
def test_a_trade_opens_the_next_session_and_is_measured_against_spy(lab, side):
    m = market(np.linspace(50, 60, 40))
    [extra], _, _ = lab.run(m, [(3, 0)], side, 5, None, "2024-01-01", "2024-12-31")
    stock, spy = m.O[9] / m.O[4] - 1
    assert extra == pytest.approx(side * (stock - spy) - 2 * lab.COST)


def test_a_stop_sells_at_the_open_after_the_bad_close(lab):
    path = np.full(40, 50.0)
    path[7:] = 40.0
    m = market(path)
    [extra], _, _ = lab.run(m, [(3, 0)], 1, 20, .10, "2024-01-01", "2024-12-31")
    assert extra == pytest.approx(m.O[8, 0] / m.O[4, 0] - m.O[8, 1] / m.O[4, 1] - 2 * lab.COST)
