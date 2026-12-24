"""PostgresStore — SQLAlchemy-backed Store implementation.

Reads/writes the ``engine.db`` schema. Phase 0 maps the ApprovalProposalDto
to/from the ``agent_decisions`` table:

  - proposal-side fields go into denormalized columns where indexed lookups
    matter (symbol, side via proposal JSONB, risk_approved, user_response)
  - the full DTO is stored as the ``proposal`` JSONB column for round-trip

Account snapshot and equity history come from the reconciler for the
active broker connection. No balances are invented before its first tick.

User: Phase 0 ensures a single default user exists at init time. Phase 3
plugs in real auth and the per-user row.
"""

from __future__ import annotations

import logging
import uuid
from datetime import UTC, timedelta
from typing import Any

from sqlalchemy import desc, func, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql.elements import ColumnElement

from app.core.ids import to_uuid
from app.core.time import utc_now
from app.schemas.account import AccountHistoryPoint, AccountHistoryResponse, AccountResponse
from app.schemas.activity import ActivityEntryDto
from app.schemas.approvals import (
    ApprovalProposalDto,
    DecisionOutcome,
    DecisionResponse,
)
from app.services.broker.broker_store import BrokerConnectionRecord
from broker.india import india_paper_enabled
from engine.db import async_session_factory
from engine.db.models import AgentDecision, PositionsSnapshot, User

logger = logging.getLogger("api.store.postgres")


# A fixed UUID for the Phase 0 single-user fixture. Phase 3 replaces this
# with auth-derived user ids. Hardcoded so re-runs are idempotent.
DEFAULT_USER_ID = uuid.UUID("00000000-0000-0000-0000-000000000001")
DEFAULT_USER_EMAIL = "demo@local.dev"


def _uid(user_id: str | None) -> uuid.UUID:
    """Resolve the caller's user id to a UUID, falling back to the fixture
    user when None (cron / legacy single-user callers). Authed routes pass
    the real ``user.id`` so reads/writes are correctly per-user."""
    if user_id is None:
        return DEFAULT_USER_ID
    try:
        return uuid.UUID(user_id)
    except (ValueError, TypeError):
        return DEFAULT_USER_ID


async def _active_connection(uid: uuid.UUID | None, broker: str) -> BrokerConnectionRecord | None:
    from app.services.broker.broker_store import get_broker_store
    from app.services.broker.broker_use import get_active_broker_connection

    if uid is None:
        return None
    conn = await get_active_broker_connection(str(uid), broker=broker, store=get_broker_store())
    expires = conn.access_token_expires_at if conn else None
    if expires is not None and (expires if expires.tzinfo else expires.replace(tzinfo=UTC)) <= utc_now():
        return None
    return conn


def _is_paper(conn: BrokerConnectionRecord) -> bool:
    """An Indian connection is stored live; INDIA_PAPER turns it (and so its
    snapshots) into the paper book."""
    return conn.is_paper or (conn.broker != "alpaca" and india_paper_enabled())


def _snapshot_filters(
    uid: uuid.UUID, conn: BrokerConnectionRecord
) -> tuple[ColumnElement[bool], ...]:
    # The reconciler stamps both fields on every tick. Never fill a gap with
    # another connection, paper/live environment, or the legacy mock source.
    return (
        PositionsSnapshot.user_id == uid,
        PositionsSnapshot.source == conn.broker,
        PositionsSnapshot.raw["connection_id"].astext == str(conn.id),
        PositionsSnapshot.raw["is_paper"].astext == ("true" if _is_paper(conn) else "false"),
    )


