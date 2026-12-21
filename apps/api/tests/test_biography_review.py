"""Model review metadata and an operator's grade occupy separate timeline events."""

from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import anyio
import pytest

from app.services.council import biography_service
from engine.db.models import AgentDecision, DecisionReview


@pytest.mark.parametrize("review_kind", ["operator", "reflection", "none"])
def test_closed_trade_review_events(monkeypatch: pytest.MonkeyPatch, review_kind: str) -> None:
    opened = datetime(2026, 12, 15, 15, tzinfo=UTC)
    closed = opened + timedelta(hours=1)
    reviewed = closed + timedelta(minutes=5)
    row = AgentDecision(
        id=uuid4(),
        user_id=uuid4(),
        symbol="AAPL",
        final_action="BUY",
        risk_approved=True,
        triggered_at=opened,
        user_response="approved",
        user_responded_at=opened,
        closed_at=closed,
        realized_pnl=12,
        reviewed_at=reviewed if review_kind == "reflection" else None,
        reasoning={"hybrid_review": {"verdict": "pass"}} if review_kind != "none" else {},
    )
    row.reasoning.update(router_rationale="Trend check", analyst_subset=["technical"])
    row.reasoning["entry_review"] = {"status": "approved", "reason": "Three reports available"}
    row.technical = {"score": 74, "thesis": "Strong trend", "decision": "APPROVE"}
    grade = DecisionReview(
        decision_id=row.id,
        operator_user_id=row.user_id,
        reviewed_at=reviewed,
        grade="good",
        notes="Followed the plan",
    )
    orders = MagicMock()
    orders.scalars.return_value.all.return_value = []
    grades = MagicMock()
    grades.scalar_one_or_none.return_value = grade if review_kind == "operator" else None
    factory = MagicMock()
    session = factory.return_value.__aenter__.return_value
    session.get = AsyncMock(return_value=row)
    session.execute = AsyncMock(side_effect=[orders, grades])
    monkeypatch.setattr(biography_service, "async_session_factory", lambda: factory)

    result = anyio.run(
        lambda: biography_service.build_biography(str(row.id), user_id=str(row.user_id))
    )
    assert result is not None and result.status == "closed"
    assert result.events[0].data["entryReviewStatus"] == "approved"
    assert result.events[0].data["entryReviewReason"] == "Three reports available"
    assert result.events[0].data["routerRationale"] == "Trend check"
    assert result.events[0].data["analystSubset"] == ["technical"]
    assert result.events[0].data["analysts"][0]["decision"] == "APPROVE"
    assert result.events[0].data["analysts"][0]["thesis"] == "Strong trend"
    assert result.events[0].data["reviewVerdict"] == ("pass" if review_kind != "none" else None)
    last = result.events[-1]
    if review_kind == "operator":
        assert last.kind == "review_grade" and last.at == reviewed
        assert last.data == {"grade": "good"}
        assert last.detail == "Followed the plan"
    elif review_kind == "reflection":
        assert last.kind == "reflection" and last.at == reviewed
    else:
        assert last.kind == "closed" and last.at == closed
