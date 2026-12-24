"""/api/v1/account — broker connection status + cash / equity snapshot."""

from __future__ import annotations

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query

from app.middleware.auth import AuthedUser, get_current_user
from app.schemas.account import AccountHistoryResponse, AccountResponse
from app.services.council.store import get_store

router = APIRouter(prefix="/account", tags=["account"])


@router.get("", response_model=AccountResponse, response_model_by_alias=True)
async def get_account(
    user: Annotated[AuthedUser, Depends(get_current_user)],
    broker: str = Query("alpaca", pattern="^(alpaca|zerodha|groww|indmoney|nse_paper)$"),
) -> AccountResponse:
    """Current broker-account snapshot. Phase 0 reads from the mock store;
    Phase 1 hits Alpaca + Postgres via the reconciler's cache.

    Auth: requires a valid Bearer access token OR ``DEV_AUTH_BYPASS=1`` for
    the Phase 3 transition. Per-user scoped — the snapshot returned is the
    caller's own.
    """
    store = get_store()
    return await store.get_account(user.id, broker=broker)


@router.get("/history", response_model=AccountHistoryResponse, response_model_by_alias=True)
async def get_account_history(
    user: Annotated[AuthedUser, Depends(get_current_user)],
    broker: Literal["alpaca", "zerodha", "groww", "indmoney", "nse_paper"] = "alpaca",
    window_days: Annotated[Literal["1", "7", "30"], Query(alias="windowDays")] = "1",
) -> AccountHistoryResponse:
    """Reconciled equity observations, oldest first, for the active connection."""
    return await get_store().get_account_history(user.id, broker, int(window_days))
