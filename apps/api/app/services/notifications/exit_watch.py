"""Read reconciled paper exits. No broker orders or model calls."""

import asyncio
import logging
import re
from uuid import UUID

from sqlalchemy import text

from app.services.notifications import notifications
from engine.db import async_session_factory

log = logging.getLogger(__name__)
REASONS = {
    "agent_time": "Holding period ended",
    "agent_signal": "A later council decision signaled sell",
    "agent_expiry": "Exit ahead of expiration",
    "agent_stop": "Stop loss reached",
    "agent_target": "Profit target reached",
    "bracket_stop": "Broker stop loss filled",
    "bracket_target": "Broker profit target filled",
}


async def collect(factory, owner: UUID) -> int:
    # Catch up after deploys. Only the winning worker may fan out a new notice.
    async with factory() as session, session.begin():
        ids = (
            (
                await session.execute(
                    text("""
            INSERT INTO exit_notices (decision_id)
            SELECT d.id FROM agent_decisions d
            WHERE d.user_id = :owner AND d.approval_mode = 'auto' AND d.exit_mode = 'agent'
              AND d.closed_at >= now() - interval '7 days' AND d.closed_at <= now()
              AND d.realized_pnl IS NOT NULL AND d.fill_qty > 0
              AND d.close_reason = ANY(:reasons)
              AND EXISTS (SELECT 1 FROM orders o WHERE o.agent_decision_id=d.id
                          AND o.user_id=d.user_id AND o.is_paper AND o.filled_qty>0)
              AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.agent_decision_id=d.id AND NOT o.is_paper)
            ON CONFLICT DO NOTHING RETURNING decision_id
        """),
                    {"owner": owner, "reasons": list(REASONS)},
                )
            )
            .scalars()
            .all()
        )
    if ids:
        notifications.schedule_position_event_notification(
            user_id=str(owner),
            title="Morrow · Paper trade closed",
            body="Open your Journal for the entry signal, exit reason and realized P&L.",
        )
        from app.services.notifications.iphone import notify

        await notify(factory, owner, ids)
    return len(ids)


async def collect_all() -> int:
    from app.services.broker.broker_store import get_broker_store

    accounts = await get_broker_store().list_active_connections_by_broker("alpaca")
    count = 0
    for user in {a.user_id for a in accounts if a.is_paper}:
        try:
            count += await collect(async_session_factory(), UUID(str(user)))
        except Exception:
            log.exception("Paper exit check failed for one account")
    return count


async def watch() -> None:
    while True:
        try:
            count = await collect_all()
            log.info("Paper exit monitor: %d new notices, next check in 30 minutes", count)
        except Exception:
            log.exception("Paper exit monitor failed")
        await asyncio.sleep(1800)


def signal_text(signal: str | None, strategy: str | None) -> str:
    """Render stored signals for both Journal and Apple push without changing the audit log."""
    label = signal or strategy or "Agent entry"
    label = re.sub(
        r"trend_regime=(uptrend|downtrend|sideways), wants \1\b",
        lambda m: f"Trend matched ({m[1]})",
        label,
        flags=re.I,
    )
    label = re.sub(r"trend_regime=([\w-]+), wants ([\w-]+)", r"Trend: \1, expected \2", label)
    label = re.sub(
        r"(above|below) the (\d+)-DMA by [+-]?(\d+(?:\.\d+)?)%",
        r"\3% \1 the \2-day average",
        label,
        flags=re.I,
    )
    label = re.sub(
        r"\b(sma|ema|rsi|atr|macd|vwap)\b", lambda m: m[1].upper(), label.replace("_", " ")
    )
    return label[:1].upper() + label[1:]


async def recent(factory, owner: UUID, ids: list[UUID] | None = None) -> list[dict]:
    async with factory() as session:
        rows = (
            (
                await session.execute(
                    text("""
            SELECT d.id,d.symbol,d.closed_at,d.selected_strategy,d.realized_pnl,d.close_reason,
                   d.reasoning #>> '{strategy_fit,winner,summary}' AS signal
            FROM exit_notices n JOIN agent_decisions d ON d.id=n.decision_id
            WHERE d.user_id=:owner AND (:all_rows OR d.id = ANY(:ids)) ORDER BY d.closed_at DESC LIMIT :count
        """),
                    {
                        "owner": owner,
                        "all_rows": ids is None,
                        "ids": ids or [],
                        "count": len(ids) if ids is not None else 5,
                    },
                )
            )
            .mappings()
            .all()
        )
    return [
        {
            "id": str(r.id),
            "symbol": r.symbol,
            "closedAt": r.closed_at.isoformat(),
            "signal": signal_text(r.signal, r.selected_strategy),
            "exit": REASONS.get(r.close_reason, "Agent exit"),
            "pnl": float(r.realized_pnl),
        }
        for r in rows
    ]
