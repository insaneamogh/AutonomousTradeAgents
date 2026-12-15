"""Snapshot completeness for Alpaca decisions, independent of strategy conviction."""

from math import isfinite
from typing import Any


def evidence(context: dict[str, Any]) -> dict[str, Any] | None:
    if context.get("feature_source") != "alpaca":
        return None

    def number(v: Any) -> bool:
        return type(v) in (int, float) and isfinite(v)

    def positive(v: Any) -> bool:
        return number(v) and v > 0

    def block(name: str) -> dict[str, Any]:
        value = context.get(name)
        return value if isinstance(value, dict) else {}

    fundamentals = block("fundamentals")
    options = block("options_context")
    checks = {
        "Daily price": bool(context.get("price_day")) and positive(context.get("last_price")),
        "Account equity": context.get("portfolio_equity_source") == "account"
        and positive(context.get("portfolio_equity")),
        "Volatility": positive(block("technicals").get("atr_14")),
        "Momentum": number(block("quant").get("ret_21d_pct")),
        "Spread": number(block("liquidity").get("spread_bps")),
        "News coverage": number(block("news").get("headline_count_48h")),
        "Corporate actions": isinstance(block("events").get("upcoming"), (list, tuple)),
        "Next earnings": number(options.get("days_to_earnings")),
        "Financials": any(
            number(fundamentals.get(k))
            for k in ("revenue_usd", "net_income_usd", "operating_cash_flow_usd")
        ),
        "Macro": any(
            number(block("macro").get(k))
            for k in ("ten_year_yield_pct", "fed_funds_pct", "vix_level", "unemployment_pct")
        ),
    }
    return {
        "available": [name for name, ok in checks.items() if ok],
        "missing": [name for name, ok in checks.items() if not ok],
        "feed": context.get("stock_feed"),
        "filingDate": fundamentals.get("filed"),
        "form4Count": fundamentals.get("form4_filings_30d"),
        "earningsDate": options.get("next_earnings_date"),
    }
