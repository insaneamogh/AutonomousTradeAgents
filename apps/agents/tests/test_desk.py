"""The desk's scanner, its reading of the agent's reply, and its memory."""

from __future__ import annotations

import json
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta

import pytest

from engine.features.technicals import DailyBar
from trading_agents.desk import opportunities as opp
from trading_agents.desk.agent import (
    SYSTEM,
    OpenTrade,
    build_prompt,
    hold_until,
    parse_hold,
    read_reply,
)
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


def new_high() -> list[DailyBar]:
    bars = series(climb())
    last = bars[-1].close
    return [*bars, DailyBar(bars[-1].day + timedelta(days=1), last, last * 1.04, last, last * 1.03, 4e6)]


def test_a_new_high_needs_a_year_volume_and_a_live_market() -> None:
    bars = new_high()
    assert kinds(bars) == kinds(bars, "choppy") == {"high_year"}
    assert kinds(bars, "falling") == set()
    assert kinds([*bars[:-1], replace(bars[-1], volume=1.4e6)]) == set()
    earlier = replace(bars[60], high=bars[-1].close * 1.01)
    assert kinds([*bars[:60], earlier, *bars[61:]]) == set(), "a higher price within the year"


def test_a_gap_needs_to_hold_its_gain() -> None:
    bars = series(climb())
    peak = replace(bars[-40], high=bars[-1].close * 1.5)
    bars = [*bars[:-40], peak, *bars[-39:]]
    prev = bars[-1].close
    jump = DailyBar(bars[-1].day + timedelta(days=1), prev * 1.06, prev * 1.10, prev * 1.05, prev * 1.09, 4e6)
    assert kinds([*bars, jump]) == {"gap_run"}
    assert kinds([*bars, replace(jump, close=prev * 1.065)]) == set()
    assert kinds([*bars, replace(jump, open=prev * 1.2, high=prev * 1.3, close=prev * 1.29)]) == set()


def funds(symbol: str, bars: list[DailyBar], mode: opp.Mode) -> list[str]:
    return [o.kind for o in opp.fund_setups(symbol, bars, market(bars, mode))]


def fall(bars: list[DailyBar], drop: float) -> list[DailyBar]:
    bars = list(bars)
    for back, off in ((3, drop / 4), (2, drop / 2), (1, drop)):
        c = bars[-back].close - off
        bars[-back] = replace(bars[-back], open=c + 2, high=c + 2.2, low=c - 0.01, close=c)
    return bars


def jump(bars: list[DailyBar], rise: float) -> list[DailyBar]:
    bars = list(bars)
    for back, off in ((3, rise / 3), (2, rise / 1.5), (1, rise)):
        c = bars[-back].close + off
        bars[-back] = replace(bars[-back], open=c - 2, high=c + 0.01, low=c - 2.2, close=c)
    return bars


def test_a_fund_bounces_after_a_sharp_fall_in_any_market() -> None:
    up, down = series(climb()), series([200 - 0.4 * i for i in range(300)])
    assert funds("XLK", fall(up, 9), "rising") == funds("XLK", fall(up, 9), "falling") == ["bounce"]
    assert funds("XLK", up, "rising") == []
    assert funds("XLK", down, "falling") == ["bounce"], "a fall without a pause is washed out too"
    assert funds("AAPL", fall(up, 9), "rising") == [], "tested on funds, not on single stocks"
    assert funds("SPY", fall(up, 9), "rising") == [], "SPY holds the idle cash"


def test_only_a_us_fund_in_a_downtrend_is_faded() -> None:
    up, down = series(climb()), series([200 - 0.4 * i for i in range(300)])
    assert funds("KRE", jump(down, 9), "falling") == ["fade"]
    assert funds("EWZ", jump(down, 9), "falling") == [] and funds("KRE", jump(up, 9), "rising") == []


def test_macro_funds_need_an_uptrend() -> None:
    up, down = series(climb()), series([200 - 0.4 * i for i in range(300)])
    assert funds("GLD", up, "falling") == ["macro"] and funds("GLD", down, "rising") == []


def test_the_fade_is_the_only_short() -> None:
    assert [k for k, v in opp.KINDS.items() if v.direction == "short"] == ["fade"]


