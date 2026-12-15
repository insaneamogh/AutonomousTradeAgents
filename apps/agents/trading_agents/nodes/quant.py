"""Deterministic equity drafting and conditional hybrid review."""

from __future__ import annotations

import json
import logging
import math
from collections import OrderedDict
from time import monotonic
from typing import Any, Literal

from engine.risk.markets import market_of
from trading_agents.budget import BudgetBlocked
from trading_agents.llm import LLM, Model
from trading_agents.mode import hosted
from trading_agents.nodes.drafter import draft_equity_proposal
from trading_agents.state import CouncilState
from trading_agents.strategies.fit import MIN_FIT_TO_TRADE

logger = logging.getLogger("agents.node.quant")

_HYBRID_FIT_BAND = 0.05
_HYBRID_COMPONENT_SPREAD = 0.55
_REVIEW_CACHE_TTL_SECONDS = 300.0
_REVIEW_CACHE_MAX_ENTRIES = 256
_review_cache: OrderedDict[tuple[str, str], tuple[float, dict[str, str]]] = OrderedDict()

_REVIEW_PROMPT = """
You are the proposal drafter reviewing a deterministic equity proposal. Use
only the supplied strategy checks, reported financial metrics, macro indicators,
earnings timing and news coverage statistics. Missing data is unknown.
Do not infer causation or predict an earnings result.
Coverage alone does not identify the direction or content of a news event. Explain the strongest supporting evidence
and strongest objection to the specified direction. Say when evidence is
absent. Return JSON only with verdict ("AGREE" or "HOLD"), bull_case,
bear_case and rationale as strings. AGREE keeps the entire proposal as
given. HOLD declines it. You cannot change the direction, price, size,
exit plan or confidence. If the evidence is insufficient, HOLD.
""".strip()


def _positive_number(value: object) -> float | None:
    if isinstance(value, bool) or not isinstance(value, int | float):
        return None
    number = float(value)
    return number if math.isfinite(number) and number > 0 else None


def quant_hold_reason(state: CouncilState) -> str | None:
    """Check provenance and inputs before a quant or hybrid proposal."""
    context = state.get("context") or {}
    if state.get("instrument_preference") == "option" or state.get("instrument") == "option":
        return "Options are unsupported in this council mode."
    if market_of(state["symbol"]) != "US":
        return "This council mode supports Alpaca US equities."
    if context.get("feature_source") != "alpaca":
        return "Alpaca market features are unavailable."
    if context.get("portfolio_equity_source") != "account":
        return "Broker account equity is unavailable."
    paused_until = (context.get("strategy_pauses") or {}).get(state.get("selected_strategy"))
    if paused_until:
        return f"Strategy paused through {paused_until} after two losing ten-trade samples."
    if context.get("execution_account"):
        from datetime import UTC, date, datetime, timedelta
        from zoneinfo import ZoneInfo

        from engine.features.market_calendar import is_us_trading_day

        today = datetime.now(UTC).astimezone(ZoneInfo("America/New_York")).date()
        previous = today - timedelta(days=1)
        while not is_us_trading_day(previous):
            previous -= timedelta(days=1)
        try:
            as_of = date.fromisoformat(context.get("price_day") or "")
        except (ValueError, TypeError):
            return "No verified daily bar date."
        if not previous <= as_of <= today:
            return "Daily market data is stale or incorrectly dated."
    technicals = context.get("technicals")
    atr = technicals.get("atr_14") if isinstance(technicals, dict) else None
    if _positive_number(context.get("portfolio_equity")) is None:
        return "Positive broker account equity is required."
    if _positive_number(context.get("last_price")) is None or _positive_number(atr) is None:
        return "A positive market price and ATR are required."
    return None


def _hold(
    state: CouncilState, reason: str, *, hybrid_review: dict[str, Any] | None = None,
) -> CouncilState:
    if hybrid_review is not None:
        state = {**state, "hybrid_review": hybrid_review}
    return {
        **state,
        "proposal": None,
        "final_action": "HOLD",
        "drafter_rationale": reason,
    }


async def quant_drafter_node(state: CouncilState) -> CouncilState:
    reason = quant_hold_reason(state)
    if reason:
        return _hold(state, reason)
    strategy = state.get("selected_strategy")
    direction = state.get("selected_direction")
    if not strategy or direction not in ("long", "short"):
        return _hold(state, "No direction-qualified strategy.")
    context = state["context"]
    confidence = state.get("selector_confidence", 0.0)
    verdict: Literal["BUY", "SELL"] = "SELL" if direction == "short" else "BUY"
    winner = (state.get("strategy_fit") or {}).get("winner") or {}
    drafted = draft_equity_proposal(
        state,
        {"rationale": winner.get("summary") or state.get("selector_rationale", "")},
        strategy_id=strategy, direction=direction, verdict=verdict,
        confidence=confidence,
        last_price=float(context["last_price"]),
        equity=float(context["portfolio_equity"]),
        atr_14=float(context["technicals"]["atr_14"]),
    )
    proposal = drafted.get("proposal")
    if proposal:
        stop, target, entry = proposal["stop_loss"], proposal["target_price"], context["last_price"]
        valid = 0 < target < entry < stop if direction == "short" else 0 < stop < entry < target
        if not valid or not math.isfinite(stop) or not math.isfinite(target):
            return _hold(state, "ATR could not produce a valid stop and target.")
    return drafted


def _news_evidence(state: CouncilState) -> dict[str, bool | int]:
    news = (state.get("context") or {}).get("news")
    if not isinstance(news, dict):
        return {}
    evidence: dict[str, bool | int] = {}
    for key in ("headline_count_48h", "headline_count_7d", "distinct_sources_7d"):
        count = news.get(key)
        if type(count) is int and count >= 0:
            evidence[key] = count
    for key in ("coverage_burst", "counts_truncated"):
        flag = news.get(key)
        if isinstance(flag, bool):
            evidence[key] = flag
    return evidence


