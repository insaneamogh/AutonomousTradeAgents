import httpx
import pytest

from engine.features.corporate_actions import AlpacaCorporateActionsProvider
from engine.features.provider import RealFeatureProvider


@pytest.fixture
def mock_alpaca(monkeypatch):
    client = httpx.AsyncClient

    def install(handler):
        monkeypatch.setattr(
            httpx, "AsyncClient",
            lambda **kwargs: client(transport=httpx.MockTransport(handler), **kwargs),
        )

    return install


@pytest.mark.asyncio
async def test_prefetch_caches_complete_symbol_results(mock_alpaca):
    calls = []

    def handle(request):
        calls.append(dict(request.url.params))
        assert request.url.params["symbols"] == "AAPL,MSFT"
        if "page_token" not in request.url.params:
            return httpx.Response(200, json={"corporate_actions": {}, "next_page_token": "p2"})
        return httpx.Response(200, json={
            "corporate_actions": {
                "cash_dividends": [{"symbol": "AAPL", "ex_date": "2027-01-10", "rate": 1}],
            },
        })

    mock_alpaca(handle)
    provider = AlpacaCorporateActionsProvider("batch-test", "secret")
    await provider.prefetch(["MSFT", "aapl", "AAPL"])

    assert [event.rate for event in await provider.fetch("AAPL")] == [1]
    assert await provider.fetch("MSFT") == []
    assert len(calls) == 2


@pytest.mark.asyncio
async def test_rate_limit_omits_events_and_cools_down_new_provider(mock_alpaca):
    calls = []

    def handle(request):
        calls.append(request)
        return httpx.Response(429, headers={"Retry-After": "90"})

    mock_alpaca(handle)
    provider = AlpacaCorporateActionsProvider("rate-limit-test", "secret")
    await provider.prefetch([f"SYM{i}" for i in range(101)])
    assert await provider.fetch("SYM1") is None
    same_key = AlpacaCorporateActionsProvider("rate-limit-test", "secret")
    features = RealFeatureProvider(bars=None, corporate_actions=same_key)
    assert await features._optional_blocks("AAPL", "short", 100) == {}
    assert len(calls) == 1
