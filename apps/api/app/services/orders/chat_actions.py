"""Only explicit user commands can prepare a paper action. No model-generated orders."""

from __future__ import annotations

import re
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Literal
from uuid import UUID, uuid4

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, StrictBool
from sqlalchemy import delete, func
from sqlalchemy.dialects.postgresql import insert

from app.middleware.auth import AuthedUser
from app.schemas.approvals import ApprovalProposalDto
from app.services.council.store import get_store
from app.services.orders.decision_risk import load_decision_risk_row
from app.services.orders.executor import ExecutorError, execute_proposal
from app.services.orders.position_manager import close_position_now
from app.services.orders.positions_service import list_open_positions
from app.services.orders.provenance import execution_account, needs_entry_review
from app.services.platform.trading_mode import live_trading_state, trading_mode
from broker.types import OccSymbol
from engine.db import async_session_factory
from engine.db.models.council import AgentDecision, ChatActionPreview
from engine.env import env_flag
from engine.risk.markets import broker_for_symbol

_COMMAND = re.compile(
    r"(?:please |can you |could you )?(approve|decline|reject|close|exit|buy|sell) "
    r"(?:(?:my|the|paper|pending|proposal|position|order|for|in) )*"
    r"(?:(\d+) (?:shares? (?:of )?)?)?\$?([a-z][a-z0-9.-]{0,12})"
    r"(?: (?:paper |pending )?(?:order|position|proposal|trade))?[.!?]?",
    re.I | re.ASCII,
)


class Confirmation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    token: UUID
    confirm: StrictBool


class Preview(BaseModel):
    token: UUID
    title: str
    detail: str
    expires_at: datetime


class Action(BaseModel):
    kind: Literal["approve", "decline", "close"]
    symbol: str
    target: str
    connection: str
    signed_qty: int
    proposal: ApprovalProposalDto | None = None


class Unavailable(ValueError):
    """Safe explanation for the requester."""


def option_debit(p: ApprovalProposalDto) -> Decimal | None:
    contract = OccSymbol.try_parse(p.occ_symbol or "")
    if (
        not contract
        or not p.is_option
        or p.side != "BUY"
        or p.option_action != "buy_to_open"
        or p.order_type != "LIMIT"
        or p.qty <= 0
        or p.multiplier != 100
        or not p.limit_price
        or not 0 < p.limit_price < float("inf")
        or contract.underlying != p.symbol
        or contract.contract_type != p.contract_type
        or contract.expiry != p.expiry_date
        or contract.strike != p.strike
        or contract.expiry <= datetime.now(UTC).date()
    ):
        return None
    return Decimal(str(p.limit_price)) * p.qty * p.multiplier


async def _resolve(
    uid: str, verb: str, symbol: str, requested: int | None = None, *, occ: str | None = None
) -> Action:
    if (
        trading_mode() != "paper"
        or (await live_trading_state()).enabled
        or broker_for_symbol(symbol) != "alpaca"
    ):
        raise Unavailable("Chat actions require Alpaca paper mode with live trading off.")
    store = get_store()
    account = await store.get_account(uid, "alpaca")
    connection = account.connection_id
    if account.status != "connected" or not account.is_paper or not connection:
        raise Unavailable("Connect your Alpaca paper account before requesting an action.")
    if verb in {"close", "exit"}:
        rows = [
            p for p in await list_open_positions(uid) if p.symbol == symbol and p.status == "open"
        ]
        if len(rows) != 1 or not rows[0].managed or rows[0].is_option or not rows[0].decision_id:
            raise Unavailable(
                "I need one open, agent-managed paper equity position for that symbol. Check Portfolio."
            )
        position = rows[0]
        async with async_session_factory()() as db:
            row = await db.get(AgentDecision, UUID(str(position.decision_id)))
            source = (
                execution_account(row.reasoning or {}, broker="alpaca")
                if row and row.user_id == UUID(uid)
                else None
            )
        action = Action(
            kind="close",
            symbol=symbol,
            connection=connection,
            target=str(position.decision_id),
            signed_qty=position.qty if position.direction == "long" else -position.qty,
        )
    else:
        matches = [
            p
            for p in await store.list_pending(uid)
            if p.symbol == symbol and (occ is None or p.occ_symbol == occ)
        ]
        if occ:
            if len(matches) != 1 or option_debit(matches[0]) is None:
                raise Unavailable(
                    "No matching pending long option limit proposal. Check the Ledger."
                )
        elif len(matches) != 1 or matches[0].is_option or matches[0].occ_symbol:
            raise Unavailable(
                "I need exactly one pending equity proposal for that symbol. Check the Ledger. To exit a position, type “Close” and its ticker."
            )
        proposal = matches[0]
        if verb in {"buy", "sell"} and verb.upper() != proposal.side:
            raise Unavailable("The pending proposal has a different side. Check the Ledger.")
        row_risk = await load_decision_risk_row(user_id=uid, proposal_id=proposal.id)
        if (
            row_risk
            and verb not in {"decline", "reject"}
            and needs_entry_review(row_risk.reasoning)
        ):
            raise Unavailable("Run a fresh council review before approving this proposal.")
        source = (
            execution_account(row_risk.reasoning, broker="alpaca")
            if row_risk and str(row_risk.decision_id) == proposal.decision_id
            else None
        )
        action = Action(
            kind="decline" if verb in {"decline", "reject"} else "approve",
            symbol=symbol,
            connection=connection,
            target=proposal.id,
            proposal=proposal,
            signed_qty=proposal.qty if proposal.side == "BUY" else -proposal.qty,
        )
    if not source or not source.is_paper or source.connection_id != connection:
        raise Unavailable(
            "I couldn’t verify this trade against your connected Alpaca paper account."
        )
    if not action.signed_qty or (requested is not None and requested != abs(action.signed_qty)):
        raise Unavailable(
            "The quantity differs. Chat supports only the exact proposal or full position."
        )
    return action


