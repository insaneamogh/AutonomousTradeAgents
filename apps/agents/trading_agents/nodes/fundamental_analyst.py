"""Fundamental analyst node — reads pre-computed fundamental features. Sonnet-tier.

Sonnet rather than Haiku because weighing quality against valuation is a
trade-off judgement, not a lookup.
"""

from __future__ import annotations

from trading_agents.llm import LLM, Model
from trading_agents.nodes._specialist import render_features, run_specialist
from trading_agents.prompts import FUNDAMENTAL_ANALYST
from trading_agents.state import CouncilState

# The research rubric scores business quality. A hybrid entry needs support
# for a particular trade, which can point in the opposite direction.
_ENTRY_BRIEF = """You are the Fundamental Analyst on a quantitative trading desk.
Assess profitability, cash generation, revenue and earnings growth together.
Strong fundamentals support a long and oppose a short. Deterioration supports
a short and opposes a long. Score clear support 65-100, mixed evidence near 50,
and contradiction 0-35. Missing data is not evidence of weakness. Do not infer
acceleration from a single growth rate, or valuation from profitability alone.
Treat filing dates and statement periods as limits on what is known."""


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
        system=(_ENTRY_BRIEF if state.get("council_mode") == "hybrid" else FUNDAMENTAL_ANALYST)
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
