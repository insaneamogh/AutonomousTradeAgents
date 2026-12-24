"""Order persistence — the audit link between a decision and the broker.

Write discipline (matches the ``orders`` table docstring in engine.db.models):

  1. ``persist_order_submit`` / ``persist_linked_order_submit`` /
     ``persist_unlinked_order_submit``  BEFORE the broker call. Inserts the
     row with status='pending' keyed on our ``client_order_id``. A retry of
     the same proposal hits ON CONFLICT DO NOTHING and returns the EXISTING
     row id, so the (executor retry → broker dedupe) path stays idempotent
     end to end. The three differ only in how ``agent_decision_id`` gets
     resolved: from a proposal lookup, from an already-known decision (the
     position manager's agent/manual closes), or always NULL (a close for
     a position with no decision behind it at all — see
     ``position_manager.close_unmanaged_position_now``). All three share
     the actual INSERT via the private ``_insert_pending_order_row``.
  2. ``persist_order_result``  AFTER the broker acknowledges. Updates
     broker_order_id / status / fills, and pushes fill_qty + fill_avg_price
     up to the originating ``agent_decisions`` row.

Failure semantics — decided with the audit-first product rule in mind:

  - Every ``persist_*_order_submit`` raising must FAIL CLOSED in the
    caller: an order the DB doesn't know about is an audit-chain break, so
    the executor refuses to place it.
  - ``persist_order_result`` raising is logged and swallowed by the caller:
    the order already exists at the broker; the order-poller reconciles the
    row on its next pass.

All three submit functions return ``None`` / no-op when Postgres is
inactive (MockStore dev mode) — there is no orders table to write.

The two reads the executor makes against ``agent_decisions`` at execution
time — the council inputs the risk re-run needs, and the compare-and-swap
execution claim that makes a double-approve safe — used to live here too;
they now live in the sibling modules ``decision_risk.py`` and
``execution_claim.py`` respectively.
"""

from __future__ import annotations

import logging
import uuid
from decimal import Decimal
from typing import TYPE_CHECKING

from app.core.ids import to_uuid as _to_uuid
from engine.env import env_flag

if TYPE_CHECKING:
    from app.schemas.approvals import ApprovalProposalDto
    from app.services.orders.overlap import Exposure
    from broker.types import Order as BrokerOrder

logger = logging.getLogger("api.order_store")


async def persist_order_submit(
    *,
    user_id: str,
    broker_connection_id: str,
    proposal: ApprovalProposalDto,
    client_order_id: str,
    qty: int,
    is_paper: bool,
    exposure: Exposure | None = None,
) -> uuid.UUID | None:
    """Insert the pending ``orders`` row. Returns the row id (existing row's
    id on an idempotent retry), or None when Postgres is inactive.

    Raises on DB failure — the executor treats that as fail-closed.
    """
    if not env_flag("USE_POSTGRES"):
        return None

    uid = _to_uuid(user_id)
    conn_id = _to_uuid(broker_connection_id)
    if uid is None or conn_id is None:
        raise ValueError(
            f"persist_order_submit: non-UUID user_id={user_id!r} "
            f"or broker_connection_id={broker_connection_id!r}"
        )

    from sqlalchemy import select
    from sqlalchemy.dialects.postgresql import insert as pg_insert

    from engine.db.models import AgentDecision, Order
    from engine.db.session import async_session_factory

    factory = async_session_factory()
    async with factory() as session:
        if exposure is not None:
            await exposure.reserve(session, uid, conn_id, proposal.symbol, client_order_id)
        decision_stmt = (
            select(AgentDecision.id)
            .where(AgentDecision.user_id == uid, AgentDecision.proposal["id"].astext == proposal.id)
            .limit(1)
        )
        decision_id = (await session.execute(decision_stmt)).scalar_one_or_none()
        if decision_id is None:
            # MockStore-era proposals (or in-memory pending queue) have no
            # decision row. The order is still recorded — just unlinked.
            logger.warning(
                "order_store: no agent_decisions row for proposal=%s — order will be unlinked",
                proposal.id,
            )

        stmt = (
            pg_insert(Order)
            .values(
                id=uuid.uuid4(),
                user_id=uid,
                broker_connection_id=conn_id,
                agent_decision_id=decision_id,
                client_order_id=client_order_id,
                symbol=proposal.symbol,
                side=proposal.side,
                qty=qty,
                order_type=proposal.order_type,
                limit_price=(
                    Decimal(str(proposal.limit_price))
                    if proposal.limit_price is not None
                    else None
                ),
                stop_price=(
                    Decimal(str(proposal.stop_loss))
                    if proposal.stop_loss is not None
                    else None
                ),
                status="pending",
                is_paper=is_paper,
                is_option=proposal.is_option,
                multiplier=proposal.multiplier,
                option_action=proposal.option_action,
            )
            .on_conflict_do_nothing(constraint="uq_orders_client_order_id")
        )
        await session.execute(stmt)
        await session.commit()

        row_id_stmt = select(Order.id).where(Order.client_order_id == client_order_id)
        row_id = (await session.execute(row_id_stmt)).scalar_one()

    logger.info(
        "order_store: pending order persisted id=%s client_order_id=%s decision=%s",
        row_id, client_order_id, decision_id,
    )
    return row_id


