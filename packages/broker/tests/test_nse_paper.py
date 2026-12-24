"""The no-broker Indian price feed. No network."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import httpx
import pytest

from broker import nse_paper
from broker.india import IndiaBrokerError
from broker.nse_paper import NsePaperData


def _chart(**meta: object) -> dict:
    return {"chart": {"result": [{"meta": {"currency": "INR", **meta}}]}}


def feed(handler) -> NsePaperData:
    nse_paper.reset_stock_list_for_tests()
    return NsePaperData(transport=httpx.MockTransport(handler))


async def test_symbols_reach_the_feed_under_its_own_names() -> None:
    asked = []

    def answer(request: httpx.Request) -> httpx.Response:
        asked.append(request.url.raw_path.decode().split("?")[0].rsplit("/", 1)[1])
        return httpx.Response(200, json=_chart(regularMarketPrice=100, regularMarketTime=1_800_000_000))

    got = await feed(answer).quotes(["NSE:M&M", "NSE:NIFTY 50", "BSE:TCS", "infy", "NSE:M&M"])
    assert sorted(asked) == ["%5ENSEI", "INFY.NS", "M%26M.NS", "TCS.BO"]
    assert set(got) == {"NSE:M&M", "NSE:NIFTY 50", "BSE:TCS", "NSE:INFY"}
    q = got["NSE:M&M"]
    assert q["depth"]["buy"][0]["price"] == 99.95 and q["depth"]["sell"][0]["price"] == 100.05
    assert q["as_of"] == datetime.fromtimestamp(1_800_000_000, UTC)


@pytest.mark.parametrize("reply", [
    httpx.Response(404), httpx.Response(200, json=_chart(regularMarketPrice=0, regularMarketTime=1)),
    httpx.Response(200, json=_chart(regularMarketPrice=5)),
    httpx.Response(200, json=_chart(regularMarketPrice=5, regularMarketTime=1, currency="USD"))])
async def test_a_stock_without_a_usable_rupee_price_is_left_out(reply) -> None:
    assert await feed(lambda _r: reply).quotes(["NSE:NOPE"]) == {}


async def test_a_broken_feed_is_an_error_not_an_empty_answer() -> None:
    for reply in (httpx.Response(500), httpx.Response(200, text="<html>")):
        with pytest.raises(IndiaBrokerError):
            await feed(lambda _r, reply=reply: reply).quotes(["NSE:TCS"])
        with pytest.raises(IndiaBrokerError):
            await feed(lambda _r, reply=reply: reply).instruments("NSE")


async def test_holidays_are_dropped_from_the_candles() -> None:
    body = {"chart": {"result": [{"timestamp": [100, 200, 300], "indicators": {"quote": [{
        "open": [1, None, 3], "high": [2, None, 4], "low": [1, None, 3], "close": [2, None, 4],
        "volume": [10, None, None]}]}}]}}
    end = datetime.now(UTC)
    rows = await feed(lambda _r: httpx.Response(200, json=body)).historical_daily(
        "NSE:TCS", start=end - timedelta(days=30), end=end)
    assert [(r[4], r[5]) for r in rows] == [(2.0, 10.0), (4.0, 0.0)]


def test_there_is_no_way_to_send_an_order() -> None:
    assert not [m for m in dir(NsePaperData) if "order" in m.lower()]