async def preview(user: AuthedUser, question: str) -> Preview | None:
    option = re.fullmatch(r"Review contract ([A-Z0-9.]+) up to \$([0-9]{1,9}\.[0-9]{2})", question)
    if option:
        parsed = OccSymbol.try_parse(option[1])
        if not parsed:
            raise Unavailable("Check the exact contract in the Ledger.")
        action = await _resolve(user.id, "approve", parsed.underlying, occ=parsed.raw)
        if not action.proposal or option_debit(action.proposal) != Decimal(option[2]):
            raise Unavailable("The total premium changed. Request another preview.")
        return await _preview(user, action)
    match = _COMMAND.fullmatch(question)
    if not match:
        return None
    verb, qty, symbol = match.groups()
    symbol = symbol.rstrip(".")
    if symbol.lower() in {"all", "everything", "it", "them", "this", "that", "my"}:
        raise Unavailable("Specify one ticker at a time, for example “Close DRAM”.")
    action = await _resolve(user.id, verb.lower(), symbol.upper(), int(qty) if qty else None)
    return await _preview(user, action)


async def _preview(user: AuthedUser, action: Action) -> Preview:
    expires = datetime.now(UTC) + timedelta(minutes=2)
    if p := action.proposal:
        if p.expires_at:
            expires = min(expires, p.expires_at)
        title = f"{action.kind.capitalize()} {p.side} {p.qty} {p.symbol}"
        price = f" at ${p.limit_price:.2f}" if p.limit_price is not None else ""
        detail = f"{p.order_type.title()}{price} · Est. ${p.estimated_notional:,.2f}"
        if p.is_option:
            title = f"Buy to open {p.qty} × {p.occ_symbol}"
            detail = f"Limit ${p.limit_price:.2f} · Maximum premium ${option_debit(p):.2f} before fees. You can lose the full premium. Agent exits have no broker stop."
        elif action.kind == "approve":
            detail += " · Agent exits"
            if p.stop_loss is not None:
                detail += f" · Stop ${p.stop_loss:.2f}"
            if p.target_price is not None:
                detail += f" · Target ${p.target_price:.2f}"
            detail += ". Risk checks may reduce or block the order."
        else:
            detail += ". Declining removes the proposal without placing an order."
    else:
        side = "Sell" if action.signed_qty > 0 else "Buy to cover"
        title = f"{side} {abs(action.signed_qty)} {action.symbol}"
        detail = "Close the full position at market. Resting orders for this ticker will be cancelled. Fill price may vary."
    token = uuid4()
    values = dict(token=token, action=action.model_dump(mode="json"), expires_at=expires)
    async with async_session_factory()() as db:
        stmt = insert(ChatActionPreview).values(user_id=UUID(user.id), **values)
        await db.execute(stmt.on_conflict_do_update(index_elements=["user_id"], set_=values))
        await db.commit()
    return Preview(token=token, title=title, detail=detail, expires_at=expires)


async def _consume(uid: str, token: UUID) -> Action:
    async with async_session_factory()() as db:
        row = await db.scalar(
            delete(ChatActionPreview)
            .where(
                ChatActionPreview.user_id == UUID(uid),
                ChatActionPreview.token == token,
                ChatActionPreview.expires_at > func.now(),
            )
            .returning(ChatActionPreview.action)
        )
        await db.commit()
    if not row:
        raise HTTPException(
            409, "This preview expired or was replaced. Check your ledger before continuing."
        )
    return Action.model_validate(row)


async def confirm(user: AuthedUser, body: Confirmation) -> str:
    if not env_flag("USE_POSTGRES"):
        raise HTTPException(503, "Account ledger unavailable.")
    action = await _consume(user.id, body.token)
    if not body.confirm:
        return "Cancelled. No action was taken."
    try:
        fresh = await _resolve(
            user.id,
            action.kind,
            action.symbol,
            occ=action.proposal.occ_symbol if action.proposal else None,
        )
    except Unavailable as exc:
        raise HTTPException(409, str(exc)) from exc
    if fresh != action:
        raise HTTPException(409, "The account or trade changed. Request a new preview.")
    if action.kind == "decline":
        result = await get_store().decide(action.target, "declined", user_id=user.id)
        if not result:
            raise HTTPException(409, "That proposal is no longer pending.")
        return f"Declined the {action.symbol} paper proposal."
    if action.kind == "close":
        result = await close_position_now(
            user_id=user.id,
            decision_id=action.target,
            session_factory=async_session_factory(),
            paper_confirmation=(action.connection, action.symbol, action.signed_qty),
        )
        if not result["closed"]:
            raise HTTPException(
                409, "Couldn’t submit this close. Check the position and outstanding orders."
            )
        return f"Submitted a paper close for {action.symbol}. Check Portfolio for the fill."
    assert action.proposal is not None
    try:
        receipt = await execute_proposal(
            user_id=user.id,
            proposal_id=action.target,
            exit_mode="agent",
            paper_confirmation=(action.connection, action.proposal),
        )
    except ExecutorError as exc:
        raise HTTPException(409, "Proposal unavailable. Check the ledger.") from exc
    if receipt.risk_blocked or receipt.order is None:
        return f"Order blocked. {receipt.risk_reason or 'Check the ledger.'}"
    order = receipt.order
    return f"Paper order · {order.side} {order.qty} {order.symbol} · {order.status} · {order.filled_qty} filled."
