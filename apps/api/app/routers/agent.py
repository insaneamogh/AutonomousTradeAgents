"""/api/v1/agent — trigger a council run.

POST /api/v1/agent/run
    Synchronous: awaits the full council, returns AgentRunResponse.
    Kept for the cron path, tests, and any client that doesn't need
    the theater.

POST /api/v1/agent/run/start          → 202 {runId}
GET  /api/v1/agent/run/{id}/progress  → polled theater feed
    Background run + per-node progress events. The mobile theater screen
    polls progress every ~600ms while status == "running".

When the council approves a trade, the proposal lands in the pending
queue (via the unified agent_decisions row on Postgres) + a push
notification fans out.
"""

from __future__ import annotations

import logging
from collections.abc import Awaitable, Callable
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException
from fastapi import status as http_status

from app.core.config import get_settings
from app.middleware.auth import AuthedUser, get_current_user, require_real_auth
from app.schemas.agent import (
    AgentRunRequest,
    AgentRunResponse,
    AgentRunStartResponse,
    CouncilProgressEvent,
    CouncilProgressResponse,
)
from app.schemas.approvals import ApprovalProposalDto
from app.schemas.autonomy import AutonomyReport
from app.services.broker.broker_use import BrokerUnavailableError
from app.services.broker.symbol_search import assert_tradable
from app.services.council.account import council_account
from app.services.council.agent_runs import get_run_registry
from app.services.council.store import get_store
from app.services.notifications.notifications import schedule_proposal_pending_notification
from app.services.platform.autonomy import build_report
from engine.env import env_flag
from engine.risk.markets import broker_for_symbol
from trading_agents.features import FeatureDataUnavailableError
from trading_agents.memory import get_confidence_store, get_decision_log
from trading_agents.progress import ProgressEvent
from trading_agents.runtime import run_council

logger = logging.getLogger("api.router.agent")

router = APIRouter(prefix="/agent", tags=["agent"])


@router.get("/accountability")
async def agent_accountability(user: Annotated[AuthedUser, Depends(require_real_auth)]) -> dict[str, Any]:
    """Closed paper trades and analysts' hypothetical veto outcomes. Analyst rows overlap."""
    from app.services.council.accountability import accountability
    from engine.db.session import async_session_factory

    if not env_flag("USE_POSTGRES"):
        raise HTTPException(status_code=503, detail="Paper history is unavailable.")
    async with async_session_factory()() as db:
        return await accountability(db, user.id)


@router.get("/desk")
async def desk(user: Annotated[AuthedUser, Depends(require_real_auth)]) -> dict[str, Any]:
    """The autonomous desk's latest run: what it saw, chose, passed on and closed."""
    import json

    from app.services.council.desk import desk_enabled, interval_minutes, latest_key
    from app.services.platform.trading_mode import get_setting_store

    saved = await get_setting_store().get(latest_key(user.id))
    return {"enabled": await desk_enabled(), "everyMinutes": interval_minutes(),
            "latest": json.loads(saved.value) if saved else None}


@router.get("/autonomy", response_model=AutonomyReport, response_model_by_alias=True)
async def autonomy(user: AuthedUser = Depends(get_current_user)) -> AutonomyReport:
    """Why the desk is or is not trading on its own. Read-only, no LLM."""
    return await build_report(user.id)


