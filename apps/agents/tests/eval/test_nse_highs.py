"""The Indian new-highs lab: splits, entries, exits and costs, on made-up data."""

import sys
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest


@pytest.fixture
def lab(monkeypatch, tmp_path):
    monkeypatch.setenv("LAB_DATA", str(tmp_path))
    monkeypatch.syspath_prepend(str(Path(__file__).parent / "lab"))
    sys.modules.pop("nse_highs", None)
    import nse_highs

    return nse_highs


def book(path):
    n = len(path)
    C = np.array(path, float)[:, None]
    nifty = np.linspace(100, 110, n)
    return SimpleNamespace(T=n, N=1, O=C - .5, H=C + 1, L=C - 1, C=C, F=C, no=nifty, nc=nifty,
                           days=[f"2020-{1 + i // 28 % 12:02}-{1 + i % 28:02}" for i in range(n)])


def run(lab, m, kind="gap_run"):
    sig = np.zeros((m.T, 1), bool)
    sig[260] = True
    return lab.trades(m, sig, np.ones((m.T, 1)), kind, np.zeros((m.T, 1)))


def test_it_buys_and_sells_at_the_next_open_and_pays_costs(lab):
    m = book(np.linspace(50, 90, 300))
    [(a, b, _, paid, got)] = run(lab, m)
    assert (a, b, paid, got) == (261, 276, m.O[261, 0], m.O[276, 0])
    [extra], _ = lab.score(m, [(a, b, 0, paid, got)], "2020", "2021")
    assert extra == pytest.approx(got / paid - m.no[b] / m.no[a] - 0.004)


def test_a_bad_close_sells_at_the_next_open(lab):
    path = np.full(300, 50.0)
    path[265:] = 45.0
    [(_, b, _, _, got)] = run(lab, book(path))
    assert (b, got) == (266, 44.5)


def test_a_day_stuck_at_one_price_cannot_be_bought(lab):
    m = book(np.full(300, 50.0))
    m.H[261] = m.L[261]
    assert run(lab, m) == []


def test_splits_are_removed_from_prices_and_volume_and_ordinary_falls_are_not(lab, monkeypatch):
    monkeypatch.setattr(lab, "yahoo", lambda _t: None)
    n = 60
    close = np.full((n, 2), 100.0)
    close[30:, 0] = 50.0   # a one-for-one bonus
    close[30:, 1] = 80.0   # a bad day
    A = np.array([close, close, close, close, np.where(close == 50, 2000.0, 1000.0), np.full((n, 2), 1e6)])
    m = SimpleNamespace(uni=np.ones((n, 2), bool), names=["A", "B"], days=[str(i) for i in range(n)])
    lab.Nse.fix_splits(m, A, np.zeros((n, 2), bool))
    assert set(A[3, :, 0]) == {50.0} and set(A[4, :, 0]) == {2000.0}
    assert A[3, 0, 1] == 100.0 and A[3, -1, 1] == 80.0
    assert m.raw_close[0, 0] == 100.0


def test_a_crash_during_the_day_is_kept(lab, monkeypatch):
    monkeypatch.setattr(lab, "yahoo", lambda _t: None)
    close = np.full((60, 1), 100.0)
    close[30:] = 29.0
    opened = close.copy()
    opened[30] = 98.0
    A = np.array([opened, np.maximum(opened, close), close, close, close, close * 1e4])
    m = SimpleNamespace(uni=np.ones((60, 1), bool), names=["INFIBEAM"], days=[str(i) for i in range(60)])
    lab.Nse.fix_splits(m, A, np.zeros((60, 1), bool))
    assert A[3, 29, 0] == 100.0 and A[3, 30, 0] == 29.0
