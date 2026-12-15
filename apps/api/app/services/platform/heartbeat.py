"""Task heartbeats, kept in platform_settings so a restart or a second worker
cannot make a stale task look current. A failed write never touches the tick."""

import asyncio
import logging
import time
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from engine.env import env_flag

logger = logging.getLogger("api.heartbeat")

PREFIX = "hb."
WRITE_EVERY_S = 60.0
LABELS = {
    "reconciler": "Reconciler",
    "order_sync": "Order sync",
    "position_manager": "Position manager",
}
_written: dict[str, float] = {}
_pending: set[asyncio.Task] = set()


def _key(task: str) -> str:
    return PREFIX + task.strip().lower().replace(" ", "_")


async def _persist(key: str, at: datetime) -> None:
    from engine.db.models import PlatformSetting
    from engine.db.session import async_session_factory

    try:
        async with async_session_factory()() as db:
            stmt = insert(PlatformSetting).values(key=key, value=at.isoformat(), updated_by="heartbeat", updated_at=at)
            await db.execute(
                stmt.on_conflict_do_update(
                    index_elements=["key"],
                    set_={"value": stmt.excluded.value, "updated_at": stmt.excluded.updated_at},
                )
            )
            await db.commit()
    except Exception:
        _written.pop(key, None)  # retry on the next tick instead of waiting a minute
        logger.warning("heartbeat write failed for %s", key, exc_info=True)


def completed(task: str) -> None:
    """Record that a task just finished. Sync and non-raising; the write is throttled."""
    try:
        if not env_flag("USE_POSTGRES"):
            return
        key, now = _key(task), time.monotonic()
        if now - _written.get(key, float("-inf")) < WRITE_EVERY_S:
            return
        _written[key] = now
        job = asyncio.get_running_loop().create_task(_persist(key, datetime.now(UTC)))
        _pending.add(job)
        job.add_done_callback(_pending.discard)
    except Exception:
        logger.warning("heartbeat skipped for %s", task, exc_info=True)


async def read_all(db) -> dict[str, datetime | None]:
    """Last recorded completion per known task; None when never recorded."""
    from engine.db.models import PlatformSetting

    rows = (await db.execute(select(PlatformSetting.key, PlatformSetting.value).where(
        PlatformSetting.key.like(PREFIX + "%")))).all()
    stored = {k: v for k, v in rows}
    result: dict[str, datetime | None] = {}
    for name in LABELS:
        try:
            result[name] = datetime.fromisoformat(stored[PREFIX + name])
        except (KeyError, ValueError):
            result[name] = None
    return result