async def _execute_council(
    body: AgentRunRequest,
    user: AuthedUser,
    progress_cb: Callable[[ProgressEvent], Awaitable[None]] | None = None,
) -> AgentRunResponse:
    """Shared council execution — sync route and theater runner both land here.

    The decision log persists ONE row per run — vetoed and HOLD runs
    included — so the veto ledger / ghost P&L / biography features have a
    complete audit trail. When Postgres is active that row doubles as the
    pending-approvals entry (its ``proposal`` JSONB is the camelCase DTO),
    so we skip the legacy ``append_pending`` write to avoid duplicates.

    Multi-user: the decision row is attributed to the AUTHED user, and the
    store reads (pending / account / activity) are scoped to that same
    user_id — so two users never see each other's proposals. Under
    DEV_AUTH_BYPASS the authed user IS the fixture user, so dev/mock stays
    single-bucket.
    """
    await assert_tradable(body.symbol)

    try:
        async with council_account(user.id, broker=broker_for_symbol(body.symbol)) as (
            feature_provider, _data_client,
        ):
            result = await run_council(
                symbol=body.symbol,
                horizon=body.horizon,
                user_id=user.id,
                feature_provider=feature_provider,
                decision_log=get_decision_log(),
                confidence_store=get_confidence_store(),
                progress_cb=progress_cb,
                pacing_seconds=get_settings().theater_mock_pacing_seconds,
                instrument_preference=body.instrument_preference,
            )
    except BrokerUnavailableError as exc:
        raise HTTPException(status_code=412, detail=str(exc)) from exc
    except FeatureDataUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    proposal_dto: ApprovalProposalDto | None = None
    if result["proposal"] is not None:
        # The runtime emits camelCase keys; populate_by_name=True lets Pydantic accept them.
        proposal_dto = ApprovalProposalDto.model_validate(result["proposal"])
        if not env_flag("USE_POSTGRES"):
            # In-memory decision log (MockStore mode) — that row isn't
            # queryable by list_pending, so keep the legacy write.
            store = get_store()
            await store.append_pending(proposal_dto)
        logger.info(
            "council proposed %s %s qty=%d for user=%s (decision_id=%s)",
            proposal_dto.side, proposal_dto.symbol, proposal_dto.qty, user.id,
            result.get("decision_id"),
        )
        # Fire-and-forget push fan-out — logged + swallowed on failure;
        # the council route never 5xx's because a push token timed out.
        schedule_proposal_pending_notification(
            user_id=user.id,
            proposal=result["proposal"],
        )

    return AgentRunResponse(
        proposal=proposal_dto,
        final_action=result["final_action"],
        risk_approved=result["risk_approved"],
        risk_reason=result["risk_reason"],
        risk_veto_rule=result.get("risk_veto_rule"),
        regime=result.get("regime"),
        llm_mock=result["llm_mock"],
    )


@router.post("/run", response_model=AgentRunResponse, response_model_by_alias=True)
async def run(
    body: AgentRunRequest,
    user: AuthedUser = Depends(require_real_auth),
) -> AgentRunResponse:
    """Run the council synchronously.

    ``require_real_auth`` (not the plain ``get_current_user`` every other
    route here uses): a run spends real, unbounded LLM budget per call and
    writes to the decision log, so a read-only demo session
    (``docs/IMPL_DEMO_SESSION.md``) must never reach it — judges don't need
    to trigger runs, the scheduler already produces them.
    """
    return await _execute_council(body, user)


@router.post(
    "/run/start",
    response_model=AgentRunStartResponse,
    response_model_by_alias=True,
    status_code=http_status.HTTP_202_ACCEPTED,
)
async def run_start(
    body: AgentRunRequest,
    user: AuthedUser = Depends(require_real_auth),
) -> AgentRunStartResponse:
    """Launch a council run in the background; poll /run/{id}/progress.

    One concurrent run per user — a double-tap returns the in-flight runId
    instead of double-spending LLM calls. ``require_real_auth`` for the
    same reason as ``/run`` above — see its docstring.
    """
    registry = get_run_registry()

    async def _runner(cb: Callable[[ProgressEvent], Awaitable[None]]) -> dict[str, Any]:
        resp = await _execute_council(body, user, progress_cb=cb)
        return resp.model_dump(by_alias=True, mode="json")

    rec = registry.start(user_id=user.id, symbol=body.symbol.upper(), runner=_runner)
    return AgentRunStartResponse(run_id=rec.run_id, symbol=rec.symbol)


@router.get(
    "/run/{run_id}/progress",
    response_model=CouncilProgressResponse,
    response_model_by_alias=True,
)
async def run_progress(
    run_id: str,
    after: int = 0,
    user: AuthedUser = Depends(get_current_user),
) -> CouncilProgressResponse:
    """Polled theater feed. ``after`` is the last seq the client has seen."""
    rec = get_run_registry().get(run_id)
    if rec is None or rec.user_id != user.id:
        raise HTTPException(status_code=404, detail="run not found (expired or unknown)")

    events = [
        CouncilProgressEvent.model_validate(e) for e in rec.events if int(e["seq"]) > after
    ]
    result = (
        AgentRunResponse.model_validate(rec.result)
        if rec.status == "completed" and rec.result is not None
        else None
    )
    return CouncilProgressResponse(
        run_id=rec.run_id,
        status=rec.status,
        events=events,
        result=result,
        error=rec.error,
    )
