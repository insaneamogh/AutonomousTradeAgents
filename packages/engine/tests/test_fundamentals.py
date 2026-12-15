"""Offline SEC Companyfacts fixtures with annual, amended and incomplete documents."""

import asyncio
from datetime import date
from unittest.mock import AsyncMock

import httpx

from engine.features.fundamentals import (
    EdgarFundamentals,
    company_fundamentals,
    form4_activity,
    fundamentals_from_env,
    skip_filings,
)
from engine.features.provider import feature_provider_from_env

AS_OF = date(2025, 2, 2)
ID = "0000123456-25-000001"


def _facts():
    def item(value, year=2024, *, instant=False, **extras):
        return {
            "form": "10-K",
            "filed": "2025-02-01",
            "accn": ID,
            "val": value,
            "end": f"{year}-12-31",
            **({} if instant else {"start": f"{year}-01-01"}),
            **extras,
        }

    facts = {
        "Revenues": [item(125), item(100, 2023)],
        "NetIncomeLoss": [item(25), item(20, 2023)],
        "StockholdersEquity": [item(150, instant=True), item(100, 2023, instant=True)],
        "NetCashProvidedByUsedInOperatingActivities": [item(45)],
        "PaymentsToAcquirePropertyPlantAndEquipment": [item(10)],
        "DebtCurrent": [item(15, instant=True)],
        "LongTermDebtNoncurrent": [item(45, instant=True)],
        "CommonStockSharesOutstanding": [item(90, instant=True), item(100, 2023, instant=True)],
    }
    return {
        "cik": 123456,
        "facts": {
            "us-gaap": {
                name: {
                    "units": {"shares" if name == "CommonStockSharesOutstanding" else "USD": rows}
                }
                for name, rows in facts.items()
            }
        },
    }


def test_ratios_are_filing_aligned_and_point_in_time():
    payload = _facts()
    assert company_fundamentals(payload, date(2025, 2, 1)) is None
    assert company_fundamentals(payload, date(2025, 10, 1)) is None
    gaap = payload["facts"]["us-gaap"]
    for tag in ("Revenues", "NetIncomeLoss"):
        rows = gaap[tag]["units"]["USD"]
        rows.append(
            {**rows[0], "filed": "2025-02-09", "form": "10-K/A", "accn": ID[:-1] + "2", "val": 5}
        )
    result = company_fundamentals(payload, AS_OF)
    assert result and result["accession"] == ID
    assert result["revenue_growth_yoy_pct"] == result["net_income_growth_yoy_pct"] == 25
    assert result["net_margin_pct"] == result["return_on_equity_pct"] == 20
    assert result["share_count_change_yoy_pct"] == -10
    assert result["free_cash_flow_usd"] == 35
    assert result["debt_to_equity"] == 0.4
    updated = company_fundamentals(payload, date(2025, 2, 10))
    assert updated and updated["revenue_usd"] == 5
    assert "free_cash_flow_usd" not in updated


def test_partial_data_omits_unusable_comparisons():
    payload = _facts()
    gaap = payload["facts"]["us-gaap"]
    del gaap["DebtCurrent"]
    gaap["NetIncomeLoss"]["units"]["USD"][1]["val"] = -20
    gaap["Revenues"]["units"]["USD"][1]["start"] = "2023-10-01"
    result = company_fundamentals(payload, AS_OF)
    assert result and "debt_to_equity" not in result
    assert "revenue_growth_yoy_pct" not in result and "net_income_growth_yoy_pct" not in result
    gaap["Revenues"]["units"]["USD"][0]["val"] = float("nan")
    assert company_fundamentals(payload, AS_OF) is None


def test_filing_count_excludes_later_events_and_amendments():
    payload = {
        "filings": {
            "recent": {
                "form": ["4", "4/A", "4", "10-K"],
                "filingDate": ["2025-02-02", "2025-01-20", "2025-01-18", "2024-10-01"],
            }
        }
    }
    assert form4_activity(payload, AS_OF) == {
        "form4_filings_30d": 1,
        "latest_form4_filed": "2025-01-18",
    }
    assert form4_activity({}, AS_OF) == {}


def test_contact_required_and_factory_shared(monkeypatch):
    monkeypatch.setenv("SEC_USER_AGENT", "Morrow")
    assert fundamentals_from_env() is None
    monkeypatch.setenv("SEC_USER_AGENT", "Morrow Operations test@example.org")
    provider = feature_provider_from_env(alpaca_data_client=object())
    assert provider and provider.fundamentals is fundamentals_from_env() is not None


async def test_cache_and_screening(monkeypatch):
    service = EdgarFundamentals("Morrow test@example.org")
    fetch = AsyncMock(side_effect=[{"0": {"ticker": "BRK-B", "cik_str": 123456}}, _facts()])
    monkeypatch.setattr(service, "_get", fetch)
    with skip_filings():
        assert await service.fetch_as_of("BRK.B", AS_OF) is None
    assert fetch.await_count == 0
    one, two = await asyncio.gather(*(service.fetch_as_of("BRK.B", AS_OF) for _ in range(2)))
    assert one and one == two and one is not two
    assert fetch.await_count == 2
    assert fetch.await_args.args[0].endswith("CIK0000123456.json")


async def test_rate_limit_stops_later_requests(monkeypatch):
    service = EdgarFundamentals("Morrow test@example.org")
    fetch = AsyncMock(
        return_value=httpx.Response(429, request=httpx.Request("GET", "https://www.sec.gov/"))
    )
    monkeypatch.setattr(httpx.AsyncClient, "get", fetch)
    assert await service.fetch_as_of("AAPL", AS_OF) is None
    assert await service.fetch_as_of("MSFT", AS_OF) is None
    assert fetch.await_count == 1
