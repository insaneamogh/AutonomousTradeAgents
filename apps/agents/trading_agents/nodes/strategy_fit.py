"""Rank strategies without a model call and retain the alternatives for the ledger."""

from __future__ import annotations

import logging
from typing import Any

from engine.env import env_flag
from trading_agents.state import CouncilState
from trading_agents.strategies import best_strategy
from trading_agents.strategies.fit import _has_usable_features
from trading_agents.strategies.router import route_instrument

logger = logging.getLogger("agents.node.strategy_fit")

MAX_RANKED_PERSISTED = 6
"""Ranked alternatives kept on the decision row. Enough to show "why this
one and not that one" in the UI without storing the full cross product."""


async def strategy_fit_node(state: CouncilState) -> CouncilState:
    features = state.get("context") or {}
    priors = state.get("strategy_priors") or {}
    allow_shorts = env_flag("ALLOW_SHORTS")

    # A bearish signal can buy a put even when equity shorts are disabled.
    options_eligible_pass = (
        env_flag("ALLOW_OPTIONS") and state.get("instrument_preference") == "option"
    )
    score_shorts = allow_shorts or options_eligible_pass

    winner, ranked = best_strategy(
        features, priors=priors, allow_shorts=score_shorts
    )

    usable_features, unusable_reason = _has_usable_features(features)

    fit_block: dict[str, Any] = {
        "allow_shorts": allow_shorts,
        # Distinct from "allow_shorts" above: true only when the SHORT
        # side was scored because this pass is options-eligible, NOT
        # because ALLOW_SHORTS is on. Lets the audit trail tell "this pass
        # could have surfaced a PUT" apart from "this pass could have
        # opened an equity short" — the two read the same `winner.direction
        # == "short"` downstream but mean very different things.
        "options_may_score_short": options_eligible_pass and not allow_shorts,
        "winner": winner.as_dict() if winner else None,
        "ranked": [r.as_dict() for r in ranked[:MAX_RANKED_PERSISTED]],
        "priors_applied": dict(priors),
        "usable_features": usable_features,
    }
    if not usable_features:
        fit_block["unusable_reason"] = unusable_reason

    if winner is None:
        top = ranked[0] if ranked else None
        if not usable_features:
            # Distinct from the "genuinely marginal" branch below: `top`
            # (if any) may well show a score at or above MIN_FIT_TO_TRADE
            # here — that's the exact leak this branch exists to name
            # correctly rather than let read as "best was X at 0.60" while
            # returning HOLD, which looks like a bug rather than a gate.
            rationale = (
                f"Feature data too thin to trade ({unusable_reason}) — "
                "holding without spending an LLM call."
            )
        elif top:
            rationale = (
                f"No strategy clears the fit floor — best was {top.strategy_id} "
                f"({top.direction}) at {top.score:.2f}. Holding without spending an LLM call."
            )
        else:
            rationale = "No strategy could be scored (no usable features). Holding."
        logger.info(
            "strategy_fit: %s → HOLD before any LLM call (usable_features=%s best=%s %.3f)",
            state.get("symbol"),
            usable_features,
            top.strategy_id if top else "none",
            top.score if top else 0.0,
        )
        return {
            **state,
            "selected_strategy": None,
            "selected_direction": None,
            "selector_confidence": 0.0,
            "selector_rationale": rationale,
            "strategy_fit": fit_block,
            "proposal": None,
            "final_action": "HOLD",
        }

    logger.info(
        "strategy_fit: %s → %s %s (fit=%.3f prior=%.2f score=%.3f) %s",
        state.get("symbol"),
        winner.strategy_id,
        winner.direction,
        winner.fit,
        winner.prior,
        winner.score,
        winner.reason,
    )
    result: CouncilState = {
        **state,
        "selected_strategy": winner.strategy_id,
        "selected_direction": winner.direction,
        "selector_confidence": winner.score,
        "selector_rationale": winner.reason,
        "strategy_fit": fit_block,
    }

    # The router can redirect long horizons to equity, subject to the short gate.
    if options_eligible_pass:
        if env_flag("INSTRUMENT_ROUTER_ENABLED"):
            route = route_instrument(
                strategy_id=winner.strategy_id,
                direction=winner.direction,
                requested="option",
                allow_equity_shorts=allow_shorts,
            )
            result["instrument_route"] = route.as_dict()
            fit_block["instrument_route"] = route.as_dict()
            if route.instrument == "option":
                result["instrument"] = "option"
        else:
            result["instrument"] = "option"

    return result