def hybrid_review_reason(state: CouncilState) -> str | None:
    if state.get("council_mode") != "hybrid" or not state.get("proposal"):
        return None
    events = (state.get("context") or {}).get("events") or {}
    if events.get("earnings_in_horizon") is True:
        return "earnings_in_horizon"
    news = _news_evidence(state)
    if news.get("coverage_burst") is True and news.get("counts_truncated") is not True:
        return "news_coverage_burst"
    if hosted():
        return None
    if state.get("selector_confidence", 0.0) <= MIN_FIT_TO_TRADE + _HYBRID_FIT_BAND:
        return "near_strategy_fit_floor"
    winner = (state.get("strategy_fit") or {}).get("winner") or {}
    scores = [
        c["score"] for c in winner.get("components", [])
        if c.get("directional") and c.get("value") is not None
    ]
    if scores and max(scores) - min(scores) >= _HYBRID_COMPONENT_SPREAD:
        return "mixed_directional_evidence"
    return None


def _extra_evidence(context: dict[str, Any]) -> dict[str, Any]:
    # Include only measured scalars. Never send account data, credentials or external text.
    result: dict[str, Any] = {}
    for block, names in {
        "fundamentals": ("revenue_growth_yoy_pct", "net_income_growth_yoy_pct",
                         "net_margin_pct", "debt_to_equity", "return_on_equity_pct",
                         "free_cash_flow_usd", "share_count_change_yoy_pct"),
        "macro": ("vix_level", "ten_year_yield_pct", "ten_year_change_63d_bp",
                  "fed_funds_pct", "yield_curve_10y_2y_pct", "unemployment_pct", "cpi_yoy_pct"),
        "options_context": ("days_to_earnings",),
        "events": ("days_to_earnings", "eps_surprise_pct"),
        "liquidity": ("spread_bps",),
    }.items():
        data = context.get(block)
        if isinstance(data, dict):
            metrics = {k: data[k] for k in names
                       if type(data.get(k)) in (float, int) and math.isfinite(data[k])}
            if metrics:
                result[block] = metrics
    return result


async def hybrid_review_node(state: CouncilState, llm: LLM | None) -> CouncilState:
    reason = hybrid_review_reason(state)
    if reason is None:
        return state
    review: dict[str, Any] = {"trigger": reason}
    if llm is None or llm.mock:
        review["status"] = "unavailable"
        return _hold(state, "Hybrid review is unavailable.", hybrid_review=review)

    proposal = state["proposal"]
    assert proposal is not None
    user = json.dumps({
        "symbol": state["symbol"],
        "direction": state["selected_direction"],
        "strategy_fit": None if hosted() else (state.get("strategy_fit") or {}).get("winner"),
        "horizon": state.get("horizon"),
        "review_trigger": reason,
        "news": _news_evidence(state),
        "price_day": (state.get("context") or {}).get("price_day"),
        **_extra_evidence(state.get("context") or {}),
    }, sort_keys=True)
    user_id = state.get("user_id")
    connection = ((state.get("context") or {}).get("execution_account") or {}).get("connection_id")
    key = (json.dumps([user_id, connection]), user) if user_id else None
    cached = _review_cache.get(key) if key is not None else None
    if cached is not None and cached[0] > monotonic():
        review.update(cached[1], cached=True)
    else:
        if key is not None:
            _review_cache.pop(key, None)
        try:
            response = await llm.complete(
                system=_REVIEW_PROMPT, user=user, task=reason, max_tokens=350,
                model=Model.SONNET if reason == "mixed_directional_evidence" else Model.HAIKU,
                council_run_id=state.get("council_run_id"), user_id=user_id,
            )
            data = LLM.parse_json(response.text)
        except BudgetBlocked:
            review["status"] = "budget_unavailable"
            return _hold(state, "Hybrid review budget is unavailable.", hybrid_review=review)
        except Exception:
            logger.warning("hybrid review failed for %s", state["symbol"])
            data = {}

        fields = ("verdict", "rationale", "bull_case", "bear_case")
        if not isinstance(data, dict) or data.get("verdict") not in ("AGREE", "HOLD") or any(
            not isinstance(data.get(field), str) or not data[field].strip() for field in fields
        ):
            review["status"] = "failed"
            degraded = [*(state.get("degraded_nodes") or []), "hybrid_review"]
            return _hold(
                {**state, "degraded_nodes": degraded},
                "Hybrid review could not verify the proposal.", hybrid_review=review,
            )
        verdict_data = {field: data[field].strip() for field in fields}
        verdict_data["model"] = response.model
        verdict_data["provider"] = response.provider
        review.update(verdict_data, cached=False)
        if key is not None:
            _review_cache[key] = (monotonic() + _REVIEW_CACHE_TTL_SECONDS, verdict_data)
            _review_cache.move_to_end(key)
            while len(_review_cache) > _REVIEW_CACHE_MAX_ENTRIES:
                _review_cache.popitem(last=False)

    review["status"] = "completed"
    state = {**state, "decision_source": "model"}
    verdict = review["verdict"]
    if verdict == "HOLD":
        return _hold(
            {**state, "bull_case": review["bull_case"], "bear_case": review["bear_case"]},
            review["rationale"], hybrid_review=review,
        )
    return {
        **state, "hybrid_review": review,
        "proposal": {
            **proposal, "bull_case": review["bull_case"], "bear_case": review["bear_case"],
        },
    }
