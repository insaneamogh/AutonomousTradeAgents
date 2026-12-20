"""/api/v1/watchlist — the symbols the agent tracks for this user.

The daily council iterates this list (falling back to the default
watchlist when a user hasn't curated one). Tickers are always US stocks +
ETF symbols (futures don't exist on Alpaca and stay out of scope) — what
``asset_class`` widens is whether the council should evaluate that
underlying for an equity setup or an options one (Phase A: long calls/
puts only, gated separately by ``ALLOW_OPTIONS`` — see
``docs/OPTIONS_PLAN.md``). Requesting ``asset_class="option"`` here is a
preference, not a bypass of that gate.
"""

from __future__ import annotations

import logging
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status

from app.middleware.auth import AuthedUser, get_current_user, require_real_auth
from app.schemas.watchlist import AddWatchlistRequest, WatchlistItemDto
from app.services.broker.symbol_search import assert_tradable
from app.services.watchlist.watchlist_store import SYMBOL_RE, get_watchlist_store

logger = logging.getLogger("api.router.watchlist")

router = APIRouter(prefix="/watchlist", tags=["watchlist"])

MAX_WATCHLIST_SIZE = 30


def _to_dto(item) -> WatchlistItemDto:
    return WatchlistItemDto(
        id=item.id,
        symbol=item.symbol,
        asset_class=item.asset_class,
        active=item.active,
        source=item.source,
        created_at=item.created_at,
    )


@router.get("", response_model=list[WatchlistItemDto], response_model_by_alias=True)
async def list_watchlist(
    user: Annotated[AuthedUser, Depends(get_current_user)],
) -> list[WatchlistItemDto]:
    items = await get_watchlist_store().list_items(user.id)
    return [_to_dto(i) for i in items]


@router.post(
    "",
    response_model=WatchlistItemDto,
    response_model_by_alias=True,
    status_code=status.HTTP_201_CREATED,
)
async def add_symbol(
    body: AddWatchlistRequest,
    user: Annotated[AuthedUser, Depends(require_real_auth)],
) -> WatchlistItemDto:
    """``require_real_auth``, not the plain ``get_current_user`` the GET
    above uses: this changes what the agent trades, so a read-only demo
    session (docs/IMPL_DEMO_SESSION.md) must never reach it."""
    symbol = body.symbol.strip().upper()
    if not SYMBOL_RE.match(symbol):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=(
                f"{symbol!r} is not a valid US equity/ETF ticker. Options are "
                "tracked by their UNDERLYING'S ticker (asset_class='option' on "
                "this same symbol) — futures are still out of scope, and "
                "don't exist on Alpaca anyway."
            ),
        )

    # Shape is not existence. Without this the watchlist happily stored
    # "APPLE", which then failed every scheduled sweep and every manual
    # run against it.
    await assert_tradable(symbol)

    store = get_watchlist_store()
    existing = await store.list_items(user.id)
    manual = {i.symbol for i in existing if i.source == "manual"}
    if len(manual) >= MAX_WATCHLIST_SIZE and symbol not in manual:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"You can track {MAX_WATCHLIST_SIZE} manually added symbols. "
                "Remove a manual symbol to add another."
            ),
        )

    item = await store.add(user.id, symbol, body.asset_class)
    logger.info("watchlist: %s added %s (%s)", user.id, symbol, body.asset_class)
    return _to_dto(item)


@router.delete("", status_code=status.HTTP_204_NO_CONTENT)
async def clear_watchlist(user: Annotated[AuthedUser, Depends(require_real_auth)]) -> None:
    await get_watchlist_store().replace(user.id, ())


@router.post("/defaults", status_code=status.HTTP_204_NO_CONTENT)
async def reset_watchlist(user: Annotated[AuthedUser, Depends(require_real_auth)]) -> None:
    from trading_agents.jobs.daily_cron import DEFAULT_WATCHLIST

    await get_watchlist_store().replace(user.id, DEFAULT_WATCHLIST)


@router.delete("/{symbol}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_symbol(
    symbol: str,
    user: Annotated[AuthedUser, Depends(require_real_auth)],
) -> None:
    """Same ``require_real_auth`` reasoning as ``add_symbol`` above."""
    removed = await get_watchlist_store().remove(user.id, symbol.strip().upper())
    if not removed:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"{symbol.upper()!r} is not on the watchlist.",
        )