def test_today_can_be_judged_as_a_finished_day() -> None:
    bars = series(climb())
    last = bars[-1].close
    day = bars[-1].day + timedelta(days=1)
    now = opp.with_today(bars, opp.Quote(last * 0.95, last, last, last * 0.951, 1e6), day)
    assert len(now) == len(bars) + 1 and now[-1].close == now[-1].low == last * 0.95
    assert [o.kind for o in opp.fund_setups("XLK", now, opp.Market(day, "rising", 5.0, 12.0))] == ["bounce"]


def test_moves_during_the_day_need_the_market_on_their_side() -> None:
    bars = series(climb())
    last = bars[-1].close
    up = opp.Quote(last * 1.05, last * 1.01, last * 1.051, last * 1.0, 1e6)
    assert [o.kind for o in opp.day_setups("X", bars, up, 0.4)] == ["day_run"]
    assert opp.day_setups("X", bars, up, -0.4) == []


def test_stale_or_short_history_offers_nothing() -> None:
    bars = new_high()
    assert opp.daily_setups("X", bars, market(bars)) != []
    assert opp.daily_setups("X", bars[:-1], market(bars)) == []
    assert opp.daily_setups("X", bars[-200:], market(bars)) == []


def test_later_prices_cannot_change_an_earlier_scan() -> None:
    bars = new_high()
    before = opp.daily_setups("X", bars, market(bars))
    longer = [*bars, *series([1.0] * 50)]
    assert opp.daily_setups("X", longer[: len(bars)], market(bars)) == before


def test_one_crowded_kind_cannot_hide_the_rest() -> None:
    found = [opp.Opportunity(f"high_year:L{i}", f"L{i}", "high_year", i) for i in range(100)]
    found += [opp.Opportunity("gap_run:D", "D", "gap_run", 1), opp.Opportunity("macro:L99", "L99", "macro", 1)]
    out = opp.balance(found, 10)
    assert len(out) == 10 and "gap_run:D" in {o.id for o in out}
    assert len({o.symbol for o in out}) == 10


def test_setups_that_trail_spy_are_found_but_no_longer_offered() -> None:
    found = [opp.Opportunity("bounce:XLK", "XLK", "bounce", 99.0), opp.Opportunity("day_run:AXON", "AXON", "day_run", 3.0), opp.Opportunity("macro:GLD", "GLD", "macro", 1.0)]
    assert [o.id for o in opp.balance(found)] == ["macro:GLD"]


@pytest.mark.parametrize(("kind", "close", "entry", "leaves"), [
    ("high_year", 89.9, 100.0, True), ("high_year", 90.1, 100.0, False), ("high_year", 120.0, 100.0, False),
    ("fade", 106.1, 100.0, True), ("fade", 105.9, 100.0, False), ("fade", 80.0, 100.0, False),
    ("bounce", 91.9, 100.0, True), ("high_year", 50.0, 0.0, False), ("before", 1.0, 100.0, False),
])
def test_the_near_stop_is_judged_on_the_close(kind: str, close: float, entry: float, leaves: bool) -> None:
    assert (opp.closed_past_stop(kind, series([100.0, close]), entry) is not None) == leaves
    assert opp.closed_past_stop(kind, [], entry) is None


@pytest.mark.parametrize(("kind", "bars", "leaves"), [
    ("bounce", series(climb()), True), ("bounce", series(climb()[::-1]), False),
    ("high_year", series(climb()), False), ("high_year", series(climb()[::-1]), True),
    ("macro", series(climb()[::-1]), True), ("fade", series(climb()[::-1]), True),
    ("fade", series(climb()), False), ("day_run", series(climb()[::-1]), False),
])
def test_each_kind_leaves_on_its_own_rule(kind: str, bars: list[DailyBar], leaves: bool) -> None:
    assert (opp.exit_rule(kind, bars) is not None) == leaves


# The agent's reply

HIGH = opp.Opportunity("high_year:AAPL", "AAPL", "high_year", 5.0, {"volume_multiple": 4.0})
GOLD = opp.Opportunity("macro:GLD", "GLD", "macro", 5.0)
OFFER = [(HIGH, ["shares", "call"]), (GOLD, ["shares"])]
TRADE = OpenTrade("P1", "secret-id", "MSFT", "gap_run", "shares", "2 days", 1.0)


