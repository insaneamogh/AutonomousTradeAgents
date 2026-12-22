"""/api/v1/review — operator hand-grading for Phase 4 month-1 review.

GET    /api/v1/review/queue?windowDays=30
       Decisions in window with realized_pnl set that the operator
       hasn't graded yet.

POST   /api/v1/review/{decision_id}
       Body { grade: "good" | "bad" | "skip", notes?: str }.
       Idempotent upsert on (decision_id, operator_user_id).

GET    /api/v1/review/agreement?windowDays=30
       Bucket stats + agreement_pct between operator grades and the
       strategy_confidence drift direction from Reflection.
"""

from __future__ import annotations

import logging
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field, StrictBool

from app.middleware.auth import AuthedUser, get_current_user, require_real_auth
from app.schemas.review import (
    AgreementResponse,
    GradeRequest,
    GradeResponse,
    ReviewQueueResponse,
    ScorecardResponse,
)
from app.services.council.review_service import (
    DecisionNotReviewable,
    apply_grade,
    build_agreement,
    build_queue,
    build_scorecard,
)

logger = logging.getLogger("api.router.review")

router = APIRouter(prefix="/review", tags=["review"])


@router.get(
    "/queue",
    response_model=ReviewQueueResponse,
    response_model_by_alias=True,
)
async def queue(
    window_days: int = Query(default=30, ge=1, le=365, alias="windowDays"),
    user: AuthedUser = Depends(get_current_user),
) -> ReviewQueueResponse:
    return await build_queue(operator_user_id=user.id, window_days=window_days)


@router.get("/report")
async def report(
    days: int = Query(default=365, ge=1, le=730),
    user: AuthedUser = Depends(require_real_auth),
) -> dict:
    """Every finished US trade with its automatic grade and lesson."""
    from app.services.council.trade_grades import build_report
    from engine.db.session import async_session_factory

    return await build_report(user.id, async_session_factory(), days=days)


@router.post(
    "/{decision_id}",
    response_model=GradeResponse,
    response_model_by_alias=True,
)
async def grade(
    decision_id: str,
    body: GradeRequest,
    user: AuthedUser = Depends(require_real_auth),
) -> GradeResponse:
    """``require_real_auth``, not the plain ``get_current_user`` the GET
    routes above use: a grade pollutes reflection/calibration data, so a
    read-only demo session (docs/IMPL_DEMO_SESSION.md) must never reach
    it."""
    try:
        return await apply_grade(
            operator_user_id=user.id,
            decision_id=decision_id,
            grade=body.grade,
            notes=body.notes,
        )
    except DecisionNotReviewable as exc:
        # 404 covers "no such decision" AND "decision is still open"
        # — both are "you can't grade this right now" from the caller's
        # perspective.
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc


@router.get(
    "/agreement",
    response_model=AgreementResponse,
    response_model_by_alias=True,
)
async def agreement(
    window_days: int = Query(default=30, ge=1, le=365, alias="windowDays"),
    user: AuthedUser = Depends(get_current_user),
) -> AgreementResponse:
    return await build_agreement(operator_user_id=user.id, window_days=window_days)


@router.get(
    "/scorecard",
    response_model=ScorecardResponse,
    response_model_by_alias=True,
)
async def scorecard(
    window_days: int = Query(default=180, ge=1, le=730, alias="windowDays"),
    user: AuthedUser = Depends(get_current_user),
) -> ScorecardResponse:
    """Calibration scorecard: per-month agreement + override outcomes."""
    return await build_scorecard(operator_user_id=user.id, window_days=window_days)


@router.get("/learning")
async def learning(user: AuthedUser = Depends(require_real_auth)) -> dict:
    from app.services.council.learning import learning_report

    return await learning_report(str(user.id))


@router.post("/passes/{decision_id}")
async def grade_pass(
    decision_id: UUID, body: GradeRequest, user: AuthedUser = Depends(require_real_auth)
) -> dict:
    from app.services.council.learning import review_pass

    if not await review_pass(str(user.id), decision_id, body):
        raise HTTPException(404, "Completed hypothetical trade unavailable.")
    return {"saved": True}


class PaperReviewRule(BaseModel):
    strategy: str = Field(min_length=1, max_length=64)
    regime: str = Field(min_length=1, max_length=20)
    side: str = Field(pattern="^(BUY|SELL)$")
    enabled: StrictBool


@router.put("/learning/rule")
async def set_rule(body: PaperReviewRule, user: AuthedUser = Depends(require_real_auth)) -> dict:
    from sqlalchemy import text

    from app.core.time import utc_now
    from app.services.council.learning import CLOSED, reflect
    from engine.db.session import async_session_factory

    keys = body.model_dump(exclude={"enabled"})
    async with async_session_factory()() as db, db.begin():
        args = {**keys, "uid": str(user.id)}
        if body.enabled:
            rows = (await db.execute(CLOSED, {"uid": str(user.id)})).mappings().all()
            candidates = reflect(rows, utc_now())["experiments"]
            if not any(
                e["recommend"] and all(e[k] == v for k, v in keys.items()) for e in candidates
            ):
                raise HTTPException(409, "Not enough evidence for this review rule.")
            sql = """INSERT INTO paper_review_rules (user_id,strategy,side,regime)
                     VALUES (:uid,:strategy,:side,:regime) ON CONFLICT DO NOTHING"""
        else:
            sql = """DELETE FROM paper_review_rules WHERE user_id=:uid
                     AND strategy=:strategy AND side=:side AND regime=:regime"""
        await db.execute(text(sql), args)
    return {"enabled": body.enabled}
