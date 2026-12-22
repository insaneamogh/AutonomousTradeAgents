"""Fundamental analyst node — reads pre-computed fundamental features. Sonnet-tier.

Sonnet rather than Haiku because weighing quality against valuation is a
trade-off judgement, not a lookup.
"""

from __future__ import annotations

from trading_agents.llm import LLM, Model
from trading_agents.nodes._specialist import render_features, run_specialist
from trading_agents.prompts import FUNDAMENTAL_ANALYST
from trading_agents.state import CouncilState

FEATURES = (
    "quality_score",
    "business_quality_score",
    "earnings_power_score",
    "valuation_score",
    "growth_trajectory",
    "capital_efficiency",
    "shareholder_returns",
    "piotroski_f_score",
)


SEC_FEATURES = (
    "source",
    "form",
    "filed",
    "period_start",
    "period_end",
    "statement_days",
    "revenue_usd",
    "net_income_usd",
    "operating_cash_flow_usd",
    "free_cash_flow_usd",
    "net_margin_pct",
    "revenue_growth_yoy_pct",
    "net_income_growth_yoy_pct",
    "equity_usd",
    "return_on_equity_pct",
    "debt_to_equity",
    "shares_outstanding",
    "share_count_change_yoy_pct",
    "form4_filings_30d",
    "latest_form4_filed",
)


async def fundamental_analyst_node(state: CouncilState, llm: LLM) -> CouncilState:
    """Score the symbol's fundamentals 0-100 from ``context["fundamentals"]``."""
    facts = state.get("context", {}).get("fundamentals", {})
    sec = facts.get("source") == "sec_edgar"
    return await run_specialist(
        state,
        llm,
        name="fundamental",
        system=FUNDAMENTAL_ANALYST
        + (
            "\nSEC metrics cover the stated period. ROE is not annualized. "
            "Form 4 counts show filings only. Never infer buying or selling from counts."
            if sec
            else ""
        ),
        model=Model.SONNET,
        header=(
            f"Ticker: {state['symbol']}\n"
            f"Universe: {state.get('context', {}).get('universe', 'US')}\n\n"
            "Fundamental features:\n"
        ),
        body=render_features(
            facts, SEC_FEATURES if sec else FEATURES, label_width=30 if sec else 25
        ),
    )
