"""Circuit-breaker status + acknowledgement — backs the danger banner.

The reconciler flips ``circuit_breaker_state`` to ``halted`` on a daily
drawdown breach (deterministic, engine-side). This service is the read +
acknowledge surface the mobile app needs to render DESIGN.md's mandated
persistent danger banner and let the user clear it.

The user acknowledges the drawdown, which flips the row to ``manual_override``
and stamps who/when. New BUYs then pass the ``drawdown_halt`` risk rule again (it
blocks only while status=='halted'), and the breaker is armed again at the next
session. The autonomous paper desk needs no acknowledgement: its halt ends at the
next session, which ``resumes_at`` names (engine.reconciler.breaker.start_session).
Postgres-only — MockStore dev mode is never halted.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import datetime

from app.core.ids import to_uuid as _to_uuid
from app.core.time import utc_now
from engine.env import env_flag

logger = logging.getLogger("api.circuit_breaker")


@dataclass(frozen=True)
class CircuitBreakerStatus:
    halted: bool
    reason: str | None = None
    halted_at: datetime | None = None
    observed_drawdown_pct: float | None = None
    threshold_pct: float | None = None
    resumes_at: datetime | None = None
    """When trading restarts by itself. None: only the user can restart it."""


_NORMAL = CircuitBreakerStatus(halted=False)


async def _resumes_at(user_id: str, halted_at: datetime | None) -> datetime | None:
    from app.services.council.desk import restarts_by_itself
    from app.services.council.scheduler import _eligible_alpaca_accounts
    from engine.reconciler import next_session_open

    if halted_at is None:
        return None
    for conn in await _eligible_alpaca_accounts():
        if str(conn.user_id) == user_id and await restarts_by_itself(conn):
            return next_session_open(halted_at)
    return None


async def get_status(user_id: str) -> CircuitBreakerStatus:
    """Current breaker state for the user. Halted only while status=='halted'."""
    if not env_flag("USE_POSTGRES"):
        return _NORMAL
    uid = _to_uuid(user_id)
    if uid is None:
        return _NORMAL

    from engine.db.models import CircuitBreakerState
    from engine.db.session import async_session_factory

    factory = async_session_factory()
    async with factory() as session:
        row = await session.get(CircuitBreakerState, uid)
    if row is None or row.status != "halted":
        return _NORMAL
    return CircuitBreakerStatus(
        halted=True,
        reason=row.halt_reason,
        halted_at=row.halted_at,
        observed_drawdown_pct=(
            float(row.halt_observed_drawdown_pct)
            if row.halt_observed_drawdown_pct is not None
            else None
        ),
        threshold_pct=(
            float(row.halt_threshold_pct) if row.halt_threshold_pct is not None else None
        ),
        resumes_at=await _resumes_at(str(uid), row.halted_at),
    )


async def acknowledge(user_id: str) -> CircuitBreakerStatus:
    """User acknowledges the drawdown halt → flip to manual_override so new
    BUYs are allowed again, stamping who/when for the audit trail. Idempotent
    (no-op if not currently halted)."""
    if not env_flag("USE_POSTGRES"):
        return _NORMAL
    uid = _to_uuid(user_id)
    if uid is None:
        return _NORMAL

    from sqlalchemy import update

    from engine.db.models import CircuitBreakerState
    from engine.db.session import async_session_factory

    factory = async_session_factory()
    async with factory() as session:
        await session.execute(
            update(CircuitBreakerState)
            .where(CircuitBreakerState.user_id == uid, CircuitBreakerState.status == "halted")
            .values(
                status="manual_override",
                acknowledged_at=utc_now(),
                acknowledged_by_user_id=uid,
            )
        )
        await session.commit()
    logger.info("circuit_breaker: user %s acknowledged the drawdown halt", uid)
    return _NORMAL


class NotHalted(Exception):
    """The breaker is not halted, so there is nothing to reset."""


def reset_key(user_id: str) -> str:
    return f"breaker.reset.{user_id}"


async def admin_reset(user_id: str, *, by: str, note: str) -> None:
    """Clear a halt on the admin's own breaker and write the audit row in the
    same transaction, so a reset can never exist without its note. Touches
    nothing but circuit_breaker_state: not broker consent, not trading mode."""
    import json

    from sqlalchemy import select, update

    from engine.db.models import CircuitBreakerState, PlatformSettingAudit
    from engine.db.session import async_session_factory

    uid = _to_uuid(user_id)
    if uid is None:
        raise NotHalted
    now = utc_now()
    async with async_session_factory()() as session:
        row = (
            await session.execute(
                select(CircuitBreakerState).where(CircuitBreakerState.user_id == uid).with_for_update()
            )
        ).scalar_one_or_none()
        if row is None or row.status != "halted":
            raise NotHalted
        previous = {
            "status": row.status,
            "reason": row.halt_reason,
            "haltedAt": row.halted_at.isoformat() if row.halted_at else None,
            "drawdownPct": float(row.halt_observed_drawdown_pct)
            if row.halt_observed_drawdown_pct is not None
            else None,
        }
        await session.execute(
            update(CircuitBreakerState)
            .where(CircuitBreakerState.user_id == uid)
            .values(status="manual_override", acknowledged_at=now, acknowledged_by_user_id=uid)
        )
        session.add(
            PlatformSettingAudit(
                key=reset_key(user_id),
                old_value="halted",
                new_value=json.dumps({"note": note, "previous": previous}),
                changed_by=by,
                changed_at=now,
            )
        )
        await session.commit()
    logger.warning("circuit_breaker: ADMIN %s reset the halt for %s: %s", by, uid, note)


async def last_reset(user_id: str) -> dict | None:
    """Most recent manual reset (who, when, note, previous state), or None."""
    import json

    from sqlalchemy import select

    from engine.db.models import PlatformSettingAudit
    from engine.db.session import async_session_factory

    async with async_session_factory()() as session:
        row = (
            await session.execute(
                select(PlatformSettingAudit)
                .where(PlatformSettingAudit.key == reset_key(user_id))
                .order_by(PlatformSettingAudit.changed_at.desc())
                .limit(1)
            )
        ).scalar_one_or_none()
    if row is None:
        return None
    try:
        body = json.loads(row.new_value)
    except ValueError:
        body = {}
    return {"by": row.changed_by, "at": row.changed_at, "note": body.get("note"), "previous": body.get("previous")}
