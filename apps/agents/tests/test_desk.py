"""The desk's scanner, its reading of the agent's reply, and its memory."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, date, datetime, timedelta

import pytest

from engine.features.technicals import DailyBar
from trading_agents.desk import opportunities as opp
from trading_agents.desk.agent import OpenTrade, hold_until, parse_hold, read_reply
from trading_agents.desk.record import Closed, resting, summary

NOW = datetime(2026, 12, 22, 16, 0, tzinfo=UTC)


def series(closes: list[float], volume: float = 1e6) -> list[DailyBar]:
    first = date(2025, 1, 1)
    return [DailyBar(first + timedelta(days=i), c, c * 1.005, c * 0.995, c, volume)
            for i, c in enumerate(closes)]


def climb(n: int = 300, start: float = 100.0, step: float = 0.2) -> list[float]:
    return [start + step * i + (0.6 if i % 2 else 0.0) for i in range(n)]


def market(bars: list[DailyBar], mode: opp.Mode = "rising") -> opp.Market:
    return opp.Market(bars[-1].day, mode, 5.0, 12.0)


def kinds(bars: list[DailyBar], mode: opp.Mode = "rising") -> set[str]:
    return {o.kind for o in opp.daily_setups("X", bars, market(bars, mode))}


def test_the_market_state_follows_spy() -> None:
    assert opp.market_state(series(climb())).mode == "rising"
    assert opp.market_state(series(climb()[::-1])).mode == "falling"
    wild = [c * (1.0 if i % 2 else 1.05) for i, c in enumerate(climb())]
    assert opp.market_state(series(wild)).mode == "choppy"
    assert opp.market_state(series(climb(150))) is None


@pytest.mark.parametrize(("last", "mode"), [
    (97.0, "falling"), (98.5, "choppy"), (99.9, "choppy"), (101.5, "choppy"), (103.0, "rising"),
])
def test_a_hair_from_the_average_does_not_flip_the_book(last: float, mode: str) -> None:
    assert opp.market_state(series([100.0] * 299 + [last])).mode == mode


def test_an_undecided_market_offers_both_sides() -> None:
    down = series([200 - 0.4 * i for i in range(300)])
    assert kinds(down, "choppy") == {"breakdown"} and kinds(down, "rising") == set()
    assert "dip" in kinds(dip(), "choppy")


def dip() -> list[DailyBar]:
    bars = series(climb())
    for back, drop in ((3, 2.0), (2, 4.0), (1, 7.0)):
        c = bars[-back].close - drop
        bars[-back] = replace(bars[-back], open=c + 2, high=c + 2.5, low=c - 0.1, close=c)
    return bars


def test_a_dip_needs_an_uptrend_a_washed_out_close_and_a_live_market() -> None:
    bars = dip()
    assert "dip" in kinds(bars) and "dip" in kinds(bars, "choppy")
    assert "dip" not in kinds(bars, "falling")
    assert "dip" not in kinds([*bars[:-1], replace(bars[-1], low=bars[-1].low - 20)])
    assert "dip" not in kinds(series(climb()))


def test_leader_and_steady_want_a_rising_year() -> None:
    assert {"leader", "steady"} <= kinds(series([c * (1 + 0.012 * (i % 2)) for i, c in enumerate(climb())]))
    assert not {"leader", "steady"} & kinds(series(climb()[::-1]))


def test_gap_and_breakout_need_volume() -> None:
    bars = series(climb())
    prev = bars[-1].close
    day = bars[-1].day + timedelta(days=1)
    jump = DailyBar(day, prev * 1.06, prev * 1.10, prev * 1.05, prev * 1.09, 4e6)
    assert {"gap_run", "breakout"} <= kinds([*bars, jump])
    assert not {"gap_run", "breakout"} & kinds([*bars, replace(jump, volume=1e6)])
    assert "gap_run" not in kinds([*bars, replace(jump, open=prev * 1.2, high=prev * 1.3, close=prev * 1.29)])


def test_a_falling_market_offers_no_long_stock_only_puts_and_macro() -> None:
    down = series([200 - 0.4 * i for i in range(300)])
    assert kinds(down, "falling") == {"breakdown"}
    assert opp.KINDS["breakdown"].forms == ("put",)
    assert kinds(series(climb()), "falling") == set()
    gold = opp.fund_setups("GLD", series(climb()), market(series(climb()), "falling"))
    assert [o.kind for o in gold] == ["macro"]


def test_every_bearish_kind_is_a_put_and_nothing_shorts_shares() -> None:
    for kind in opp.KINDS.values():
        assert (kind.direction == "short") == (kind.forms == ("put",))


def test_moves_during_the_day_need_the_market_on_their_side() -> None:
    bars = series(climb())
    last = bars[-1].close
    up = opp.Quote(last * 1.05, last * 1.01, last * 1.051, last * 1.0, 1e6)
    assert [o.kind for o in opp.day_setups("X", bars, up, 0.4)] == ["day_run"]
    assert opp.day_setups("X", bars, up, -0.4) == []
    falling = series([200 - 0.4 * i for i in range(300)])
    last = falling[-1].close
    down = opp.Quote(last * 0.95, last * 0.99, last, last * 0.949, 1e6)
    assert [o.kind for o in opp.day_setups("X", falling, down, -0.8)] == ["day_drop"]
    assert opp.day_setups("X", falling, down, 0.8) == []


def test_stale_or_short_history_offers_nothing() -> None:
    bars = dip()
    assert opp.daily_setups("X", bars[:-1], market(bars)) == []
    assert opp.daily_setups("X", bars[-200:], market(bars)) == []


def test_later_prices_cannot_change_an_earlier_scan() -> None:
    bars = dip()
    before = opp.daily_setups("X", bars, market(bars))
    longer = [*bars, *series([1.0] * 50)]
    assert opp.daily_setups("X", longer[: len(bars)], market(bars)) == before


def test_one_crowded_kind_cannot_hide_the_rest() -> None:
    found = [opp.Opportunity(f"leader:L{i}", f"L{i}", "leader", i) for i in range(100)]
    found += [opp.Opportunity("dip:D", "D", "dip", 1), opp.Opportunity("steady:L99", "L99", "steady", 1)]
    out = opp.balance(found, 10)
    assert len(out) == 10 and "dip:D" in {o.id for o in out}
    assert len({o.symbol for o in out}) == 10


@pytest.mark.parametrize(("kind", "bars", "leaves"), [
    ("dip", series(climb()), True), ("dip", dip(), False),
    ("leader", series(climb()), False), ("leader", series(climb()[::-1]), True),
    ("steady", series(climb()[::-1]), True), ("macro", series(climb()[::-1]), True),
    ("breakdown", series(climb()), True), ("breakdown", series(climb()[::-1]), False),
    ("day_run", series(climb()[::-1]), False),
])
def test_each_kind_leaves_on_its_own_rule(kind: str, bars: list[DailyBar], leaves: bool) -> None:
    assert (opp.exit_rule(kind, bars) is not None) == leaves


# The agent's reply

DIP = opp.Opportunity("dip:AAPL", "AAPL", "dip", 5.0, {"rsi_2": 4.0})
LEAD = opp.Opportunity("leader:NVDA", "NVDA", "leader", 5.0)
OFFER = [(DIP, ["shares", "call"]), (LEAD, ["shares"])]
TRADE = OpenTrade("P1", "secret-id", "MSFT", "dip", "shares", "2 days", 1.0)


def reply(*picks: dict, **rest) -> dict:
    return {"market_view": "Calm.", "picks": list(picks), **rest}


def good(**change) -> dict:
    return {"id": "dip:AAPL", "form": "call", "hold": "3d", "conviction": 4, "reason": "Oversold.", **change}


def test_a_valid_reply_is_followed() -> None:
    c = read_reply(reply(good(), exits=[{"id": "P1", "reason": "Done."}]), OFFER, [TRADE], max_picks=4)
    assert [(p.opportunity.symbol, p.form, p.hold) for p in c.picks] == [("AAPL", "call", "3d")]
    assert [(t.symbol, why) for t, why in c.exits] == [("MSFT", "Done.")]
    assert c.problem is None and not c.dropped


@pytest.mark.parametrize(("change", "why"), [
    ({"id": "dip:TSLA"}, "not offered"), ({"form": "put"}, "form not allowed"),
    ({"form": None}, "form not allowed"), ({"reason": ""}, "no reason"),
])
def test_a_pick_that_breaks_a_rule_is_dropped(change: dict, why: str) -> None:
    c = read_reply(reply(good(**change)), OFFER, [], max_picks=4)
    assert c.picks == () and why in c.dropped[0]


@pytest.mark.parametrize("data", [None, [], "BUY", {}, {"picks": "all"}, {"market_view": "x"}])
def test_an_unreadable_reply_opens_nothing(data: object) -> None:
    c = read_reply(data, OFFER, [TRADE], max_picks=4)
    assert c.picks == () and c.exits == () and c.problem


def test_the_reply_cannot_set_anything_but_the_choice() -> None:
    c = read_reply(reply(good(qty=9999, stop=1, symbol="GME", direction="short")), OFFER, [], max_picks=4)
    assert c.picks[0].opportunity == DIP


def test_repeats_and_extra_picks_are_dropped() -> None:
    c = read_reply(reply(good(), good(), good(id="leader:NVDA", form="shares")), OFFER, [], max_picks=1)
    assert len(c.picks) == 1 and len(c.dropped) == 2
    assert read_reply(reply(exits=[{"id": "P9", "reason": "x"}, {"id": "P1", "reason": ""}]),
                      OFFER, [TRADE], max_picks=4).exits == ()


@pytest.mark.parametrize(("text", "expected"), [
    ("20m", "20m"), ("1m", "5m"), ("3h", "180m"), ("9h", "1d"), ("3d", "3d"), ("2w", "10d"),
    ("2y", "20d"), ("forever", "5d"), (None, "5d"), ("0d", "5d"),
])
def test_a_hold_runs_from_minutes_to_the_kinds_limit(text: str | None, expected: str) -> None:
    assert parse_hold(text, DIP) == expected


def test_long_holds_and_timed_exits() -> None:
    assert parse_hold("2y", LEAD) == "504d"
    assert hold_until("504d", NOW) == (706, None)
    assert hold_until("20m", NOW) == (1, NOW + timedelta(minutes=20))


# Memory


def closes(*returns: float, start_days_ago: int = 60) -> list[Closed]:
    return [Closed("dip", "call", r, NOW - timedelta(days=start_days_ago) + timedelta(days=i))
            for i, r in enumerate(returns)]


def test_a_losing_kind_rests_then_gets_five_more_trades() -> None:
    losing = closes(*[-1.0] * 20, start_days_ago=25)
    assert resting(losing, NOW).keys() == {("dip", "call")}
    assert resting(losing[:19], NOW) == {}
    assert resting(closes(*[1.0] * 20, start_days_ago=25), NOW) == {}
    later = NOW + timedelta(days=40)
    assert resting(losing, later) == {}
    more = [replace(losing[-1], at=NOW + timedelta(days=30 + i)) for i in range(5)]
    assert resting([*losing, *more[:4]], later) == {}
    assert resting([*losing, *more], later).keys() == {("dip", "call")}


def test_the_record_says_when_it_is_too_thin() -> None:
    assert summary(closes(1.0, -1.0))[0]["note"] == "too few to judge"
    assert summary(closes(*[2.0] * 10))[0]["average_return_pct"] == 2.0