class PostgresStore:
    """SQLAlchemy 2.0 async store. Idempotent ``ensure_seed()`` on first use."""

    def __init__(self) -> None:
        self._session_factory = async_session_factory()
        self._seeded = False

    async def _ensure_seed(self, session: AsyncSession) -> None:
        if self._seeded:
            return
        # Upsert default user. ON CONFLICT DO NOTHING keeps it idempotent across boots.
        stmt = pg_insert(User).values(
            id=DEFAULT_USER_ID,
            email=DEFAULT_USER_EMAIL,
            display_name="Demo (Phase 0)",
        ).on_conflict_do_nothing(index_elements=["id"])
        await session.execute(stmt)
        await session.commit()
        self._seeded = True
        logger.info("PostgresStore: default user ensured (id=%s)", DEFAULT_USER_ID)

    # ── Account ──────────────────────────────────────────────────────

    async def get_account(
        self, user_id: str | None = None, broker: str = "alpaca"
    ) -> AccountResponse:
        """Most recent observation from the active connection, if any."""
        uid = DEFAULT_USER_ID if user_id is None else to_uuid(user_id)
        label = {"alpaca": "Alpaca", "zerodha": "Zerodha", "groww": "Groww",
                 "indmoney": "INDmoney", "nse_paper": "NSE paper"}[broker]
        conn = await _active_connection(uid, broker)
        row = None
        if uid is not None and conn is not None:
            async with self._session_factory() as session:
                stmt = (
                    select(PositionsSnapshot)
                    .where(*_snapshot_filters(uid, conn))
                    .order_by(PositionsSnapshot.captured_at.desc(), PositionsSnapshot.id.desc())
                    .limit(1)
                )
                row = (await session.execute(stmt)).scalar_one_or_none()

        return AccountResponse(
            equity=float(row.account_equity) if row else 0,
            cash=float(row.cash) if row else 0,
            buying_power=float(row.buying_power) if row else 0,
            today_pnl=float(row.daily_pnl or 0) if row else 0,
            today_pnl_pct=float(row.daily_pnl_pct or 0) if row else 0,
            open_positions=len(row.open_positions or []) if row else 0,
            status="connected" if conn else "disconnected",
            snapshot_pending=conn is not None and row is None,
            captured_at=row.captured_at if row else None,
            connection_id=str(conn.id) if conn else None,
            broker_name=label,
            is_paper=_is_paper(conn) if conn else broker == "alpaca",
            currency="USD" if broker == "alpaca" else "INR",
        )

    async def get_account_history(
        self, user_id: str, broker: str, window_days: int
    ) -> AccountHistoryResponse:
        """Keep the latest real observation in each 10 min, 1 h or 6 h bucket.

        PostgreSQL DISTINCT ON reduces up to 86,400 reconciler ticks to at
        most 169 rows. Missing buckets stay empty, with no synthesized prices.
        """
        uid = to_uuid(user_id)
        conn = await _active_connection(uid, broker)
        if uid is None or conn is None:
            return AccountHistoryResponse(points=[])

        seconds = {1: 600, 7: 3600, 30: 21600}[window_days]
        now = utc_now()
        captured = PositionsSnapshot.captured_at
        bucket = func.floor(func.extract("epoch", captured) / seconds)
        stmt = (
            select(captured, PositionsSnapshot.account_equity)
            .where(
                *_snapshot_filters(uid, conn),
                captured >= now - timedelta(days=window_days),
                captured <= now,
            )
            .distinct(bucket)
            .order_by(bucket.desc(), captured.desc(), PositionsSnapshot.id.desc())
            .limit(170)
        )
        async with self._session_factory() as session:
            rows = (await session.execute(stmt)).all()
        return AccountHistoryResponse(
            points=[
                AccountHistoryPoint(captured_at=at, equity=float(equity))
                for at, equity in reversed(rows)
            ]
        )

    # ── Activity ─────────────────────────────────────────────────────

    async def list_activity(
        self, user_id: str | None = None, limit: int = 50
    ) -> list[ActivityEntryDto]:
        """Derive the latest known state per decision, newest decision first."""
        uid = _uid(user_id)
        async with self._session_factory() as session:
            await self._ensure_seed(session)
            stmt = (
                select(AgentDecision)
                .where(AgentDecision.user_id == uid)
                .order_by(desc(AgentDecision.triggered_at))
                .limit(limit)
            )
            rows = (await session.execute(stmt)).scalars().all()

        return [_decision_to_activity(row) for row in rows]

    async def append_activity(self, entry: ActivityEntryDto) -> None:
        # Activity in PostgresStore is derived from agent_decisions — there's
        # no separate write path. This method exists only to satisfy the
        # Protocol so MockStore/PostgresStore are drop-in interchangeable.
        logger.debug("PostgresStore.append_activity is a no-op (derived view)")

    # ── Approvals / pending ──────────────────────────────────────────

    async def list_pending(self, user_id: str | None = None) -> list[ApprovalProposalDto]:
        uid = _uid(user_id)
        async with self._session_factory() as session:
            await self._ensure_seed(session)
            stmt = (
                select(AgentDecision)
                .where(
                    AgentDecision.user_id == uid,
                    AgentDecision.risk_approved.is_(True),
                    AgentDecision.user_response.is_(None),
                )
                .order_by(desc(AgentDecision.triggered_at))
            )
            rows = (await session.execute(stmt)).scalars().all()

        out: list[ApprovalProposalDto] = []
        now = utc_now()
        for row in rows:
            dto = _row_to_proposal_dto(row)
            if dto is None:
                continue
            if dto.expires_at is not None and dto.expires_at < now:
                # Stale — auto-expire (we don't write back here to keep this method idempotent).
                continue
            out.append(dto)
        return out

    async def append_pending(self, proposal: ApprovalProposalDto) -> ApprovalProposalDto:
        proposal_json = _dto_to_json(proposal)
        async with self._session_factory() as session:
            await self._ensure_seed(session)
            stmt = pg_insert(AgentDecision).values(
                id=uuid.UUID(int=int(proposal.id.replace("-", "")[:32], 16))
                if proposal.id.replace("-", "").isalnum() and len(proposal.id.replace("-", "")) >= 32
                else uuid.uuid4(),
                user_id=DEFAULT_USER_ID,
                symbol=proposal.symbol,
                horizon="short",
                proposal=proposal_json,
                bull_case=proposal.bull_case,
                bear_case=proposal.bear_case,
                risk_approved=True,
                risk_reason="All risk checks passed.",
                approval_mode="ask",
                final_action=proposal.side,
                triggered_at=proposal.proposed_at,
            ).on_conflict_do_nothing(index_elements=["id"])
            await session.execute(stmt)
            await session.commit()
        return proposal

    async def decide(
        self,
        proposal_id: str,
        outcome: DecisionOutcome,
        *,
        user_id: str | None = None,
        exit_mode: str | None = None,
    ) -> DecisionResponse | None:
        now = utc_now()
        uid = _uid(user_id)
        async with self._session_factory() as session:
            await self._ensure_seed(session)
            # Resolve the row by (user, proposal JSONB id). The user_id
            # predicate is the ownership check — a caller can never decide
            # another user's proposal (returns None → 404 at the route).
            stmt = (
                select(AgentDecision)
                .where(
                    AgentDecision.user_id == uid,
                    AgentDecision.proposal["id"].astext == proposal_id,
                    AgentDecision.user_response.is_(None),
                )
                .with_for_update()
                .limit(1)
            )
            row = (await session.execute(stmt)).scalar_one_or_none()
            if row is None:
                return None

            values: dict[str, Any] = {
                "user_response": outcome,
                "user_responded_at": now,
                "completed_at": now,
            }
            if exit_mode in ("agent", "manual"):
                # The user's per-position close delegation, chosen on the
                # approval card. The position manager only touches
                # exit_mode='agent' rows.
                values["exit_mode"] = exit_mode

            await session.execute(
                update(AgentDecision).where(AgentDecision.id == row.id).values(**values)
            )
            await session.commit()

        return DecisionResponse(proposal_id=proposal_id, outcome=outcome, decided_at=now)