async def _insert_pending_order_row(
    *,
    user_id: uuid.UUID,
    broker_connection_id: uuid.UUID,
    decision_id: uuid.UUID | None,
    client_order_id: str,
    symbol: str,
    side: str,
    qty: int,
    is_paper: bool,
    order_type: str,
    is_option: bool,
    multiplier: int,
    option_action: str | None,
    limit_price: float | None = None,
    stop_price: float | None = None,
    time_in_force: str = "DAY",
) -> uuid.UUID:
    """Shared INSERT body for ``persist_linked_order_submit`` and
    ``persist_unlinked_order_submit`` — identical row shape, differing only
    in whether ``agent_decision_id`` names a real decision or is NULL.
    Callers have already resolved ``USE_POSTGRES`` and validated the uuids
    before reaching here."""
    from sqlalchemy import select
    from sqlalchemy.dialects.postgresql import insert as pg_insert

    from engine.db.models import Order
    from engine.db.session import async_session_factory

    factory = async_session_factory()
    async with factory() as session:
        stmt = (
            pg_insert(Order)
            .values(
                id=uuid.uuid4(),
                user_id=user_id,
                broker_connection_id=broker_connection_id,
                agent_decision_id=decision_id,
                client_order_id=client_order_id,
                symbol=symbol,
                side=side,
                qty=qty,
                order_type=order_type,
                status="pending",
                is_paper=is_paper,
                is_option=is_option,
                multiplier=multiplier,
                option_action=option_action,
                limit_price=limit_price,
                stop_price=stop_price,
                time_in_force=time_in_force,
            )
            .on_conflict_do_nothing(constraint="uq_orders_client_order_id")
        )
        await session.execute(stmt)
        await session.commit()

        row_id_stmt = select(Order.id).where(Order.client_order_id == client_order_id)
        return (await session.execute(row_id_stmt)).scalar_one()


async def persist_linked_order_submit(
    *,
    user_id: str,
    broker_connection_id: str,
    decision_id: uuid.UUID,
    client_order_id: str,
    symbol: str,
    side: str,
    qty: int,
    is_paper: bool,
    order_type: str = "MARKET",
    is_option: bool = False,
    multiplier: int = 1,
    option_action: str | None = None,
    limit_price: float | None = None,
    stop_price: float | None = None,
    time_in_force: str = "DAY",
) -> uuid.UUID | None:
    """Pending ``orders`` row for an order that already knows its decision
    (the position manager's agent/manual closes). Same idempotency +
    fail-closed semantics as ``persist_order_submit``."""
    if not env_flag("USE_POSTGRES"):
        return None

    uid = _to_uuid(user_id)
    conn_id = _to_uuid(broker_connection_id)
    if uid is None or conn_id is None:
        raise ValueError(
            f"persist_linked_order_submit: non-UUID user_id={user_id!r} "
            f"or broker_connection_id={broker_connection_id!r}"
        )

    return await _insert_pending_order_row(
        user_id=uid,
        broker_connection_id=conn_id,
        decision_id=decision_id,
        client_order_id=client_order_id,
        symbol=symbol,
        side=side,
        qty=qty,
        is_paper=is_paper,
        order_type=order_type,
        is_option=is_option,
        multiplier=multiplier,
        option_action=option_action,
        limit_price=limit_price,
        stop_price=stop_price,
        time_in_force=time_in_force,
    )


async def mark_order_submit_failed(
    order_row_id: uuid.UUID | None, exc: BaseException | None = None
) -> None:
    """Move a ``pending`` row whose broker submit RAISED to ``rejected``.

    Without this the row stays ``pending`` with no ``broker_order_id``
    forever. ``order_sync`` never polls it (it needs a broker id to ask
    about), and ``pending`` is in ``IN_FLIGHT_STATUSES``, so the position
    manager reads "a close is already in flight" and skips the position on
    every later tick, silently disabling its stop, trail and time exits.
    Only touches a row that is still ``pending`` with no broker id, so it
    can never overwrite a status the broker actually reported."""
    if order_row_id is None or not env_flag("USE_POSTGRES"):
        return
    from sqlalchemy import update

    from engine.db.models import Order
    from engine.db.session import async_session_factory

    factory = async_session_factory()
    async with factory() as session:
        await session.execute(
            update(Order)
            .where(Order.id == order_row_id)
            .where(Order.status == "pending")
            .where(Order.broker_order_id.is_(None))
            .values(status="rejected",
                    rejected_reason=f"{type(exc).__name__}: {exc}"[:500] if exc else None)
        )
        await session.commit()


