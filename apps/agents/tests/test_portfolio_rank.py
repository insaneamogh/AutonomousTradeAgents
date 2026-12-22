import pytest

from trading_agents.jobs.daily_cron import _with_scan_context
from trading_agents.jobs.shadow_rank import shadow_ranks
from trading_agents.strategies.portfolio_rank import Candidate, Outcome, rank_candidates


def test_direction_history_is_scoped_and_shrunk():
    long = Candidate("AAA", "momentum", "long", .9, .7)
    short = Candidate("BBB", "momentum", "short", .9, .7)
    history = [Outcome("momentum", "short", 100), Outcome("breakout", "long", -10)]
    first, second = rank_candidates([long, short], history, [], 100)
    assert first.candidate == short and first.samples == 1
    assert first.history_adjustment == pytest.approx(.1 / 21)
    assert second.score == .7 and not second.samples


def test_gross_sector_does_not_net_shorts_or_double_count_symbols():
    tech = Candidate("AAA", "momentum", "long", 1., .9, "tech")
    free = Candidate("BBB", "momentum", "long", .8, .8)
    holdings = [
        {"symbol": "AAA", "sector": "tech", "market_value": 10},
        {"symbol": "CCC", "sector": "tech", "market_value": -10},
        {"symbol": "DDD", "sector": "other", "market_value": 50},
    ]
    first, second = rank_candidates([tech, free], [], holdings, 100)
    assert first.candidate == free and first.exposure_penalty == 0
    assert second.exposure_penalty == .2
    with pytest.raises(ValueError):
        rank_candidates([tech], [], holdings, 0)


async def test_live_and_unverified_accounts_cannot_read_rank_history():
    for account in ({"broker": "alpaca", "is_paper": False}, {"broker": "alpaca", "is_paper": True}):
        assert await shadow_ranks("unverified", account, [Candidate("A", "trend", "long", 1, 1)]) == {}


async def test_rank_context_is_copied_per_symbol():
    features = {"feature_source": "alpaca"}
    provider = _with_scan_context(lambda *_: features, {}, {"A": {"rank": 2}})
    assert (await provider("A"))["shadow_rank"] == {"rank": 2}
    assert "shadow_rank" not in await provider("B")
    assert "shadow_rank" not in features
