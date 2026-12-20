"""Bulk watchlist edits through the API, with simulated market discovery."""

import pytest
from e2e_harness import FIXTURE_USER, api_client, seed_account

from app.services.council import scheduler
from trading_agents.jobs import universe_refresh
from trading_agents.jobs.daily_cron import DEFAULT_WATCHLIST

pytestmark = [pytest.mark.e2e, pytest.mark.usefixtures("e2e_db")]


async def test_remove_all_is_persistent_and_defaults_are_explicit(monkeypatch):
    await seed_account()

    async def screen(**kwargs):
        return universe_refresh.UniverseScreen(
            equity=[f"A{i}" for i in range(40)], options=[], eligible_count=40, examined_count=40
        )

    async def tradable(symbol):
        pass

    monkeypatch.setattr(universe_refresh, "screen_universe", screen)
    monkeypatch.setattr(scheduler, "_cron_user", lambda: FIXTURE_USER)
    monkeypatch.setattr("app.routers.watchlist.assert_tradable", tradable)

    async def refresh():
        await universe_refresh.refresh_watchlist(FIXTURE_USER, api_key="sim", secret_key="sim")

    path = "/api/v1/watchlist"
    async with api_client() as api:
        await refresh()
        assert len((await api.get(path)).json()) == 40
        added = await api.post(path, json={"symbol": "TSLA"})
        assert added.status_code == 201
        assert added.json()["source"] == "manual"
        assert (await api.delete(path)).status_code == 204
        await refresh()
        assert (await api.get(path)).json() == []
        assert await scheduler._watchlist_with_instruments() == ([], {})
        assert (await api.post(path + "/defaults")).status_code == 204
        assert {row["symbol"] for row in (await api.get(path)).json()} == set(DEFAULT_WATCHLIST)
        await refresh()
        assert len((await api.get(path)).json()) == 50
