"""Browsable decision list — the read path behind ``GET /api/v1/decisions``.

Every council pass writes exactly one ``agent_decisions`` row, whether or
not it ever became a proposal. Before this endpoint existed, a row was
only reachable via its id if it had been approved (Positions) or was
still pending (approvals/pending) — a strategy-fit HOLD, which is most
council runs on any given sweep, had no id to look it up by anywhere in
the app once the sweep moved on. The Strategies screen could report "58
decisions in this window" and there was genuinely no way to see any of
them.
"""

from __future__ import annotations

from sqlalchemy import Case, case, func, or_, select

from app.core.ids import to_uuid as _to_uuid
from app.schemas.decisions import DecisionSummaryDto
from engine.db.models import AgentDecision
from engine.db.session import async_session_factory

_VALID_ACTIONS = frozenset({"BUY", "SELL", "HOLD", "VETOED"})


def _ledger_action() -> Case[str]:
    # A named options preflight refusal stores HOLD on the audit row
    # because no trade was drafted. The ledger outcome is still a block.
    vetoed = AgentDecision.risk_approved.is_not(True) & (
        (AgentDecision.final_action == "VETOED")
        | (func.nullif(func.trim(AgentDecision.risk_veto_rule), "").is_not(None))
    )
    return case((vetoed, "VETOED"), else_=AgentDecision.final_action)


async def list_decisions(
    *,
    user_id: str,
    symbol: str | None = None,
    q: str | None = None,
    action: str | None = None,
    limit: int = 50,
    offset: int = 0,
) -> tuple[list[DecisionSummaryDto], int]:
    """Newest-first page of the caller's decisions, plus the total count
    for that filter (so the client can render "page 2 of N" honestly).
    """
    uid = _to_uuid(user_id)
    if uid is None:
        return [], 0

    final_action = _ledger_action()
    filters = [AgentDecision.user_id == uid]
    if symbol:
        filters.append(AgentDecision.symbol == symbol)
    if action == "FILLED":
        filters.append(AgentDecision.fill_qty > 0)
    elif action and action in _VALID_ACTIONS:
        filters.append(final_action == action)
    if q and (term := q.strip()):
        # Users can type the human-readable version of a snake_case rule.
        # Literal "%" and "_" in a query must never turn into wildcards.
        filters.append(
            or_(
                AgentDecision.symbol.icontains(term, autoescape=True),
                final_action.icontains(term, autoescape=True),
                AgentDecision.user_response.icontains(term, autoescape=True),
                AgentDecision.risk_veto_rule.icontains(term.replace(" ", "_"), autoescape=True),
                AgentDecision.selected_strategy.icontains(term.replace(" ", "_"), autoescape=True),
                AgentDecision.selector_rationale.icontains(term, autoescape=True),
                AgentDecision.judge_rationale.icontains(term, autoescape=True),
                AgentDecision.risk_reason.icontains(term, autoescape=True),
            )
        )

    session_factory = async_session_factory()
    async with session_factory() as session:
        total = (
            await session.execute(select(func.count()).select_from(AgentDecision).where(*filters))
        ).scalar_one()

        stmt = (
            select(AgentDecision, final_action.label("ledger_action"))
            .where(*filters)
            .order_by(AgentDecision.triggered_at.desc(), AgentDecision.id.desc())
            .limit(limit)
            .offset(offset)
        )
        rows = (await session.execute(stmt)).all()

    return (
        [
            DecisionSummaryDto(
                id=str(r.id),
                fill_qty=getattr(r, "fill_qty", None),
                symbol=r.symbol,
                final_action=ledger_action,
                triggered_at=r.triggered_at,
                risk_approved=bool(r.risk_approved),
                risk_veto_rule=None if r.risk_approved else (r.risk_veto_rule or "").strip() or None,
                selected_strategy=r.selected_strategy,
                selector_confidence=float(r.selector_confidence or 0),
                selector_rationale=r.selector_rationale or "",
                regime=r.regime,
                analyst_subset=list(r.analyst_subset) if r.analyst_subset else None,
                user_response=r.user_response,
                approval_mode=r.approval_mode,
            )
            for r, ledger_action in rows
        ],
        int(total),
    )
