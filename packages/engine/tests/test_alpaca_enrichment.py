"""Offline checks for scoped broker data, market feeds and event evidence."""

import warnings
from datetime import UTC, date, datetime
from types import SimpleNamespace
from unittest.mock import Mock

import httpx
import pytest

from engine.features import macro
from engine.features.bars import AlpacaDailyBarsProvider, AlpacaIntradayBarsProvider
from engine.features.earnings import FinnhubEarningsCalendar, earnings_evidence
from engine.features.microstructure import AlpacaSnapshotProvider
from engine.features.provider import MinimalOptionsContextProvider, RealFeatureProvider
from engine.prices.alpaca import AlpacaPriceProvider

with warnings.catch_warnings():
    warnings.filterwarnings("ignore", message="websockets.legacy is deprecated", category=DeprecationWarning)
    from alpaca.data.enums import Adjustment, DataFeed

    from broker.alpaca import AlpacaBroker


@pytest.mark.asyncio
@pytest.mark.parametrize("feed, expected", [("SIP", DataFeed.SIP), ("bad", DataFeed.IEX)])
async def test_consistent_feed_and_split_adjustment(monkeypatch, feed, expected):
    monkeypatch.setenv("ALPACA_STOCK_FEED", feed)
    client = Mock()
    client.get_stock_bars.return_value = SimpleNamespace(data={})
    client.get_stock_snapshot.return_value = {}
    daily = AlpacaDailyBarsProvider("", "", client=client)
    await daily.daily_bars("AAPL")
    await daily.prefetch_daily_bars(["NVDA"])
    await AlpacaIntradayBarsProvider("", "", client=client).intraday_bars(["MSFT"])
    await AlpacaPriceProvider("", "", client=client).daily_closes(
        "AAPL", date.today(), date.today()
    )
    await AlpacaSnapshotProvider("", "", client=client).liquidity("META")
    requests = [call.args[0] for call in client.get_stock_bars.call_args_list]
    assert len(requests) == 4
    assert all(r.feed == expected for r in requests)
    assert all(r.adjustment == Adjustment.SPLIT for r in requests[:2])
    assert client.get_stock_snapshot.call_args.args[0].feed == expected


@pytest.mark.asyncio
async def test_oauth_reads_bound_to_verified_account(monkeypatch):
    account = AlpacaBroker(oauth_token="oauth-fixture")
    provider = RealFeatureProvider(bars=None, execution_account={"connection_id": "fixture-1"})
    provider.bind_alpaca_account(account, shared_data=False)
    monkeypatch.setattr(
        account.news_client, "get_news", lambda req: SimpleNamespace(data={"news": []})
    )
    monkeypatch.setattr(account.stock_data_client, "get_stock_snapshot", lambda req: {})
    monkeypatch.setattr(
        account._client,
        "get",
        lambda path: {
            "symbol": "MSFT",
            "exchange": "TXSE",
            "shortable": True,
            "easy_to_borrow": False,
            "tradable": True,
        },
    )
    client = httpx.AsyncClient

    def actions(req):
        assert req.headers["Authorization"] == "Bearer oauth-fixture"
        assert "APCA-API-KEY-ID" not in req.headers
        assert req.url.params["symbols"] == "MSFT"
        return httpx.Response(200, json={"corporate_actions": {}})

    monkeypatch.setattr(
        httpx, "AsyncClient", lambda **kw: client(transport=httpx.MockTransport(actions), **kw)
    )
    evidence = await provider._optional_blocks("MSFT", "short", 90)
    assert evidence["news"]["headline_count_48h"] == 0
    assert evidence["asset"]["shortable"] is True and not evidence["asset"]["easy_to_borrow"]
    assert not evidence["events"]["split_in_horizon"]
    assert not evidence["liquidity"]["quote_trusted"]
    assert "oauth-fixture" not in str(evidence)
    with pytest.raises(ValueError):
        next(account.corporate_actions_auth.auth_flow(httpx.Request("GET", "https://example.org/")))


