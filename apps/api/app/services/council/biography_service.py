"""Trade biography — one decision's life as an ordered event timeline.

Assembled from ``agent_decisions`` (the audit anchor) joined with
``orders`` / ``order_fills`` (when the executor wrote real rows) and
``decision_review`` (operator grade). The paper executor doesn't persist
orders rows yet — when fill columns exist on the decision but no orders
do, we synthesize a single ``filled`` event flagged ``source="paper"``.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select

from engine.db import async_session_factory
from engine.db.models import AgentDecision, DecisionReview, Order, OrderFill
from engine.risk.markets import market_of
from trading_agents.memory.decision_log import ALL_USERS


@dataclass
class TimelineEvent:
    kind: str
    at: datetime | None
    title: str
    detail: str = ""
    data: dict[str, Any] = field(default_factory=dict)


@dataclass
class Biography:
    decision_id: str
    symbol: str
    side: str | None
    status: str
    events: list[TimelineEvent]


def _analyst_summaries(row: AgentDecision) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for role, payload, score in (
        ("technical", row.technical, row.technical_score),
        ("fundamental", row.fundamental, row.fundamental_score),
        ("macro", row.macro, row.macro_score),
    ):
        if payload is None and score is None:
            continue
        p = payload if isinstance(payload, dict) else {}
        out.append(
            {
                "role": role,
                **({"decision": p["decision"]} if p.get("decision") in ("APPROVE", "VETO") else {}),
                "score": float(score) if score is not None else p.get("score"),
                "confidence": p.get("confidence"),
                "thesis": str(p.get("thesis") or ""),
            }
        )
    return out


def _proposal_estimated_notional(proposal: dict[str, Any]) -> Any:
    """Tolerant of either key casing.

    Before the fix in ``927dc415``, a VETOED decision's persisted
    ``proposal`` held the Drafter's raw snake_case dict (``estimated_notional``)
    rather than the camelCase DTO shape (``estimatedNotional``) every reader
    expected — this file's own read was one of the readers that broke.
    New rows are fixed at the write side going forward; the 6 already-
    written rows from before the fix still need this fallback, same
    pattern as ``ghost_eval.py``/``ghost_service.py``.
    """
    return proposal.get("estimatedNotional", proposal.get("estimated_notional"))


def _proposed_or_held_summary(
    row: AgentDecision, proposal: dict[str, Any], side: str | None, *, blocked: bool = False
) -> tuple[str, str]:
    """The headline event's title + detail — the answer to "why is this a
    HOLD" when it is one.

    Three genuinely different HOLDs used to render as one indistinguishable
    "Council proposed HOLD X" with an empty detail:

      1. No strategy cleared the fit floor — nothing downstream ever ran.
         ``selected_strategy`` is None. Explained by ``selector_rationale``
         only in the rare case it carries a reason; usually there simply
         wasn't one worth naming.
      2. A strategy fit, the whole council ran, and the Drafter itself
         said no (or the sizer zeroed its qty). Explained by
         ``reasoning.drafter_rationale`` — see ``drafter_node``.
      3. A proposal WAS drafted (this is the normal case) — unchanged.
    """
    # ``side`` is on every real proposal dict unconditionally (both the
    # camelCase DTO and the Drafter's own snake_case shape); using it as
    # the "is this actually a proposal" test — rather than bare
    # truthiness — is what keeps this correct against historical rows
    # written before the fix in ``memory/postgres.py``, whose ``proposal``
    # column can still hold the old raw_state envelope (a non-empty dict
    # with no ``side`` key at all).
    if proposal.get("side"):
        return (
            f"Council proposed {side or row.final_action} {row.symbol}",
            str(proposal.get("rationale") or "").strip(),
        )

    if blocked:
        return (
            f"Risk controls stopped the council for {row.symbol}",
            "The recorded risk refusal came before a proposal.",
        )

    reasoning = row.reasoning if isinstance(row.reasoning, dict) else {}
    drafter_rationale = str(reasoning.get("drafter_rationale") or "").strip()
    if drafter_rationale:
        preflight = _preflight_detail(drafter_rationale)
        if preflight is not None:
            return f"Council stopped before drafting for {row.symbol}", preflight
        if reasoning.get("options_resolution") or reasoning.get("tool_denials"):
            return f"Options council made no proposal for {row.symbol}", drafter_rationale
        if row.selected_strategy:
            strategy = row.selected_strategy.replace("_", " ")
            return (
                f"Council held {row.symbol} — {strategy} fit, but the drafter said no",
                drafter_rationale,
            )
        return f"Council made no proposal for {row.symbol}", drafter_rationale
    if row.selected_strategy:
        # A strategy fit and the council ran, but neither drafter_rationale
        # nor a proposal survived — a parse failure on the Drafter call.
        return (
            f"Council held {row.symbol} — the drafter's read failed to parse",
            "The Drafter's response couldn't be parsed twice in a row; "
            "the pass defaulted to HOLD rather than guess.",
        )
    return (
        f"Council held {row.symbol} — no strategy fit",
        (row.selector_rationale or "").strip()
        or "No registered strategy's preconditions were met for this setup — "
        "the council never reached the analysts.",
    )


def _owned_by(row: AgentDecision, user_id: str) -> bool:
    """Whether ``user_id`` may read this decision.

    String-compares the stringified UUID so a malformed caller id simply
    fails to match instead of raising.
    """
    if user_id == ALL_USERS:
        return True
    return row.user_id is not None and str(row.user_id) == user_id


def _approval_deadline(row: AgentDecision) -> datetime | None:
    proposal = row.proposal
    if not isinstance(proposal, dict):
        return None
    raw = proposal.get("expiresAt", proposal.get("expires_at"))
    if not isinstance(raw, (str, datetime)):
        return None
    try:
        deadline = datetime.fromisoformat(raw) if isinstance(raw, str) else raw
    except ValueError:
        return None
    return deadline if deadline.tzinfo is not None else deadline.replace(tzinfo=UTC)


_PREFLIGHT_PREFIX = "Refused before any model call by the deterministic pre-flight: "
_PREFLIGHT_DETAILS = {
    "drawdown_halt_active": "The account's drawdown halt was active.",
    "drawdown_halt_just_tripped": "The account reached its drawdown halt.",
    "options_level_insufficient": "The account did not have the required options trading permissions.",
    "max_total_premium_pct": "The account did not have room for additional options premium.",
    "auto_trade_disabled": "Automated trading was disabled.",
    "live_mode_refused": "The options council required a permitted paper trading session.",
    "market_closed": "The market was closed.",
}


def _preflight_detail(reason: str) -> str | None:
    if not reason.startswith(_PREFLIGHT_PREFIX):
        return None
    code = reason.removeprefix(_PREFLIGHT_PREFIX).rstrip(".").strip()
    return _PREFLIGHT_DETAILS.get(code, "A preflight check stopped the options council.")


def _risk_detail(row: AgentDecision) -> str:
    reason = (row.risk_reason or "").strip()
    if reason:
        return _preflight_detail(reason) or reason
    if row.risk_approved:
        return ""
    reasoning = row.reasoning if isinstance(row.reasoning, dict) else {}
    preflight = _preflight_detail(str(reasoning.get("drafter_rationale") or "").strip())
    rule = (row.risk_veto_rule or "").strip()
    return _PREFLIGHT_DETAILS.get(rule) or preflight or "No additional risk explanation was recorded."


def _status_of(row: AgentDecision) -> str:
    if not row.risk_approved:
        if (row.risk_veto_rule or "").strip() or row.final_action == "VETOED":
            return "vetoed"
        return "held"
    if row.user_response == "approved":
        return "closed" if row.realized_pnl is not None else "approved"
    if row.user_response in ("declined", "rejected"):
        return "declined"
    if row.user_response == "expired":
        return "expired"
    deadline = _approval_deadline(row) if row.user_response is None else None
    if deadline and deadline <= datetime.now(UTC):
        return "expired"
    return "pending"


async def build_biography(decision_id: str, *, user_id: str) -> Biography | None:
    """The decision's timeline, or None when ``user_id`` doesn't own it.

    Ownership is checked before anything else is read. Returning None for
    "not yours" (the router turns it into a 404, same as "no such row")
    keeps the endpoint from confirming that a decision id exists — this
    used to be a plain IDOR where any authenticated user could pull any
    decision's full council timeline.
    """
    try:
        did = uuid.UUID(decision_id)
    except (ValueError, TypeError):
        return None

    session_factory = async_session_factory()
    async with session_factory() as session:
        row = await session.get(AgentDecision, did)
        if row is None:
            return None
        if not _owned_by(row, user_id):
            return None

        orders = (
            (
                await session.execute(
                    select(Order)
                    .where(Order.agent_decision_id == did, Order.user_id == row.user_id)
                    .order_by(Order.submitted_at.asc())
                )
            )
            .scalars()
            .all()
        )
        fills: list[OrderFill] = []
        if orders:
            fills = (
                (
                    await session.execute(
                        select(OrderFill)
                        .where(OrderFill.order_id.in_([o.id for o in orders]))
                        .order_by(OrderFill.fill_time.asc())
                    )
                )
                .scalars()
                .all()
            )
        review = (
            await session.execute(
                select(DecisionReview)
                .where(
                    DecisionReview.decision_id == did,
                    DecisionReview.operator_user_id == row.user_id,
                )
                .limit(1)
            )
        ).scalar_one_or_none()

    proposal = row.proposal if isinstance(row.proposal, dict) else {}
    currency_symbol = "₹" if market_of(row.symbol) == "IN" else "$"
    status = _status_of(row)
    reasoning = getattr(row, "reasoning", None) or {}
    entry_review = reasoning.get("entry_review")
    if not isinstance(entry_review, dict):
        entry_review = {}
    hybrid_review = reasoning.get("hybrid_review")
    if not isinstance(hybrid_review, dict):
        hybrid_review = {}
    side = proposal.get("side") or (row.final_action if row.final_action in ("BUY", "SELL") else None)
    events: list[TimelineEvent] = []

    title, detail = _proposed_or_held_summary(row, proposal, side, blocked=status == "vetoed")

    events.append(
        TimelineEvent(
            kind="proposed",
            at=row.triggered_at,
            title=title,
            detail=detail,
            data={
                "regime": row.regime,
                "councilMode": reasoning.get("council_mode"),
                "entryReviewStatus": entry_review.get("status"),
                "entryReviewReason": entry_review.get("reason"),
                "routerRationale": reasoning.get("router_rationale"),
                "analystSubset": reasoning.get("analyst_subset") or row.analyst_subset or [],
                "decisionSource": reasoning.get("decision_source"),
                "strategyVersion": reasoning.get("strategy_version"),
                "priceDay": reasoning.get("price_day"),
                "reviewTrigger": hybrid_review.get("trigger"),
                "reviewStatus": hybrid_review.get("status"),
                "reviewProvider": hybrid_review.get("provider"),
                "reviewModel": hybrid_review.get("model"),
                "evidence": reasoning.get("evidence"),
                "reviewVerdict": hybrid_review.get("verdict"),
                "reviewCached": hybrid_review.get("cached", False),
                "selectedStrategy": row.selected_strategy,
                "selectorConfidence": float(row.selector_confidence)
                if row.selector_confidence is not None
                else None,
                "selectorRationale": row.selector_rationale or None,
                "analysts": _analyst_summaries(row),
                "qty": proposal.get("qty"),
                "side": side,
                "isOption": bool(proposal.get("isOption", proposal.get("is_option"))),
                "estimatedNotional": _proposal_estimated_notional(proposal),
            },
        )
    )

    # Strategy and drafting holds stop before the risk engine runs.
    if row.risk_approved or status == "vetoed":
        events.append(
            TimelineEvent(
                kind="risk_verdict",
                at=row.triggered_at,
                title="Risk checks cleared the trade" if row.risk_approved else "Risk controls blocked the trade",
                detail=_risk_detail(row),
                data={
                    "approved": bool(row.risk_approved),
                    "vetoRule": (row.risk_veto_rule or "").strip() or None,
                },
            )
        )

    if row.user_response is not None:
        verb = {
            "approved": "Trade approved automatically" if row.approval_mode == "auto" else "Trade approved",
            "executing": "Submitting the order",
            "declined": "You passed on the trade",
            "rejected": "You passed on the trade",
            "expired": "The proposal expired unanswered",
        }.get(row.user_response, f"Decision: {row.user_response}")
        events.append(
            TimelineEvent(
                kind="user_decision",
                at=row.user_responded_at,
                title=verb,
                data={"response": row.user_response},
            )
        )

    if status == "expired" and row.user_response is None:
        events.append(
            TimelineEvent(
                kind="user_decision",
                at=_approval_deadline(row),
                title="The proposal expired unanswered",
                data={"response": "expired"},
            )
        )

    if orders:
        for o in orders:
            events.append(
                TimelineEvent(
                    kind="order_submitted",
                    at=o.submitted_at,
                    title=f"Order submitted · {o.side} {o.qty} {o.symbol}",
                    detail=f"{o.order_type} · {o.status}",
                    data={
                        "orderId": str(o.id),
                        "isPaper": bool(o.is_paper),
                        "qty": o.qty,
                        "side": o.side,
                        "status": o.status,
                    },
                )
            )
        for f in fills:
            events.append(
                TimelineEvent(
                    kind="filled",
                    at=f.fill_time,
                    title=f"Filled {f.fill_qty} @ {currency_symbol}{float(f.fill_price):.2f}",
                    data={
                        "fillId": str(f.id),
                        "orderId": str(f.order_id),
                        "qty": f.fill_qty,
                        "price": float(f.fill_price),
                        "source": "broker",
                    },
                )
            )
    if not fills and row.fill_qty and row.fill_qty > 0 and row.fill_avg_price is not None:
        # Paper-mode fallback: the executor recorded fills on the decision
        # row only — synthesize one fill event from those columns.
        events.append(
            TimelineEvent(
                kind="filled",
                at=row.user_responded_at or row.completed_at,
                title=f"Filled {row.fill_qty} @ {currency_symbol}{float(row.fill_avg_price):.2f}",
                data={
                    "qty": row.fill_qty,
                    "price": float(row.fill_avg_price),
                    "source": "decision" if orders else "paper",
                },
            )
        )

    if row.realized_pnl is not None:
        pnl = float(row.realized_pnl)
        events.append(
            TimelineEvent(
                kind="closed",
                at=row.closed_at or row.completed_at,
                title=f"Closed · {'+' if pnl >= 0 else '-'}{currency_symbol}{abs(pnl):,.2f}",
                data={"realizedPnl": pnl},
            )
        )

    if review is not None:
        events.append(
            TimelineEvent(
                kind="review_grade",
                at=review.reviewed_at,
                title={"good": "You graded it a good call", "bad": "You graded it a bad call"}.get(
                    review.grade, f"Grade: {review.grade}"
                ),
                detail=review.notes or "",
                data={"grade": review.grade},
            )
        )
    elif row.reviewed_at is not None:
        events.append(
            TimelineEvent(
                kind="reflection",
                at=row.reviewed_at,
                title="Reflection agent graded this trade",
                data={"strategy": row.selected_strategy},
            )
        )

    # Stable order: by timestamp where known, original order otherwise.
    events.sort(key=lambda e: (e.at is None, e.at))

    return Biography(
        decision_id=str(row.id),
        symbol=row.symbol,
        side=side,
        status=status,
        events=events,
    )