# ─────────────────────────────────────────────────────────────────────
# Mappers
# ─────────────────────────────────────────────────────────────────────


def _dto_to_json(dto: ApprovalProposalDto) -> dict[str, Any]:
    """Pydantic v2 model_dump with `mode=json` → ISO-formatted datetimes."""
    return dto.model_dump(mode="json", by_alias=True)


def _row_to_proposal_dto(row: AgentDecision) -> ApprovalProposalDto | None:
    if not row.proposal:
        return None
    try:
        return ApprovalProposalDto.model_validate(row.proposal).model_copy(
            update={"decision_id": str(row.id)}
        )
    except Exception as exc:
        logger.warning("Could not parse proposal JSONB for row %s: %s", row.id, exc)
        return None


def _decision_to_activity(row: AgentDecision) -> ActivityEntryDto:
    # A real proposal dict always carries "side" — using its presence,
    # not the column's bare truthiness, distinguishes an actual drafted
    # proposal from either shape a HOLD's ``proposal`` column can hold
    # (None on a fresh row, or a stale pre-fix raw_state envelope on an
    # old one — see memory/postgres.py). Defaulting side to "BUY" for a
    # HOLD that never proposed anything was its own bug: every HOLD in
    # this feed read as an unnamed BUY that got vetoed.
    proposal = row.proposal if isinstance(row.proposal, dict) else {}
    side = proposal.get("side")
    side_val = side if side in ("BUY", "SELL") else None
    raw_qty = proposal.get("qty") if side_val else None
    try:
        qty_val = int(raw_qty) if raw_qty is not None else None
    except (TypeError, ValueError, OverflowError):
        qty_val = None
    label = " ".join(str(s) for s in (side_val, qty_val, row.symbol) if s)
    price = None

    if row.fill_qty and row.fill_qty > 0:
        kind = "filled"
        qty_val = row.fill_qty
        price = row.fill_avg_price
        headline = f"Filled {qty_val} {row.symbol}" + (f" ({side_val})." if side_val else ".")
    elif row.user_response == "approved":
        kind = "approved"
        headline = f"Approved {label}."
    elif row.user_response == "executing":
        kind = "approved"
        headline = f"Submitting {label}."
    elif row.user_response in ("declined", "rejected", "expired"):
        kind = "declined"
        headline = f"{label} proposal {row.user_response}."
    elif row.risk_veto_rule:
        # The risk officer actually ran and actually refused — the only
        # case that is really a veto.
        kind = "vetoed"
        headline = f"Vetoed — {row.risk_veto_rule}."
    elif not side_val:
        # HOLD without a risk-officer refusal: either no strategy cleared
        # the fit floor, or the Drafter itself declined — neither ever
        # reached the risk officer, so calling it "vetoed" is false. Open
        # the decision's biography for the real reason (selector/drafter
        # rationale); this feed is a headline, not the explanation.
        kind = "hold"
        headline = (
            f"Held {row.symbol} — {row.selected_strategy} fit, drafter declined."
            if row.selected_strategy
            else f"Held {row.symbol} — no strategy fit."
        )
    else:
        kind = "proposal"
        headline = f"Agent proposed {label}."

    return ActivityEntryDto.model_validate({
        "id": f"act-{row.id}",
        "kind": kind,
        "symbol": row.symbol,
        "side": side_val,
        "qty": qty_val,
        "price": price,
        "verdict": None,
        "headline": headline.strip(),
        "timestamp": row.user_responded_at or row.completed_at or row.triggered_at,
    })