async def persist_unlinked_order_submit(
    *,
    user_id: str,
    broker_connection_id: str,
    client_order_id: str,
    symbol: str,
    side: str,
    qty: int,
    is_paper: bool,
    order_type: str = "MARKET",
    is_option: bool = False,
    multiplier: int = 1,
    option_action: str | None = None,
) -> uuid.UUID | None:
    """Pending ``orders`` row for a close with NO agent decision behind it
    AT ALL (``position_manager.close_unmanaged_position_now`` — a position
    opened outside this app, or predating this deployment's decision
    history). ``agent_decision_id`` is always NULL here.

    Unlike ``persist_order_submit``'s "unlinked" branch — which logs a
    WARNING because it expected to find a matching decision and didn't —
    the absence here is by construction, not a data gap: an unmanaged
    position has no decision row to link to, ever. This IS the audit
    signal that distinguishes a user-initiated close of an unmanaged
    position from every other close this module persists: an agent close
    or a decision-linked manual close both carry `agent_decision_id` +
    a `close_reason` stamped on that decision; this row carries neither,
    by design. Same idempotency + fail-closed semantics as the other two
    ``persist_*_order_submit`` functions.
    """
    if not env_flag("USE_POSTGRES"):
        return None

    uid = _to_uuid(user_id)
    conn_id = _to_uuid(broker_connection_id)
    if uid is None or conn_id is None:
        raise ValueError(
            f"persist_unlinked_order_submit: non-UUID user_id={user_id!r} "
            f"or broker_connection_id={broker_connection_id!r}"
        )

    return await _insert_pending_order_row(
        user_id=uid,
        broker_connection_id=conn_id,
        decision_id=None,
        client_order_id=client_order_id,
        symbol=symbol,
        side=side,
        qty=qty,
        is_paper=is_paper,
        order_type=order_type,
        is_option=is_option,
        multiplier=multiplier,
        option_action=option_action,
    )


async def persist_order_result(
    *,
    order_row_id: uuid.UUID,
    broker_order: BrokerOrder,
) -> None:
    """Update the row with the broker's acknowledgement + propagate fills to
    the decision. Caller logs-and-continues on raise (order already placed;
    the order poller heals the row on its next pass)."""
    if not env_flag("USE_POSTGRES"):
        return

    from sqlalchemy import select, update

    from engine.db.models import AgentDecision, Order
    from engine.db.session import async_session_factory

    status = (
        broker_order.status.value
        if hasattr(broker_order.status, "value")
        else str(broker_order.status)
    )
    avg_price = (
        Decimal(str(broker_order.avg_fill_price))
        if broker_order.avg_fill_price is not None
        else None
    )

    factory = async_session_factory()
    async with factory() as session:
        await session.execute(
            update(Order)
            .where(Order.id == order_row_id)
            .values(
                broker_order_id=broker_order.broker_order_id,
                status=status,
                filled_qty=broker_order.filled_qty,
                avg_fill_price=avg_price,
                filled_at=broker_order.filled_at,
                raw_response=dict(broker_order.raw) if broker_order.raw else None,
            )
        )

        if broker_order.filled_qty and avg_price is not None:
            row_stmt = select(Order.agent_decision_id, Order.side).where(Order.id == order_row_id)
            linked = (await session.execute(row_stmt)).one_or_none()
            decision = (
                await session.get(AgentDecision, linked.agent_decision_id)
                if linked is not None and linked.agent_decision_id is not None
                else None
            )
            # Only an ENTRY fill heals the decision's entry columns. A close
            # that fills at acknowledgement used to land here too and
            # overwrite the entry price with the exit price, after which
            # every P&L computed for that decision was wrong. An exit fill
            # (and the stop placement an entry fill triggers) is order_sync's
            # job: _catch_up_filled_at_ack runs the same lifecycle a polled
            # fill gets, on the next tick, after the approval has recorded
            # exit_mode.
            entry_side = str(((decision.proposal if decision else None) or {}).get("side", "BUY"))
            if decision is not None and linked.side == entry_side:
                decision.fill_qty = broker_order.filled_qty
                decision.fill_avg_price = avg_price

        await session.commit()

    logger.info(
        "order_store: order %s updated — status=%s filled=%d",
        order_row_id, status, broker_order.filled_qty,
    )
