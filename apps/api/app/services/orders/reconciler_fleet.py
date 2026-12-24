"""ReconcilerFleet — per-user reconciliation against the REAL broker.

Replaces the single fixture-user ``Reconciler(MockBrokerPoller())`` from the
Phase 0/1 lifespan. Every tick:

  1. List active Alpaca connections → the set of users to reconcile.
  2. Per user: run the engine ``Reconciler.tick()`` (positions snapshot +
     circuit-breaker evaluation) against a ``UserBrokerPoller`` that
     decrypts the user's token PER TICK (decrypt-on-use — no long-lived
     plaintext, matching ``broker_use``'s design).
  3. Per user: sync open order rows against the broker (fills → order_fills
     + decision fill columns + PDT ledger) and detect positions the user
     closed directly at the broker. (Wired by ``order_sync``.)

Dev fallback: when NO user has a broker connection and the deployment is
non-production, the fixture user is ticked with the old MockBrokerPoller so
local demos keep producing snapshots. In production the fallback is OFF —
silence is better than fake equity feeding the circuit breaker.

Per-user errors are isolated: one user's expired token or broker outage
never stops the other users' ticks.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import TYPE_CHECKING

from app.services.broker.broker_use import with_broker_client
from engine.reconciler import (
    MockBrokerPoller,
    RawAccountState,
    Reconciler,
    ReconcilerConfig,
)
from engine.risk import PortfolioPosition, sector_for
from engine.risk.markets import market_for_broker

if TYPE_CHECKING:
    from sqlalchemy.ext.asyncio import async_sessionmaker

    from app.services.broker.broker_store import BrokerStore

logger = logging.getLogger("api.reconciler_fleet")

_FIXTURE_USER_ID = uuid.UUID("00000000-0000-0000-0000-000000000001")



FLEET_BROKERS: tuple[str, ...] = ("alpaca", "zerodha", "groww", "indmoney", "nse_paper")
"""Every broker whose connections the fleet reconciles. Each (user,
broker) pair is its own pass: its own poller, snapshot source, market
clock and decision scope (engine.risk.markets decides which decisions a
broker owns, from the symbol's exchange)."""


def _exits_allowed_now(market: str = "US") -> bool:
    """True while ``market``'s regular session is open. Fails OPEN: a
    calendar error must never be the reason a position cannot exit."""
    from datetime import UTC, datetime

    from engine.features import is_market_open

    try:
        return bool(is_market_open(market, datetime.now(UTC)))
    except Exception:
        logger.exception("fleet: market-hours check failed — allowing exits")
        return True

@dataclass
class UserBrokerPoller:
    """``BrokerPoller`` that opens the user's broker connection per tick.

    Deliberately does NOT hold an AlpacaBroker instance — the decrypted
    OAuth token would live for the whole process lifetime. One decrypt per
    tick keeps the plaintext window to milliseconds, same tradeoff as the
    executor path.
    """

    user_id: str
    name: str = "alpaca"
    """The broker, which is also the snapshot's ``source``."""

    async def get_account_state(self) -> RawAccountState:
        async with with_broker_client(self.user_id, broker=self.name) as (broker, conn):
            equity = await broker.get_account_equity()
            buying_power = await broker.get_buying_power()
            # MUST be fetched here, not just in engine.reconciler.poller's
            # AlpacaPoller. This class — not that one — is the poller the
            # production API actually runs, and it used to omit this field
            # entirely, so RawAccountState defaulted it to None. A None
            # level makes `options_level_insufficient` veto EVERY option
            # entry, on an account approved for level 3, with no error
            # anywhere: the snapshot is the only source
            # `postgres_context` has for the level, and its cold-boot
            # fallback does not set it either. Verified live 2026-08-30:
            # the account reported 3, every snapshot row said None.
            options_trading_level = await broker.get_options_trading_level()
            # Optional, resolved structurally: `BrokerInterface` is a
            # runtime_checkable Protocol, so this cannot be a required
            # method without un-satisfying every stub that predates it.
            prior_close_equity: float | None = None
            _prior = getattr(broker, "get_prior_close_equity", None)
            if _prior is not None:
                try:
                    prior_close_equity = await _prior()
                except Exception:
                    logger.exception(
                        "fleet: get_prior_close_equity failed for %s — "
                        "daily P&L falls back to the first snapshot of the session",
                        self.user_id,
                    )
            broker_positions = await broker.list_positions()
            positions = tuple(
                PortfolioPosition(
                    symbol=p.symbol,
                    qty=p.qty,
                    avg_entry_price=p.avg_entry_price,
                    market_value=p.market_value,
                    sector=sector_for(p.symbol),
                    # Same omission, same cause: without these an OPTION
                    # position enters the risk context looking like stock,
                    # so `max_total_premium_pct` (which sums open option
                    # premium) under-counts the book and the aggregate cap
                    # silently stops binding.
                    is_option=p.is_option,
                    multiplier=p.multiplier,
                    # Same omission, same cause, third time: without this
                    # the positions API re-derives unrealized P&L from
                    # market_value instead of trusting the broker's own
                    # already-correct number — confirmed live 2026-09-03
                    # drifting to $0 against a real -$22 for a short equity.
                    unrealized_pl=p.unrealized_pl,
                )
                for p in broker_positions
            )
            cash = max(0.0, equity - sum(p.market_value for p in positions))
            return RawAccountState(
                equity=equity,
                cash=cash,
                buying_power=buying_power,
                open_positions=positions,
                options_trading_level=options_trading_level,
                prior_close_equity=prior_close_equity,
                raw={
                    "source": self.name,
                    "is_paper": conn.is_paper,
                    "connection_id": conn.id,
                },
            )


def _session_expired(conn: object) -> bool:
    """The stored token is past its expiry (the check with_broker_client
    makes before decrypting)."""
    from app.services.broker.broker_use import BrokerUnavailableError, _check_not_expired

    if getattr(conn, "access_token_expires_at", None) is None:
        return False  # no stored expiry (Alpaca OAuth): never expired, as in the check
    try:
        _check_not_expired(conn)  # type: ignore[arg-type]
    except BrokerUnavailableError:
        return True
    return False


async def _open_positions_in(session_factory: async_sessionmaker, uid: str, market: str) -> int:
    from sqlalchemy import select

    from engine.db.models import AgentDecision
    from engine.risk.markets import market_of

    async with session_factory() as session:
        symbols = (await session.execute(
            select(AgentDecision.symbol)
            .where(AgentDecision.user_id == uuid.UUID(str(uid)))
            .where(AgentDecision.user_response == "approved")
            .where(AgentDecision.fill_qty.is_not(None))
            .where(AgentDecision.closed_at.is_(None))
        )).scalars().all()
    return sum(1 for s in symbols if market_of(str(s)) == market)


@dataclass
class FleetConfig:
    interval_seconds: float = 30.0
    halt_threshold_pct: float = -3.0
    # Non-production only: tick the fixture user with MockBrokerPoller when
    # nobody has a broker connection, so local demos still get snapshots.
    allow_mock_fallback: bool = False


@dataclass
class ReconcilerFleet:
    session_factory: async_sessionmaker
    broker_store: BrokerStore
    config: FleetConfig = field(default_factory=FleetConfig)

    def __post_init__(self) -> None:
        self._reconcilers: dict[tuple[str, str], Reconciler] = {}
        self._mock_reconciler: Reconciler | None = None
        self._task: asyncio.Task | None = None
        self._stop = asyncio.Event()
        self._expired_noted: set[tuple[str, str, object]] = set()

    def _reconciler_for(self, user_id: str, broker: str = "alpaca") -> Reconciler:
        rec = self._reconcilers.get((user_id, broker))
        if rec is None:
            rec = Reconciler(
                poller=UserBrokerPoller(user_id=user_id, name=broker),
                session_factory=self.session_factory,
                user_id=uuid.UUID(user_id),
                config=ReconcilerConfig(
                    interval_seconds=self.config.interval_seconds,
                    halt_threshold_pct=self.config.halt_threshold_pct,
                ),
            )
            self._reconcilers[(user_id, broker)] = rec
        return rec

    def _mock_fallback(self) -> Reconciler:
        if self._mock_reconciler is None:
            self._mock_reconciler = Reconciler(
                poller=MockBrokerPoller(),
                session_factory=self.session_factory,
                user_id=_FIXTURE_USER_ID,
                config=ReconcilerConfig(
                    interval_seconds=self.config.interval_seconds,
                    halt_threshold_pct=self.config.halt_threshold_pct,
                ),
            )
        return self._mock_reconciler

    async def _start_session(self, uid: str, conns: list) -> bool:
        """Re-arm the breaker when a new session opens, and end a halt on the
        autonomous paper desk. Returns whether this account restarts by itself."""
        from app.services.council.desk import restarts_by_itself
        from engine.reconciler import start_session

        restarts = any([await restarts_by_itself(c) for c in conns])
        async with self.session_factory() as session:
            cleared = await start_session(
                session, user_id=uuid.UUID(uid), now=datetime.now(UTC), restart_halts=restarts
            )
        if cleared:
            logger.warning("fleet: new session, breaker armed again for user=%s (was %s)", uid, cleared)
        if cleared == "halted":
            from app.services.notifications.notifications import (
                schedule_position_event_notification,
            )

            schedule_position_event_notification(
                user_id=uid, title="Trading restarted", data_kind="ops_alert",
                body="A new session has opened, so the desk can trade again after its halt.",
            )
        return restarts

    async def tick(self) -> int:
        """One fleet pass. Returns the number of users reconciled."""
        conns = []
        for broker_name in FLEET_BROKERS:
            try:
                conns += await self.broker_store.list_active_connections_by_broker(broker_name)
            except Exception:
                logger.exception("fleet: %s connection listing failed", broker_name)
        # One pass per (user, broker). A user with both Alpaca and Zerodha
        # gets two, and each only touches its own broker's positions.
        pairs = sorted({(c.user_id, c.broker) for c in conns})
        # A Zerodha token dies every morning (~06:00 IST) until the user logs
        # in again. Every call in the pass below would raise on it, every 30
        # seconds, all day; the pass is skipped instead (_note_expired_session).
        expired = {(c.user_id, c.broker) for c in conns if _session_expired(c)}

        if not pairs:
            if self.config.allow_mock_fallback:
                try:
                    await self._mock_fallback().tick()
                    return 1
                except Exception:
                    logger.exception("fleet: mock fallback tick failed")
            return 0

        # ONE budget for the WHOLE fleet tick, shared by reference across
        # every user's `manage_positions_for_user` call below —
        # docs/IMPL_OPTIONS_AGENTS.md §5.1's "1 escalation per fleet tick"
        # is a system-wide cap across ALL positions being managed this
        # tick, not a per-user or per-position one. A fresh budget built
        # PER USER here would let every user in the fleet escalate once,
        # defeating the point of the cap (bounding this WHOLE tick's added
        # latency, not each user's slice of it).
        from app.services.broker.env_bootstrap import connection_source, env_paper_allowed
        from trading_agents.options.escalation import EscalationBudget

        # Keep disabled rows visible in Settings, but never poll them. Filter
        # after the empty-fleet check so this cannot enable the mock fallback.
        eligible = {
            (c.user_id, c.broker) for c in conns
            if connection_source(c) != "environment"
            or env_paper_allowed(str(c.user_id), is_paper=c.is_paper)
        }

        escalation_budget = EscalationBudget()
        deferred_escalations = []
        # The exit ladder only SUBMITS while the US market is open. Outside
        # it, option marks are stale and absurdly wide (Saturday spreads of
        # ~30% were ~$720 of the -$2.3k "loss" on Sep 6), so a stop evaluated
        # then fires on quote noise and queues a sell at a price set by it.
        # The broker-side resting stop still covers the gap, which is what
        # it exists for. Computed once per tick so every user sees the same
        # answer.
        exits_open = {m: _exits_allowed_now(m) for m in {market_for_broker(b) for _, b in pairs}}

        from app.services.platform.operations import completed

        reconciled = 0
        for uid, broker_name in pairs:
            if (uid, broker_name) not in eligible:
                continue
            market = market_for_broker(broker_name)
            if (uid, broker_name) in expired:
                await self._note_expired_session(
                    uid, broker_name, market=market, market_open=exits_open[market]
                )
                continue
            # GENUINELY first, before this tick reads or writes ANY
            # position state — not just commented as first while sitting
            # after `.tick()`/`sync_user_orders_and_positions` in the
            # source, which is what happened here on 2026-09-01: the
            # reconciler's own tick and the order sync BOTH ran once
            # against a freshly-swapped Alpaca account before this check
            # ever got a chance to retire the old account's state, and
            # `_detect_external_closes` read every position on the OLD
            # account as having "vanished at the broker" and closed all 7
            # of them with a fabricated realized P&L under
            # `close_reason='external_broker'` — wrong on both counts: no
            # such close happened, and the account had simply changed
            # under it. Order is the whole point of this block; it must
            # never move back below the calls it exists to protect —
            # pinned by test_reconciler_fleet_ordering.py, which fails on
            # exactly this reordering.
            try:
                from app.services.orders.account_switch import reconcile_account_identity

                async with (
                    with_broker_client(uid, broker=broker_name) as (_b, _conn),
                    self.session_factory() as _s,
                ):
                    _get_num = getattr(_b, "get_account_number", None)
                    if _get_num is not None:
                        switched = await reconcile_account_identity(
                            _s,
                            user_id=uuid.UUID(uid),
                            connection_id=_conn.id,
                            observed_account_number=await _get_num(),
                        )
                        await _s.commit()
                        if switched:
                            logger.warning(
                                "fleet: broker account changed for %s — old state retired, "
                                "skipping the rest of this tick", uid,
                            )
                            continue
            except Exception:
                logger.exception("fleet: account identity check failed for user=%s", uid)

            restarts = False
            if broker_name == "alpaca":
                try:
                    restarts = await self._start_session(
                        uid, [c for c in conns if (c.user_id, c.broker) == (uid, broker_name)]
                    )
                except Exception:
                    logger.exception("fleet: could not re-arm the breaker for user=%s", uid)

            try:
                result = await self._reconciler_for(uid, broker_name).tick()
                completed("Reconciler")
                reconciled += 1
                if result.transition.tripped:
                    logger.warning(
                        "fleet: breaker TRIPPED for user=%s (%s)",
                        uid, result.transition.reason,
                    )
                    from app.services.notifications.ops_alerts import raise_ops_alert

                    raise_ops_alert(
                        "breaker_tripped",
                        user_id=str(uid),
                        key=str(uid),
                        title="Trading halted",
                        body=(
                            "The daily drawdown breaker tripped. New entries are "
                            + ("blocked until the next market open" if restarts
                               else "blocked until you acknowledge it in the app")
                            + "; open positions keep their exits."
                        ),
                    )
            except Exception:
                logger.exception("fleet: reconcile tick failed for user=%s", uid)

            try:
                from app.services.orders.order_sync import sync_user_orders_and_positions

                await sync_user_orders_and_positions(
                    user_id=uid, session_factory=self.session_factory, broker=broker_name
                )
                completed("Order sync")
            except Exception:
                logger.exception("fleet: order/position sync failed for user=%s", uid)

            try:
                from app.services.orders.stale_entries import sweep_stale_entry_orders_for_user

                # Before the exit ladder runs, drop working ENTRY orders
                # whose thesis predates this session's open — otherwise a
                # GTC entry drafted two sessions ago fills today on data
                # nothing re-examined. Cancels only; the symbol goes back
                # to the scanner for a fresh council pass.
                stale = await sweep_stale_entry_orders_for_user(
                    user_id=uid, session_factory=self.session_factory, broker=broker_name
                )
                if stale:
                    logger.info(
                        "fleet: canceled %d stale entry order(s) for %s", stale, uid
                    )
            except Exception:
                logger.exception("fleet: stale-entry sweep failed for user=%s", uid)

            try:
                from app.services.orders.position_manager import manage_positions_for_user

                closes = (
                    await manage_positions_for_user(
                        user_id=uid,
                        session_factory=self.session_factory,
                        escalation_budget=escalation_budget,
                        deferred_escalations=deferred_escalations,
                        broker=broker_name,
                    )
                    if exits_open[market]
                    else 0
                )
                if exits_open[market]:
                    completed("Position manager")
                if closes:
                    logger.info("fleet: position manager initiated %d close(s) for %s", closes, uid)
            except Exception:
                logger.exception("fleet: position manager failed for user=%s", uid)

            try:
                from app.services.orders.position_manager import (
                    sweep_expiring_options_for_user,
                )

                expiry_closes = (
                    await sweep_expiring_options_for_user(
                        user_id=uid, session_factory=self.session_factory, broker=broker_name
                    )
                    if exits_open[market]
                    else 0
                )
                if expiry_closes:
                    logger.info(
                        "fleet: expiry sweep initiated %d close(s) for %s",
                        expiry_closes, uid,
                    )
            except Exception:
                logger.exception("fleet: options expiry sweep failed for user=%s", uid)

            if broker_name != "alpaca":
                # Auto-approve is consent on an Alpaca PAPER connection
                # (auto_approver._resolve_paper_connection). A Zerodha
                # connection is always real money; nothing here arms it.
                continue
            try:
                from app.services.orders.auto_approver import auto_approve_for_user

                auto_approved = await auto_approve_for_user(
                    user_id=uid, session_factory=self.session_factory
                )
                if auto_approved:
                    logger.info(
                        "fleet: auto-approved %d proposal(s) for %s", auto_approved, uid
                    )
            except Exception:
                logger.exception("fleet: auto-approve sweep failed for user=%s", uid)

        try:
            async with asyncio.timeout(10):
                for review_holds in deferred_escalations:
                    await review_holds()
        except TimeoutError:
            logger.warning("fleet: optional model escalation timed out")
        return reconciled

    async def _note_expired_session(
        self, uid: str, broker: str, *, market: str, market_open: bool
    ) -> None:
        """Log an expired broker session once per day; page once per day
        only when it matters: the market is open and positions in it are
        open, so nothing here can exit them. A Kite GTT still stands at the
        broker for an agent-managed equity entry; an NSE option has no
        broker-side stop at all. The 08:30 IST reconnect push covers the
        ordinary morning login."""
        from datetime import UTC, datetime
        from zoneinfo import ZoneInfo

        today = datetime.now(ZoneInfo("Asia/Kolkata") if market == "IN" else UTC).date()
        if (uid, broker, today) not in self._expired_noted:
            self._expired_noted.add((uid, broker, today))
            logger.warning("fleet: %s session expired for user=%s; its pass is skipped "
                           "until the user reconnects", broker, uid)
        if not market_open:
            return
        try:
            open_here = await _open_positions_in(self.session_factory, uid, market)
        except Exception:
            logger.exception("fleet: could not count open %s positions for %s", market, uid)
            return
        if not open_here:
            return
        from app.services.notifications.ops_alerts import raise_ops_alert

        raise_ops_alert(
            "broker_session_expired", user_id=str(uid), key=f"{uid}:{broker}:{today}",
            title=f"{broker.capitalize()} session expired: positions unwatched",
            body=(f"{open_here} open {market} position(s) and the {broker} login has expired, "
                  "so no stop, time exit or expiry close can run. Log in again from the "
                  "app. Broker-side GTT stops on equity still stand; options have none."),
        )

    async def run_forever(self) -> None:
        logger.info(
            "reconciler fleet starting — interval=%ss threshold=%s%% mock_fallback=%s",
            self.config.interval_seconds,
            self.config.halt_threshold_pct,
            self.config.allow_mock_fallback,
        )
        while not self._stop.is_set():
            try:
                await self.tick()
            except Exception:
                logger.exception("fleet tick raised — continuing")
            with contextlib.suppress(TimeoutError):
                await asyncio.wait_for(
                    self._stop.wait(), timeout=self.config.interval_seconds
                )
        logger.info("reconciler fleet stopped")

    def start(self) -> None:
        if self._task is not None and not self._task.done():
            return
        self._stop = asyncio.Event()
        self._task = asyncio.create_task(self.run_forever(), name="reconciler-fleet")

    async def stop(self) -> None:
        self._stop.set()
        if self._task is not None:
            try:
                await self._task
            except Exception:
                logger.exception("fleet task raised on shutdown")
        self._task = None