@pytest.mark.asyncio
async def test_no_credential_fallback_or_fabricated_news(monkeypatch, caplog):
    account = AlpacaBroker(oauth_token="token-test")
    provider = RealFeatureProvider(bars=None)
    provider.bind_alpaca_account(account, shared_data=False)
    monkeypatch.setattr(account.news_client, "get_news", Mock(side_effect=ValueError("token-test")))
    assert await provider.news.fetch("MSFT") is None
    assert "token-test" not in caplog.text
    # A failed fetch is flagged; "no headlines" is not.
    assert (await provider._optional_blocks("MSFT", "long", 90))["news_unavailable"] is True
    monkeypatch.setattr(account.news_client, "get_news", lambda req: SimpleNamespace(data={"news": []}))
    provider.news._cache.clear()
    assert "news_unavailable" not in await provider._optional_blocks("MSFT", "long", 90)
    provider.bind_alpaca_account(SimpleNamespace(), shared_data=False)
    assert await provider._optional_blocks("MSFT", "long", 90) == {}


def test_earnings_surprise_never_uses_future_or_today():
    rows = [
        {"date": "2026-12-12", "symbol": "AMD", "epsActual": -1, "epsEstimate": -2},
        {"date": "2026-12-13", "symbol": "MSFT", "epsActual": 1, "epsEstimate": 3},
        {"date": "2026-12-15", "symbol": "AMD", "epsActual": 5, "epsEstimate": 4, "hour": "amc"},
    ]
    details = earnings_evidence({"earningsCalendar": rows}, "AMD", date(2026, 12, 15))
    assert details["days_to_earnings"] == 0
    assert details["earnings_hour"] == "amc"
    assert details["eps_surprise_pct"] == 50
    rows[0]["epsEstimate"] = 0
    assert (
        earnings_evidence({"earningsCalendar": rows}, "AMD", date(2026, 12, 15))["eps_surprise_pct"]
        is None
    )


@pytest.mark.asyncio
async def test_real_earnings_event_visible_without_corporate_actions(monkeypatch):
    provider = RealFeatureProvider(
        bars=None, options_context=MinimalOptionsContextProvider(FinnhubEarningsCalendar("fixture"))
    )
    today = datetime.now(UTC).date().isoformat()

    async def fake_get(self, url, **kwargs):
        return httpx.Response(
            200,
            request=httpx.Request("GET", url),
            json={"earningsCalendar": [{"date": today, "symbol": "MSFT", "hour": "bmo"}]},
        )

    monkeypatch.setattr(httpx.AsyncClient, "get", fake_get)
    evidence = await provider._optional_blocks("MSFT", "short", 90)
    assert evidence["events"]["earnings_in_horizon"]
    assert evidence["events"]["earnings_date_known"]
    assert "split_in_horizon" not in evidence["events"]


@pytest.mark.asyncio
async def test_extended_macro_and_missing_month(monkeypatch):
    macro.reset_fred_cache()
    cpi = [{"date": f"2026-{m:02}-01", "value": 105} for m in range(12, 0, -1)]
    cpi.append({"date": "2025-12-01", "value": 100})

    async def fake_get(self, url, params):
        series = params["series_id"]
        return httpx.Response(
            200,
            request=httpx.Request("GET", url),
            json={
                "observations": cpi
                if series == "CPIAUCNS"
                else [{"value": "-0.3" if series == "T10Y2Y" else "4"}]
            },
        )

    monkeypatch.setattr(httpx.AsyncClient, "get", fake_get)
    try:
        out = await macro.compute_macro(fred_api_key="fixture", symbol_bars=[], spy_bars=[])
        assert out["fed_funds_pct"] == out["unemployment_pct"] == 4
        assert out["yield_curve_10y_2y_pct"] == -0.3
        assert out["cpi_yoy_pct"] == 5
        macro.reset_fred_cache()
        del cpi[2]
        out = await macro.compute_macro(fred_api_key="fixture", symbol_bars=[], spy_bars=[])
        assert "cpi_yoy_pct" not in out
    finally:
        macro.reset_fred_cache()