def reply(*picks: dict, **rest) -> dict:
    return {"market_view": "Calm.", "picks": list(picks), **rest}


def good(**change) -> dict:
    return {"id": "high_year:AAPL", "form": "call", "hold": "3d", "conviction": 4, "reason": "Oversold.", **change}


def test_a_valid_reply_is_followed() -> None:
    c = read_reply(reply(good(), exits=[{"id": "P1", "reason": "Done."}]), OFFER, [TRADE], max_picks=4)
    assert [(p.opportunity.symbol, p.form, p.hold) for p in c.picks] == [("AAPL", "call", "3d")]
    assert [(t.symbol, why) for t, why in c.exits] == [("MSFT", "Done.")]
    assert c.problem is None and not c.dropped


@pytest.mark.parametrize(("change", "why"), [
    ({"id": "high_year:TSLA"}, "not offered"), ({"form": "put"}, "form not allowed"),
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
    assert c.picks[0].opportunity == HIGH


def test_repeats_and_extra_picks_are_dropped() -> None:
    c = read_reply(reply(good(), good(), good(id="macro:GLD", form="shares")), OFFER, [], max_picks=1)
    assert len(c.picks) == 1 and len(c.dropped) == 2
    assert read_reply(reply(exits=[{"id": "P9", "reason": "x"}, {"id": "P1", "reason": ""}]),
                      OFFER, [TRADE], max_picks=4).exits == ()


@pytest.mark.parametrize(("text", "expected"), [
    ("20m", "20m"), ("1m", "5m"), ("3h", "180m"), ("9h", "1d"), ("3d", "3d"), ("2w", "10d"),
    ("2y", "60d"), ("forever", "20d"), (None, "20d"), ("0d", "20d"),
])
def test_a_hold_runs_from_minutes_to_the_kinds_limit(text: str | None, expected: str) -> None:
    assert parse_hold(text, HIGH) == expected


def test_long_holds_and_timed_exits() -> None:
    assert parse_hold("2y", GOLD) == "504d"
    assert parse_hold("2y", HIGH, "call") == "20d", "sold well before it expires"
    assert hold_until("504d", NOW) == (706, None)
    assert hold_until("20m", NOW) == (1, NOW + timedelta(minutes=20))


# Memory


def closes(*returns: float, start_days_ago: int = 60) -> list[Closed]:
    return [Closed("high_year", "call", r, NOW - timedelta(days=start_days_ago) + timedelta(days=i))
            for i, r in enumerate(returns)]


def test_a_losing_kind_rests_then_gets_five_more_trades() -> None:
    losing = closes(*[-1.0] * 20, start_days_ago=25)
    assert resting(losing, NOW).keys() == {("high_year", "call")}
    assert resting(losing[:19], NOW) == {}
    assert resting(closes(*[1.0] * 20, start_days_ago=25), NOW) == {}
    later = NOW + timedelta(days=40)
    assert resting(losing, later) == {}
    more = [replace(losing[-1], at=NOW + timedelta(days=30 + i)) for i in range(5)]
    assert resting([*losing, *more[:4]], later) == {}
    assert resting([*losing, *more], later).keys() == {("high_year", "call")}


def test_the_record_says_when_it_is_too_thin() -> None:
    assert summary(closes(1.0, -1.0))[0]["note"] == "too few to judge"
    assert summary(closes(*[2.0] * 10))[0]["average_return_pct"] == 2.0


def test_the_agent_sees_the_plan_of_each_trade_and_what_it_turned_down() -> None:
    """2026-12-22: it ended a four-session trade after five hours, not knowing the plan,
    and took a trade it had turned down an hour earlier."""
    text = build_prompt(
        market=opp.Market(NOW.date(), "choppy", 0.0, 20.0), minutes_left=60, offered=OFFER,
        open_trades=[replace(TRADE, planned="4 sessions")], record=[], news={}, room={},
        passed={"macro:GLD": "Too similar to P1.", "fade:XLK": "Not offered now."})
    facts = json.loads(text.split("\n<news>")[0])
    assert facts["open_trades"][0]["planned_hold"] == "4 sessions"
    assert [o.get("passed_earlier") for o in facts["opportunities"]] == [None, "Too similar to P1."]
    assert "planned_hold" in SYSTEM and "passed_earlier" in SYSTEM
