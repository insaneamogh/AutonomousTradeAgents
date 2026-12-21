"""Executor service — turns an approved proposal into a real broker order.

Flow inside ``execute_proposal``:

  1. Look up the proposal in the user's pending queue (404 if missing,
     409 if already executed).
  2. Open the broker via ``with_broker_client(user_id)`` — decrypts the
     access token, yields whichever broker the user has connected
     (Alpaca or Zerodha; ``BROKER_PREFERENCE`` env breaks ties).
  3. **Live-trading gate** — non-paper connections (Alpaca live, all of
     Zerodha) are refused with the named rule ``live_trading_disabled``
     unless the platform live switch (admin or ``LIVE_TRADING_ENABLED=1``) is on.
     Deterministic, audited.
  4. Fetch a fresh ``RiskContext`` (account equity, open positions, halt
     state) — proposals can age between draft and approval, so we
     re-evaluate against the latest snapshot.
  5. Call ``engine.risk.evaluate`` again with the SAME inputs the council
     used — its confidence, its specialist scores, and the intraday flags
     (see ``load_risk_inputs``). Without them ``pdt_block``,
     ``mis_square_off_block`` and ``min_specialist_avg_score`` cannot fire
     at the one moment that matters. The deterministic chain is the last
     line of defense, so it must not be weaker here than at drafting.
  6. Claim the decision row (``user_response`` NULL → 'executing', a
     compare-and-swap). Exactly one concurrent approval may place an
     order; the loser is refused by name.
  7. Call ``place_order``. ``client_order_id`` is derived from the
     proposal id so retries are idempotent — natively at Alpaca's side
     (~24h dedupe), tag-emulated within the day at Zerodha's.
  8. Persist the ``Order`` (with link to the originating agent_decision),
     convert the claim into the final 'approved' state, and return the
     camelCase DTO.

Postgres stores order submissions and results. Order sync reconciles later fills.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import UTC, datetime
from datetime import date as _date
from typing import TYPE_CHECKING

from app.schemas.approvals import ApprovalProposalDto
from app.schemas.orders import ExecuteResponse
from app.services.broker.broker_use import (
    BrokerUnavailableError,
    with_broker_client,
)
from app.services.council.store import Store, get_store
from app.services.orders.decision_risk import load_decision_risk_row
from app.services.orders.execute_response import build_execute_response
from app.services.orders.execution_claim import (
    claim_decision_for_execution,
    finalize_execution_claim,
    release_execution_claim,
)
from app.services.orders.live_trading_gate import check_live_trading_gate
from app.services.orders.order_store import persist_order_result, persist_order_submit
from app.services.orders.overlap import Exposure, OverlapError
from app.services.orders.provenance import (
    ExecutionAccount,
    execution_account,
    needs_entry_review,
    refusal,
)
from app.services.platform.trading_mode import live_trading_state, trading_mode

# ``broker.types`` is pure-stdlib + dataclasses — safe to import at module
# load. ``broker.alpaca`` pulls in alpaca-py which may not be uv-sync'd
# yet, so the AlpacaBroker reference is type-only here + via the lazy
# import in app.services.broker.broker_use.
from broker.types import OccSymbol, OrderRequest, OrderType, Side, TimeInForce
from engine.env import env_flag
from engine.options.contracts import contract_type_of, to_risk_proposal
from engine.risk import (
    DbRiskState,
    OptionLegDetails,
    PortfolioPosition,
    RiskCaps,
    RiskContext,
    RiskProposal,
    SpecialistScore,
    evaluate,
    load_db_risk_state,
    sector_for,
)
from engine.risk import (
    Side as RiskSide,
)
from engine.risk.markets import broker_for_symbol

if TYPE_CHECKING:
    from broker.base import BrokerInterface

logger = logging.getLogger("api.executor")


class ExecutorError(Exception):
    """User-visible executor failure. Routers translate to 4xx/5xx."""


class ProposalNotFound(ExecutorError):
    pass


class ProposalAlreadyExecuted(ExecutorError):
    pass


# ─────────────────────────────────────────────────────────────────────
# Public entry
# ─────────────────────────────────────────────────────────────────────


async def execute_proposal(
    *,
    user_id: str,
    proposal_id: str,
    store: Store | None = None,
    risk_caps: RiskCaps | None = None,
    exit_mode: str = "agent",
    auto_approval_connection_id: str | None = None,
    paper_confirmation: tuple[str, ApprovalProposalDto] | None = None,
) -> ExecuteResponse:
    """Resolve → re-risk → place → persist. Idempotent on ``proposal_id``.

    ``exit_mode`` is the user's per-position choice from the approval card:
      - 'agent'  → bracket legs (stop + target) ride with the entry at the
        broker, and the position manager may time-stop / early-exit it.
      - 'manual' → no protective legs, no agent exits; the user owns the
        close entirely.

    Execution requires a persisted decision tied to a connected broker
    account; without one the proposal is refused and stays pending.
    """
    s = store or get_store()

    # Scope to the caller — they can only execute their OWN pending proposal.
    proposal = await _find_pending_proposal(s, proposal_id, user_id)
    if proposal is None:
        raise ProposalNotFound(f"No pending proposal with id={proposal_id!r}")

    if exit_mode not in ("agent", "manual"):
        raise ExecutorError(f"exit_mode must be 'agent' or 'manual', got {exit_mode!r}")

    row = await load_decision_risk_row(proposal_id=proposal_id, user_id=user_id)
    account = execution_account(
        row.reasoning if row is not None else {},
        broker=broker_for_symbol(proposal.symbol),
    )
    if account is None:
        # No connected account sized this proposal: there is nothing to
        # execute against. Refuse; the proposal stays pending and undecided.
        return refusal(
            proposal.id, "unverified_proposal_provenance",
            "Run a fresh council decision with verified market data and a connected account.",
        )

    # Recheck persisted review at the shared automatic, manual and chat boundary.
    # Pre-upgrade proposals must be screened again. Exits never enter this path.
    if (
        account.broker == "alpaca"
        and account.is_paper
        and row is not None
        and needs_entry_review(row.reasoning)
    ):
        return refusal(
            proposal.id, "entry_review_required",
            "A full council review is required. Run a new analysis before entering.",
        )

    if paper_confirmation is not None:
        connection_id, expected = paper_confirmation
        if (
            account.broker != "alpaca" or not account.is_paper
            or account.connection_id != connection_id or proposal != expected
            or trading_mode() != "paper" or (await live_trading_state()).enabled
        ):
            return refusal(proposal.id, "paper_confirmation_changed",
                           "The proposal or paper account changed. Request a new preview.")

    # Applies equally to manual and automatic entry approvals. Protective exits
    # and short covers use separate paths and must remain available.
    if account.broker == "alpaca" and not proposal.is_option and proposal.side == "BUY":
        from app.services.platform.trading_mode import get_setting_store

        strategy = getattr(row, "strategy", None)
        if not strategy and row:
            strategy = ((row.reasoning.get("strategy_fit") or {}).get("winner") or {}).get("strategy_id")
        if strategy:
            setting = await get_setting_store().get(f"pause.buy.{strategy}")
            if setting and setting.value == "1":
                return refusal(proposal.id, "strategy_paused", "New equity buys are paused for this strategy.")

    if auto_approval_connection_id is not None and (
        account.connection_id != auto_approval_connection_id
        or account.broker != "alpaca"
        or not account.is_paper
    ):
        return refusal(
            proposal.id, "auto_approval_account_mismatch",
            "The proposal was sized for a different account than the consenting Alpaca paper account.",
        )

    try:
        return await _execute_via_broker(
            s, user_id=user_id, proposal=proposal, risk_caps=risk_caps, exit_mode=exit_mode,
            account=account, auto_approval=auto_approval_connection_id is not None,
        )
    except BrokerUnavailableError:
        return refusal(
            proposal.id, "proposal_account_unavailable",
            "The account used to size this proposal is unavailable. Reconnect it and rerun the council.",
        )


async def _execute_via_broker(
    s: Store,
    *,
    user_id: str,
    proposal: ApprovalProposalDto,
    risk_caps: RiskCaps | None,
    exit_mode: str,
    account: ExecutionAccount,
    auto_approval: bool,
) -> ExecuteResponse:
    proposal_id = proposal.id
    async with with_broker_client(
        user_id, broker=account.broker, is_paper=account.is_paper,
    ) as (broker, conn):
        if not await account.matches(conn, broker):
            return refusal(
                proposal_id, "proposal_account_mismatch",
                "The active broker account differs from the account used to size this proposal.",
            )

        if auto_approval and (
            not env_flag("AUTO_APPROVE_ENABLED") or trading_mode() != "paper"
            or not conn.is_paper or not conn.auto_approve_consent
            or (await live_trading_state()).enabled
        ):
            return refusal(
                proposal_id, "auto_approval_disabled",
                "Auto-approval requires paper mode, a consenting paper account, and live trading switched off.",
            )

        # 0. Live-trading gate — see live_trading_gate.py for the two-key
        # rule (platform switch + per-connection consent). Either missing →
        # refuse, named for audit.
        blocked = await check_live_trading_gate(conn, proposal_id=proposal_id, user_id=user_id)
        if blocked is not None:
            return blocked

        # 1. Re-evaluate risk against the BROKER's view of the world,
        # merged with OUR halt/PDT state. Fails closed if state is unreadable.
        guard_entry = account.broker == "alpaca" and account.is_paper and not proposal.is_option
        started = datetime.now(UTC)
        open_symbols = set()
        if guard_entry and hasattr(broker, "open_equity_symbols"):
            try:
                open_symbols = await broker.open_equity_symbols()
            except Exception:
                open_symbols = None
        risk_ctx = await _build_risk_context(
            broker, user_id=user_id, source=getattr(conn, "broker", None)
        )
        exposure = None
        held = sum(p.qty for p in risk_ctx.open_positions
                   if not p.is_option and p.symbol.upper() == proposal.symbol.upper())
        reducing = (held >= proposal.qty if proposal.side == "SELL" else held <= -proposal.qty)
        if guard_entry and not reducing:
            if open_symbols is None:
                return refusal(proposal_id, "open_orders_unavailable",
                               "Cannot verify pending orders. Retry after broker sync.")
            exposure = Exposure(
                started,
                frozenset(open_symbols).union(
                    p.symbol for p in risk_ctx.open_positions if p.qty and not p.is_option
                ),
                (risk_caps or RiskCaps.from_env()).max_correlation_cluster,
            )
            try:
                exposure.check(proposal.symbol)
            except OverlapError as exc:
                return refusal(proposal_id, exc.rule, str(exc))
        risk_inputs = await load_risk_inputs(proposal, user_id=user_id)
        risk_decision = _re_run_risk(proposal, risk_ctx, risk_caps, risk_inputs)

        if not risk_decision.approved:
            logger.info(
                "executor: risk re-eval BLOCKED proposal=%s user=%s rule=%s reason=%s",
                proposal_id, user_id, risk_decision.veto_rule, risk_decision.reason,
            )
            return ExecuteResponse(
                order=None,
                risk_blocked=True,
                risk_reason=risk_decision.reason,
                risk_veto_rule=risk_decision.veto_rule,
                informational_flags=list(risk_decision.informational_flags),
            )

        adjusted_qty = (
            risk_decision.adjusted_qty
            if risk_decision.adjusted_qty is not None
            else proposal.qty
        )

        # 2. Bracket legs: agent-managed entries carry the user-approved exit
        # plan to the broker (OCO stop + target survive our downtime). GTC
        # so the children outlive the entry day — this is a swing product.
        # A SELL-to-open (short) needs and gets a bracket exactly like a
        # BUY-to-open (long) — the inverted geometry (stop above entry) is
        # already correct by the time it reaches here (engine.sizing.atr).
        #
        # Options are structurally excluded from all of this: Alpaca cannot
        # bracket a single-leg option order at all — OrderClass only
        # allows simple/mleg for us_option (see broker.alpaca's
        # OptionBracketNotSupportedError) — so use_bracket is never even
        # computed as if a broker bracket were possible, and the
        # live-refusal check below (added for the short-selling feature:
        # "an unprotected live order is refused, not silently demoted")
        # does not apply — that refusal assumes a broker bracket was an
        # available alternative, which for options it structurally is
        # not. Unchanged, this code would refuse every live options order,
        # always, unconditionally. This is a confirmed, deliberate Phase A
        # trade-off (no broker-side stop-loss safety net if the app
        # process is down — mitigated by tight premium-at-risk sizing,
        # since the max loss is already bounded and known at entry, plus
        # the mandatory expiry-day sweep in position_manager.py).
        extra_informational_flags: list[str] = []
        if proposal.is_option:
            use_bracket = False
            if exit_mode == "agent":
                extra_informational_flags.append(
                    "options_agent_managed_exit_no_broker_bracket"
                )
        else:
            has_exit_plan = (
                exit_mode == "agent"
                and proposal.stop_loss is not None
                and proposal.target_price is not None
            )
            # Kite has no bracket for an API equity entry. The plan still
            # reaches the broker: order_sync places a GTT OCO at the same
            # stop and target once the entry fills (exit_oco.py), and the
            # position manager's software stop covers the seconds before.
            use_bracket = has_exit_plan and bool(getattr(broker, "supports_brackets", True))
            if has_exit_plan and not use_bracket:
                extra_informational_flags.append("exit_via_broker_oco_after_fill")
            if exit_mode == "agent" and not has_exit_plan:
                if not conn.is_paper:
                    # Real money: REFUSE rather than silently demote. Without
                    # broker-side legs the position manager's time-stop is the
                    # only exit, and it dies with our process — the approval
                    # card promised a stop the broker would honor. This applies
                    # to a short exactly as much as a long: an unprotected live
                    # short has UNBOUNDED downside with nothing watching it.
                    logger.warning(
                        "executor: live agent-mode %s %s BLOCKED — no "
                        "stop_loss/target_price to bracket with.",
                        proposal.side, proposal.symbol,
                    )
                    return ExecuteResponse(
                        order=None,
                        risk_blocked=True,
                        risk_reason=(
                            "Agent-managed entry has no stop-loss/target to place "
                            "as broker-side protective legs. Live orders are not "
                            "placed unprotected — re-run the council, or approve "
                            "with exit_mode='manual' to own the close yourself."
                        ),
                        risk_veto_rule="bracket_legs_required",
                        informational_flags=list(risk_decision.informational_flags),
                    )
                # Paper: warn only, so demos on an incomplete proposal still run.
                logger.warning(
                    "executor[paper]: agent-mode %s %s placed WITHOUT a bracket "
                    "(missing stop_loss/target_price) — broker-side protection "
                    "absent; relying on the time-stop only.",
                    proposal.side, proposal.symbol,
                )

        # The client_order_id is the proposal id — Alpaca de-dupes on it for
        # ~24h, so a retry of this whole function won't double-submit, and
        # the DB insert is ON CONFLICT DO NOTHING on the same key.
        client_order_id = _client_order_id_for(proposal.id)
        # The symbol that goes on the WIRE. Domain code (agent_decisions.symbol,
        # the daily-cron dedup, ghost marking, every UI list) keeps the
        # UNDERLYING; only the broker call takes the OCC contract string.
        # Sending proposal.symbol for an option would place an EQUITY order on
        # the underlying at the option's premium price — and the
        # OptionBracketNotSupportedError guard would silently no-op too, since
        # OccSymbol.try_parse("NVDA") is None.
        wire_symbol = _wire_symbol_for(proposal)
        order_request = OrderRequest(
            symbol=wire_symbol,
            side=_broker_side_for(proposal),
            qty=adjusted_qty,
            # Options are ALWAYS priced/executed as LIMIT, never
            # MARKET — this repo's own docs/OPTIONS_PLAN.md
            # explicitly recommends against market orders on a
            # 15-min-delayed indicative feed. Overrides whatever
            # proposal.order_type says for an option.
            order_type=(
                OrderType.LIMIT
                if proposal.is_option
                else (
                    OrderType.MARKET
                    if proposal.order_type == "MARKET"
                    else OrderType.LIMIT
                )
            ),
            limit_price=proposal.limit_price,
            time_in_force=TimeInForce.GTC if use_bracket else TimeInForce.DAY,
            client_order_id=client_order_id,
            take_profit_price=proposal.target_price if use_bracket else None,
            stop_loss_price=proposal.stop_loss if use_bracket else None,
        )

        # 2b. Margin, where the broker can quote it (Zerodha). Kite refuses
        # an order the account cannot fund with a raw "insufficient funds";
        # this refuses it by name first, before the proposal is claimed.
        margin_block = await _margin_refusal(broker, order_request, risk_decision)
        if margin_block is not None:
            return margin_block

        # 3. Claim the proposal BEFORE touching the broker. Two concurrent
        # approvals both found it pending; exactly one may place an order.
        # The loser used to fall through, get order_row_id=None from the
        # ON CONFLICT DO NOTHING insert, skip persist_order_result, and
        # return a fabricated order id matching no row anywhere.
        if not await claim_decision_for_execution(
            user_id=user_id, proposal_id=proposal_id
        ):
            logger.warning(
                "executor: concurrent execution claim lost for proposal=%s "
                "user=%s — refusing the duplicate approval",
                proposal_id, user_id,
            )
            return ExecuteResponse(
                order=None,
                risk_blocked=True,
                risk_reason=(
                    "Another approval for this proposal is already executing. "
                    "No second order was placed."
                ),
                risk_veto_rule="concurrent_execution_claim",
                informational_flags=[],
            )

        # 4. Persist intent (audit chain: decision → order), then place.
        try:
            order_row_id = await persist_order_submit(
                user_id=user_id,
                broker_connection_id=conn.id,
                proposal=proposal,
                client_order_id=client_order_id,
                qty=adjusted_qty,
                is_paper=conn.is_paper,
                exposure=exposure,
            )
        except OverlapError as exc:
            await release_execution_claim(user_id=user_id, proposal_id=proposal_id)
            return refusal(proposal_id, exc.rule, str(exc))
        except ExecutorError:
            await release_execution_claim(user_id=user_id, proposal_id=proposal_id)
            raise
        except Exception as exc:  # noqa: BLE001 — unrecorded order = audit break
            await release_execution_claim(user_id=user_id, proposal_id=proposal_id)
            raise ExecutorError(
                "Execution blocked: order could not be recorded before "
                "submission — failing closed. See server logs."
            ) from exc

        try:
            order = await broker.place_order(order_request)
        except Exception:
            # Row stays status='pending' on purpose — a transient failure is
            # retryable: the retry reuses the same client_order_id, lands on
            # the existing broker order if one was actually accepted, and the
            # order poller reconciles true broker-side rejections into
            # status='rejected'. Marking rejected here would kill the retry.
            # Release the claim for the same reason.
            await release_execution_claim(user_id=user_id, proposal_id=proposal_id)
            logger.exception(
                "executor: broker.place_order failed for %s — row %s stays pending",
                proposal_id, order_row_id,
            )
            raise

        if order_row_id is not None:
            try:
                await persist_order_result(order_row_id=order_row_id, broker_order=order)
            except Exception:  # noqa: BLE001 — order placed; poller heals the row
                logger.exception(
                    "executor: persist_order_result failed for %s — order poller will reconcile",
                    order_row_id,
                )

    logger.info(
        "executor: placed order proposal=%s user=%s symbol=%s qty=%d (trimmed_from=%d) broker_order_id=%s",
        proposal_id, user_id, proposal.symbol,
        adjusted_qty, proposal.qty, order.broker_order_id,
    )

    # 5. Best-effort: mark the proposal "approved" so it leaves the pending
    # list, carrying the user's exit-mode choice onto the decision row.
    # ``finalize_execution_claim`` converts the 'executing' claim we hold;
    # ``Store.decide`` only matches user_response IS NULL, so it is the
    # right call only when no decision row was claimed (MockStore mode).
    try:
        finalized = await finalize_execution_claim(
            user_id=user_id,
            proposal_id=proposal_id,
            outcome="approved",
            exit_mode=exit_mode,
        )
        if not finalized:
            await s.decide(proposal_id, "approved", user_id=user_id, exit_mode=exit_mode)
    except Exception as exc:  # noqa: BLE001
        # The order is already placed — don't fail the route just because
        # the proposal-state write hiccupped. Reconciler will catch up.
        logger.warning("executor: post-place decide() failed for %s — %s", proposal_id, exc)

    return build_execute_response(
        # No DB row means Postgres is inactive (dev). Use the
        # client_order_id — a real, stable identifier the broker also
        # knows — instead of a fabricated UUID that matches nothing.
        order_id=str(order_row_id) if order_row_id is not None else client_order_id,
        proposal_id=proposal_id,
        broker_order_id=order.broker_order_id,
        client_order_id=order.client_order_id or _client_order_id_for(proposal.id),
        symbol=order.symbol,
        side=_generic_side(order.side),
        qty=order.qty,
        requested_qty=proposal.qty,
        order_type=proposal.order_type,
        limit_price=proposal.limit_price,
        status=order.status.value if hasattr(order.status, "value") else str(order.status),
        filled_qty=order.filled_qty,
        avg_fill_price=order.avg_fill_price,
        is_paper=conn.is_paper,
        submitted_at=order.submitted_at,
        risk_reason="risk re-eval passed",
        informational_flags=list(risk_decision.informational_flags) + extra_informational_flags,
    )


# ─────────────────────────────────────────────────────────────────────
# Helpers
# ─────────────────────────────────────────────────────────────────────


async def _find_pending_proposal(
    store: Store, proposal_id: str, user_id: str | None = None
) -> ApprovalProposalDto | None:
    """Locate the proposal in the user's pending queue.

    Returns None if it's not there. The caller raises ProposalNotFound —
    we don't here because ProposalAlreadyExecuted (out-of-pending because
    it was already approved) needs the same code path but a different
    error, and we don't yet track that distinction in the Store.
    """
    for p in await store.list_pending(user_id):
        if p.id == proposal_id:
            return p
    return None


async def _load_db_state_or_fail(
    user_id: str, current_equity: float | None, source: str | None = None
) -> DbRiskState:
    """Halt + PDT + daily-drawdown state from Postgres — FAIL CLOSED.

    The execution moment is the one place the system must never run blind:
    if the DB-owned risk state can't be read, we refuse to place the order
    rather than evaluating with no-halt/no-PDT defaults.

    MockStore dev mode (USE_POSTGRES unset) has no halt/PDT tables at all —
    returns defaults with a loud log so a misconfigured prod box is visible.
    """
    if not env_flag("USE_POSTGRES"):
        logger.warning(
            "executor: USE_POSTGRES is off — halt/PDT state unavailable, "
            "using permissive dev defaults. NEVER run live trading this way."
        )
        return DbRiskState()
    try:
        from engine.db.session import async_session_factory

        return await load_db_risk_state(
            async_session_factory(), user_id=user_id, current_equity=current_equity,
            source=source,
        )
    except Exception as exc:  # noqa: BLE001 — any failure here fails closed
        raise ExecutorError(
            "Execution blocked: halt/PDT risk state could not be loaded — "
            "failing closed. See server logs."
        ) from exc


async def _build_risk_context(
    broker: "BrokerInterface", *, user_id: str, source: str | None = None
) -> RiskContext:
    """Broker = freshest equity/positions; Postgres = halt + PDT state.

    We deliberately don't pull equity/positions from ``positions_snapshot``
    — the reconciler's snapshot can be up to 30s stale, and the
    order-placement moment is exactly when we want the freshest read. The
    DB still owns what the broker can't tell us: circuit-breaker status,
    PDT day-trade count, wash-sale history, and today's drawdown baseline.
    """
    equity = await broker.get_account_equity()
    buying_power = await broker.get_buying_power()
    broker_positions = await broker.list_positions()
    positions = tuple(
        PortfolioPosition(
            symbol=p.symbol,
            qty=p.qty,
            avg_entry_price=p.avg_entry_price,
            market_value=p.market_value,
            sector=sector_for(p.symbol),
            is_option=p.is_option,
            multiplier=p.multiplier,
        )
        for p in broker_positions
    )
    cash = max(0.0, equity - sum(p.market_value for p in positions))

    # The drawdown baseline must come from THIS broker's snapshots: equity
    # here is in its currency.
    db_state = await _load_db_state_or_fail(user_id, equity, source)
    options_trading_level = await broker.get_options_trading_level()

    return RiskContext(
        account_equity=equity,
        cash=cash,
        buying_power=buying_power,
        open_positions=positions,
        day_trades_last_5d=db_state.day_trades_last_5d,
        recent_losing_closes=db_state.recent_losing_closes,
        daily_pnl=db_state.daily_pnl,
        daily_pnl_pct=db_state.daily_pnl_pct,
        drawdown_halted=db_state.drawdown_halted,
        drawdown_halt_reason=db_state.drawdown_halt_reason,
        drawdown_halted_at=db_state.drawdown_halted_at,
        options_trading_level=options_trading_level,
    )


@dataclass(frozen=True)
class RiskInputs:
    """Everything the risk chain needs that the DTO doesn't carry.

    Assembled by ``load_risk_inputs`` from the originating
    ``agent_decisions`` row + the orders table. Defaults are the
    conservative "we know nothing" position, not a permissive one: an
    absent council confidence falls back to conviction (logged), and the
    intraday flags stay False only when nothing says otherwise.
    """

    council_confidence: float | None = None
    specialists: tuple[SpecialistScore, ...] = ()
    closes_intraday_position: bool = False
    is_intraday: bool = False


def _flag_from(source: dict[str, object], *names: str) -> bool | None:
    for name in names:
        if name in source:
            return bool(source[name])
    return None


async def load_risk_inputs(
    proposal: ApprovalProposalDto, *, user_id: str
) -> RiskInputs:
    """Rebuild the council's risk inputs for the execution-time re-run.

    Without this the executor's re-check was strictly WEAKER than the
    council's: ``pdt_block`` (FINRA), ``mis_square_off_block`` and
    ``min_specialist_avg_score`` could never fire at the moment an order
    actually goes to the broker, and the confidence floor was checked
    against ``conviction/5`` rather than the number the council emitted.
    """
    from app.services.orders.decision_risk import had_same_day_entry, load_decision_risk_row

    row = await load_decision_risk_row(proposal_id=proposal.id, user_id=user_id)
    stored = row.proposal if row is not None else {}

    confidence = row.council_confidence if row is not None else None
    if confidence is None and row is not None:
        confidence = row.judge_confidence
    # The DTO carries it too; _re_run_risk falls back to that. Only warn
    # when NEITHER source has it.
    if confidence is None and proposal.council_confidence is None:
        logger.info(
            "executor: no council confidence recorded for proposal=%s — "
            "min_council_confidence self-gates out of the re-check. The "
            "council already applied the floor to the real number at "
            "draft time; re-deriving one here would score a different "
            "quantity against it.",
            proposal.id,
        )

    specialists = tuple(
        SpecialistScore(name=name, score=score, confidence=conf)
        for name, score, conf in (row.specialists if row is not None else ())
    )

    # Explicit flags on the stored proposal win; otherwise derive. A SELL of
    # a name we bought earlier in the same NY session IS a day trade.
    closes_intraday = _flag_from(
        stored, "closesIntradayPosition", "closes_intraday_position"
    )
    if closes_intraday is None:
        closes_intraday = proposal.side == "SELL" and await had_same_day_entry(
            user_id=user_id, symbol=proposal.symbol
        )

    is_intraday = _flag_from(stored, "isIntraday", "is_intraday") or False

    return RiskInputs(
        council_confidence=confidence,
        specialists=specialists,
        closes_intraday_position=bool(closes_intraday),
        is_intraday=bool(is_intraday),
    )


def _re_run_risk(
    proposal: ApprovalProposalDto,
    context: RiskContext,
    caps: RiskCaps | None,
    inputs: RiskInputs | None = None,
) -> "RiskDecisionLike":
    """Translate ApprovalProposalDto → RiskProposal + call evaluate.

    The mapping is lossy on purpose — the risk engine doesn't care about
    bull/bear narrative, just the trade shape — but it must not be lossy
    about anything a RULE reads. ``inputs`` carries the council fields the
    DTO drops (confidence, specialist scores) and the intraday flags the
    regulatory rules gate on.
    """
    inputs = inputs or RiskInputs()
    # None is passed through DELIBERATELY. Conviction (1-5, "how big a
    # bet") is NOT the council's confidence ("how likely to work") — the
    # Drafter emits them separately — and this used to substitute
    # conviction_level/5 when the real value was missing, then score that
    # against a floor calibrated for confidence. Because the approval DTO
    # never persisted confidence, that fallback fired on EVERY approval:
    # any pick with conviction<=2 scored 0.40 and was refused at click
    # time under the 0.42 aggressive floor, having already been surfaced
    # as approvable. AMZN 2026-08-31 was drafted at confidence 0.54.
    #
    # A None here makes min_council_confidence self-gate out (see
    # engine.risk.types.RiskProposal.confidence). That is correct rather
    # than lax: confidence is fixed at draft time, so the council pass is
    # the authority on it and has already applied the floor. The rules
    # that re-run here are the ones the world can change underneath —
    # price, buying power, drawdown state, PDT.
    # The DTO carries the council's confidence too (schemas/approvals.py),
    # so a missing/foreign decision row or USE_POSTGRES=0 does not silently
    # drop it. Both absent → None → the rule self-gates out.
    confidence = (
        inputs.council_confidence
        if inputs.council_confidence is not None
        else proposal.council_confidence
    )

    if proposal.is_option:
        risk_proposal: RiskProposal = _option_risk_proposal(proposal, confidence, inputs)
        return evaluate(risk_proposal, context, caps, specialists=inputs.specialists)

    last_price = proposal.estimated_notional / max(proposal.qty, 1)
    risk_proposal = RiskProposal(
        symbol=proposal.symbol,
        side=RiskSide(proposal.side),
        qty=proposal.qty,
        estimated_notional=proposal.estimated_notional,
        last_price=last_price,
        confidence=confidence,
        closes_intraday_position=inputs.closes_intraday_position,
        is_intraday=inputs.is_intraday,
        # Short-side inputs. Without these, shortable_check/short_requires_stop
        # veto EVERY short unconditionally at this last-line-of-defense
        # check (both read None as "unknown" and fail closed) regardless of
        # whether ALLOW_SHORTS is on and the council already cleared it.
        stop_price=proposal.stop_loss,
        shortable=proposal.shortable,
        easy_to_borrow=proposal.easy_to_borrow,
    )
    return evaluate(risk_proposal, context, caps, specialists=inputs.specialists)


async def _margin_refusal(
    broker: object, request: OrderRequest, risk_decision: RiskDecisionLike
) -> ExecuteResponse | None:
    """``insufficient_margin`` when the broker quotes more margin plus
    charges than the account has available (PLAN_ZERODHA Z3), else None.

    Only a broker with ``order_margin`` (ZerodhaBroker) is checked. A
    failed quote lets the order through: the broker still refuses an
    unfunded order itself, so the gate only ever adds a name, never a new
    way to be blocked by an outage."""
    quote = getattr(broker, "order_margin", None)
    if quote is None:
        return None
    try:
        required = float(await quote(request))
        available = float(await broker.get_buying_power())  # type: ignore[attr-defined]
    except Exception:
        logger.warning(
            "executor: margin quote unavailable for %s; the broker remains the final check",
            request.symbol, exc_info=True,
        )
        return None
    if required <= available:
        return None
    logger.info(
        "executor: insufficient_margin on %s: needs %.2f, available %.2f",
        request.symbol, required, available,
    )
    return ExecuteResponse(
        order=None,
        risk_blocked=True,
        risk_reason=(
            f"The broker needs {required:,.2f} (margin plus charges) to place this "
            f"order; the account has {available:,.2f} available."
        ),
        risk_veto_rule="insufficient_margin",
        informational_flags=list(risk_decision.informational_flags),
    )


def _wire_symbol_for(proposal: ApprovalProposalDto) -> str:
    """The symbol the BROKER is addressed with.

    Deliberately not the same thing as ``proposal.symbol``. Domain code keeps
    the UNDERLYING everywhere — ``agent_decisions.symbol``, the daily-cron's
    one-decision-per-(user, symbol, day) dedup, ghost marking against daily
    closes, and every UI list all read it, and an OCC string breaks each of
    them in a different way. The OCC contract string appears only here, on the
    wire, and in broker-position matching (Alpaca keys option positions by
    OCC).

    Equities are unaffected: ``occ_symbol`` is None for them.
    """
    if proposal.is_option:
        return proposal.occ_symbol or proposal.symbol
    return proposal.symbol


def _option_risk_proposal(
    proposal: ApprovalProposalDto, confidence: float, inputs: RiskInputs
) -> RiskProposal:
    """Build the options ``RiskProposal`` for the executor's re-risk-check.

    Unlike the equity path, the premium comes from ``proposal.limit_price``
    — the authoritative per-contract premium options are always
    priced/executed at (see the LIMIT-only order construction in
    ``_execute_via_broker``) — never a reverse-computed
    ``estimated_notional / qty``, which is wrong for options twice over: it
    is a per-SHARE equity price, not a per-CONTRACT premium, and it carries
    no multiplier. Falls back to ``proposal.ask`` (the last quoted ask at
    draft time) only if a limit price was somehow never set.

    Every ``OptionLegDetails`` field is read straight off the persisted DTO
    (which mirrors that type field-for-field — see
    ``ApprovalProposalDto``'s options block) rather than re-fetching the
    chain: the executor's re-risk-check re-verifies against what was
    ALREADY known at drafting time, the same "re-run against the same
    inputs the council used" contract ``load_risk_inputs`` documents for
    confidence/specialist scores.
    """
    occ = _wire_symbol_for(proposal)
    parsed = OccSymbol.try_parse(occ)
    action = proposal.option_action or "buy_to_open"

    option = OptionLegDetails(
        underlying_symbol=parsed.underlying if parsed is not None else occ,
        occ_symbol=occ,
        contract_type=(
            proposal.contract_type
            if proposal.contract_type is not None
            else contract_type_of(parsed.contract_type if parsed is not None else "call")
        ),
        strike=(
            proposal.strike
            if proposal.strike is not None
            else (parsed.strike if parsed is not None else 0.0)
        ),
        expiry=(
            proposal.expiry_date
            if proposal.expiry_date is not None
            else (parsed.expiry if parsed is not None else _date.today())
        ),
        multiplier=proposal.multiplier or 100,
        action=action,
        open_interest=proposal.open_interest,
        volume=proposal.volume,
        bid=proposal.bid,
        ask=proposal.ask,
        implied_volatility=proposal.implied_volatility,
        days_to_earnings=proposal.days_to_earnings,
    )
    premium_per_contract = (
        proposal.limit_price if proposal.limit_price is not None else (proposal.ask or 0.0)
    )
    return to_risk_proposal(
        symbol=occ,
        side=RiskSide.BUY if action == "buy_to_open" else RiskSide.SELL,
        qty=proposal.qty,
        estimated_notional=proposal.estimated_notional,
        last_price=premium_per_contract,
        confidence=confidence,
        option=option,
        closes_intraday_position=inputs.closes_intraday_position,
        is_intraday=inputs.is_intraday,
        # The broker's lot size, from the instruments dump at draft time,
        # so lot_size_block does not fall back to the caps table.
        lot_size=proposal.lot_size,
    )


def _broker_side_for(proposal: ApprovalProposalDto) -> Side:
    """The broker-wire ``Side`` for this proposal.

    Options use the two options-only values (``BUY_TO_OPEN``/
    ``SELL_TO_CLOSE``), keyed off ``option_action`` — not the bare equity
    ``Side(proposal.side)`` mapping, which only knows BUY/SELL. Alpaca
    needs the open/close nuance on the wire (it drives ``position_intent``
    — see ``broker.alpaca``). This function does not itself validate that
    ``option_action`` is one of the two Phase A values — a risk-blocked
    proposal never reaches here, and ``naked_short_forbidden`` is what
    guarantees the value at the risk gate, unconditionally.
    """
    if proposal.is_option:
        return (
            Side.BUY_TO_OPEN if proposal.option_action == "buy_to_open" else Side.SELL_TO_CLOSE
        )
    return Side(proposal.side)


_GENERIC_SIDE = {
    "BUY": "BUY",
    "SELL": "SELL",
    "BUY_TO_OPEN": "BUY",
    "SELL_TO_CLOSE": "SELL",
}


def _generic_side(side: object) -> str:
    """Collapse a broker-wire ``Side`` (BUY/SELL/BUY_TO_OPEN/SELL_TO_CLOSE)
    down to the plain BUY/SELL the ``OrderResponse`` DTO's ``side`` field
    is typed to — mirrors ``orders.side``'s own "stays plain BUY/SELL, the
    open/close nuance lives elsewhere" contract (see the options
    migration's docstring) at the API response boundary.
    """
    raw = side.value if hasattr(side, "value") else str(side)
    return _GENERIC_SIDE.get(raw, raw)


def _client_order_id_for(proposal_id: str) -> str:
    """Stable per-proposal client order id. Alpaca de-dupes on this for
    ~24h, so a retry of execute_proposal with the same proposal lands
    on the EXISTING order, not a duplicate.
    """
    # Alpaca's max length is 128 chars; our proposal ids fit comfortably.
    return f"agent-exec-{proposal_id}"


# Forward-decl alias for the return type — RiskDecision is a frozen
# dataclass; we re-export the name here to keep _re_run_risk's signature
# readable without dragging the import into the public surface.
from engine.risk import RiskDecision as RiskDecisionLike  # noqa: E402,F401
