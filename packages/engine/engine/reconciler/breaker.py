"""evaluate_breaker — flip ``circuit_breaker_state`` to halted when drawdown breaches threshold.

``evaluate_breaker`` only TRIPS. Once halted, the row stays halted until the user
acknowledges it, or until ``start_session`` clears it on an account that restarts by
itself (the owner's choice on 2026-12-23, for the paper desk only).

Idempotent: calling repeatedly on the same already-halted user is a no-op.
"""

from __future__ import annotations

import logging
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import TYPE_CHECKING
from zoneinfo import ZoneInfo

from sqlalchemy import select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert

from engine.db.models import CircuitBreakerState, PositionsSnapshot
from engine.features.market_calendar import us_market_session_bounds

if TYPE_CHECKING:
    from sqlalchemy.ext.asyncio import AsyncSession

logger = logging.getLogger("engine.reconciler.breaker")


@dataclass(frozen=True)
class BreakerTransition:
    tripped: bool
    previous_status: str
    new_status: str
    reason: str | None = None


def _now() -> datetime:
    return datetime.now(UTC)


def next_session_open(after: datetime) -> datetime | None:
    """When the first US session on a later New York day opens."""
    day = after.astimezone(ZoneInfo("America/New_York")).date()
    for ahead in range(1, 11):
        bounds = us_market_session_bounds(day + timedelta(days=ahead))
        if bounds is not None:
            return bounds[0]
    return None


async def start_session(
    session: AsyncSession, *, user_id: uuid.UUID, now: datetime, restart_halts: bool
) -> str | None:
    """Arm the breaker again for a new session. Returns the status it cleared, or None.

    An acknowledged halt covers the day it was acknowledged. Left alone it switched the
    breaker off for good: ``evaluate_breaker`` skips every status but "normal".
    A halt nobody acknowledged is cleared only with ``restart_halts``.
    """
    row = await session.get(CircuitBreakerState, user_id)
    if row is None or row.status == "normal" or (row.status == "halted" and not restart_halts):
        return None
    since = row.halted_at if row.status == "halted" else row.acknowledged_at or row.halted_at
    opens = next_session_open(since) if since else now
    if opens is None or now < opens:
        return None
    was = row.status
    # Only if nothing changed it since it was read, for example a fresh acknowledgement.
    cleared = await session.execute(
        update(CircuitBreakerState)
        .where(CircuitBreakerState.user_id == user_id, CircuitBreakerState.status == was)
        .values(status="normal")
        .returning(CircuitBreakerState.user_id)
    )
    await session.commit()
    return was if cleared.scalar_one_or_none() else None


async def evaluate_breaker(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    snapshot: PositionsSnapshot,
    threshold_pct: float,
) -> BreakerTransition:
    """Read the current breaker state; if normal and drawdown ≤ threshold, trip it.

    ``threshold_pct`` is a negative number (e.g. ``-3.0`` for a 3% drawdown).
    """
    # Resolve current state. UPSERT keeps the row at most once per user.
    current = (
        await session.execute(
            select(CircuitBreakerState).where(CircuitBreakerState.user_id == user_id)
        )
    ).scalar_one_or_none()
    previous = current.status if current else "normal"

    if previous != "normal":
        # Already halted (or manually overridden) — never auto-unhalt.
        return BreakerTransition(
            tripped=False, previous_status=previous, new_status=previous
        )

    pnl_pct = float(snapshot.daily_pnl_pct or 0.0)
    if pnl_pct > threshold_pct:
        return BreakerTransition(tripped=False, previous_status="normal", new_status="normal")

    reason = (
        f"Daily drawdown {pnl_pct:.2f}% breached halt threshold {threshold_pct:.2f}% "
        f"(equity ${float(snapshot.account_equity):,.2f})"
    )
    halted_at = _now()

    stmt = (
        pg_insert(CircuitBreakerState)
        .values(
            user_id=user_id,
            status="halted",
            halted_at=halted_at,
            halt_reason=reason,
            halt_threshold_pct=Decimal(str(threshold_pct)),
            halt_observed_drawdown_pct=Decimal(str(round(pnl_pct, 3))),
            halt_account_equity=snapshot.account_equity,
        )
        .on_conflict_do_update(
            index_elements=["user_id"],
            set_={
                "status": "halted",
                "halted_at": halted_at,
                "halt_reason": reason,
                "halt_threshold_pct": Decimal(str(threshold_pct)),
                "halt_observed_drawdown_pct": Decimal(str(round(pnl_pct, 3))),
                "halt_account_equity": snapshot.account_equity,
            },
        )
    )
    await session.execute(stmt)
    await session.commit()

    logger.warning(
        "circuit breaker TRIPPED for user %s — %s", user_id, reason,
    )
    return BreakerTransition(
        tripped=True, previous_status="normal", new_status="halted", reason=reason,
    )
