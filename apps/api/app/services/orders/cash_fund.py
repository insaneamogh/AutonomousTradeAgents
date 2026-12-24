"""Keeps idle cash in SPY and a tenth of the account in cash.

The owner asked for this on 2026-12-22. SPY is the only symbol allowed past the
per-position limit, only through this module, and only on a paper account that
allowed automatic trades. Every order still passes the risk engine, so a halt
stops buying. docs/STRATEGY_RESULTS.md, "The whole desk as one account", has what
this earned in tests.

Whatever SPY the account holds is treated as cash: it takes no trade's place and
is sold when trades need the money.
"""

from __future__ import annotations

import logging
import os
import uuid
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import select

from app.services.broker.broker_store import BrokerConnectionRecord
from app.services.broker.broker_use import with_broker_client
from engine.risk import RiskCaps, RiskContext, RiskProposal, evaluate
from engine.risk import Side as RiskSide

logger = logging.getLogger("api.cash_fund")

SYMBOL = "SPY"
RESERVE_PCT = 10.0
BUY_STEP_PCT = 2.0
SELL_STEP_PCT = 1.0
"""Smaller differences are left alone, so prices moving a little cost nothing."""


def enabled() -> bool:
    return os.environ.get("DESK_CASH_FUND", "").strip().upper() == SYMBOL


def investable(equity: float) -> float:
    """What trades and SPY may use together."""
    return equity * (1 - RESERVE_PCT / 100)


def without_cash_fund(context: RiskContext) -> RiskContext:
    """The book a new trade is judged against: SPY held as cash is not a position."""
    if not enabled():
        return context
    return replace(context, open_positions=tuple(
        p for p in context.open_positions if p.is_option or p.symbol.upper() != SYMBOL))


def order_for(equity: float, held_qty: int, price: float, trades: float, *, falling: bool = False) -> int:
    """Signed SPY shares to trade. ``trades`` is every other long position plus
    orders still on their way. In a falling market idle money is cash, so all SPY goes."""
    if falling:
        return -held_qty
    held = held_qty * price
    gap = max(0.0, investable(equity) - trades) - held
    if gap > equity * BUY_STEP_PCT / 100:
        return int(gap // price)
    if gap < -equity * SELL_STEP_PCT / 100:
        return -min(held_qty, int(-gap // price) + 1)
    return 0


async def _on_the_way(session: Any, uid: uuid.UUID) -> float:
    """Dollars promised to approved or waiting trades that have not filled yet."""
    from engine.db.models import AgentDecision as D

    rows = (await session.execute(select(D).where(
        D.user_id == uid, D.risk_approved.is_(True), D.fill_qty.is_(None), D.closed_at.is_(None),
        D.triggered_at >= datetime.now(UTC) - timedelta(hours=1),
    ))).scalars().all()
    waiting = [d.proposal or {} for d in rows if d.user_response in (None, "approved")]
    return sum(float(p.get("estimatedNotional") or 0) for p in waiting if p.get("side") == "BUY")


async def _busy(session: Any, uid: uuid.UUID) -> bool:
    from app.services.orders.order_sync import OPEN_ORDER_STATUSES
    from engine.db.models import Order

    return (await session.execute(select(Order.id).where(
        Order.user_id == uid, Order.symbol == SYMBOL, Order.is_option.is_(False),
        Order.status.in_(OPEN_ORDER_STATUSES),
        Order.submitted_at >= datetime.now(UTC) - timedelta(minutes=10),
    ).limit(1))).scalar_one_or_none() is not None


async def rebalance(
    conn: BrokerConnectionRecord, price: float, *, session_factory: Any, falling: bool = False,
) -> dict[str, Any] | None:
    """Buy or sell SPY toward its target. Returns the order made, or None. ``falling`` is the
    desk's market state: SPY closed over 2% under its 200-day average. The owner asked on
    2026-12-24 for cash then."""
    from app.services.orders.executor import _build_risk_context
    from app.services.orders.order_store import (
        mark_order_submit_failed,
        persist_order_result,
        persist_unlinked_order_submit,
    )
    from app.services.platform.trading_mode import live_trading_state, trading_mode
    from broker.types import OrderRequest, OrderType, Side, TimeInForce

    if not (enabled() and price > 0 and conn.is_paper and conn.auto_approve_consent
            and trading_mode() == "paper" and not (await live_trading_state()).enabled):
        return None
    uid = uuid.UUID(conn.user_id)
    async with session_factory() as session:
        if await _busy(session, uid):
            return None
        waiting = await _on_the_way(session, uid)

    async with with_broker_client(conn.user_id, broker="alpaca", is_paper=True) as (broker, live):
        context = await _build_risk_context(broker, user_id=conn.user_id, source="alpaca")
        held = sum(p.qty for p in context.open_positions if not p.is_option and p.symbol.upper() == SYMBOL)
        trades = sum(p.market_value for p in without_cash_fund(context).open_positions if p.qty > 0)
        qty = order_for(context.account_equity, max(0, held), price, trades + waiting, falling=falling)
        if qty == 0:
            return None
        buying = qty > 0
        limit = 100 - RESERVE_PCT
        decision = evaluate(
            RiskProposal(symbol=SYMBOL, side=RiskSide.BUY if buying else RiskSide.SELL, qty=abs(qty),
                         estimated_notional=round(abs(qty) * price, 2), last_price=price, confidence=1.0),
            context,
            replace(RiskCaps.from_env(), max_position_pct=limit, max_single_name_pct=limit, max_sector_pct=limit),
        )
        if not decision.approved:
            logger.info("cash fund: %s", decision.reason)
            return None
        size = abs(qty) if decision.adjusted_qty is None else decision.adjusted_qty
        client_id = f"cash-fund-{uuid.uuid4()}"
        side = Side.BUY if buying else Side.SELL
        row = await persist_unlinked_order_submit(
            user_id=conn.user_id, broker_connection_id=live.id, client_order_id=client_id, symbol=SYMBOL,
            side=side.value, qty=size, is_paper=True, order_type=OrderType.MARKET.value)
        try:
            order = await broker.place_order(OrderRequest(
                symbol=SYMBOL, side=side, qty=size, order_type=OrderType.MARKET,
                time_in_force=TimeInForce.DAY, client_order_id=client_id))
        except Exception as exc:
            await mark_order_submit_failed(row, exc)
            raise
        if row is not None:
            await persist_order_result(order_row_id=row, broker_order=order)
    logger.info("cash fund: %s %d SPY", side.value, size)
    return {"side": side.value, "qty": size, "price": round(price, 2)}
