"""The strong-move lab: entry, exits, costs and SPY, on made-up data."""

import sys
from pathlib import Path

import numpy as np
import pytest


@pytest.fixture
def trades(monkeypatch):
    monkeypatch.syspath_prepend(str(Path(__file__).parent / "lab"))
    sys.modules.pop("day_run", None)
    from day_run import trades

    return trades


def world(closes, low=None, spy_open=101.0):
    """Column 0 is the stock, up through +2.5% on day 1. SPY is flat after its open."""
    n = len(closes)
    C = np.column_stack([np.array(closes, float), np.full(n, spy_open)])
    C[0, 1] = 100.0
    O, H, L = C.copy(), C.copy(), C.copy()  # noqa: E741
    O[1, 0], H[1, 0], L[1, 0] = 100.0, max(103.0, closes[1]), 99.5
    if low:
        L[low[0], 0] = low[1]
    ma50, usable = np.full((n, 2), 90.0), np.ones((n, 2), bool)
    usable[:, 1] = False
    return O, H, L, C, ma50, usable, 1


def test_it_buys_at_the_crossing_and_sells_after_five_sessions(trades) -> None:
    [row] = trades(*world([100, 103, 104, 105, 106, 107, 110, 50, 50]))
    assert row[0] == 1 and row[1] == pytest.approx(110 / 102.5 - 1 - 0.001)
    assert row[2] == pytest.approx(row[1])


def test_a_bad_close_and_a_crash_end_it_early(trades) -> None:
    [row] = trades(*world([100, 103, 94, 120, 120, 120, 120, 120]))
    assert row[1] == pytest.approx(94 / 102.5 - 1 - 0.001)
    [row] = trades(*world([100, 103, 104, 120, 120, 120, 120, 120], low=(2, 80.0)))
    assert row[1] == pytest.approx(-0.16 - 0.001)


def test_no_trade_when_spy_opens_down_or_the_stock_is_not_usable(trades) -> None:
    closes = [100, 103, 104, 105, 106, 107, 110, 111]
    assert len(trades(*world(closes, spy_open=99.0))) == 0
    *prices, ma50, usable, spy = world(closes)
    assert len(trades(*prices, ma50, usable & False, spy)) == 0
    assert len(trades(*prices, ma50 + 20, usable, spy)) == 0
