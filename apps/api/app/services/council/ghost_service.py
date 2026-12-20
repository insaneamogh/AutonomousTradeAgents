"""Ghost P&L + veto-ledger aggregates.

Reads ``ghost_outcomes`` (joined to ``agent_decisions``) and reduces to
the two headline numbers — "the risk engine saved you $X" and "your
passes cost you $Y" — plus the per-rule veto scorecard.

Both builders take a REQUIRED ``user_id`` and filter on the indexed
``agent_decisions.user_id``. They previously aggregated the whole table,
so /ghost/summary and /risk/vetoes reported other tenants' blocked
notional and ghost P&L as the caller's own numbers.
"""

from __future__ import annotations

import os
import uuid
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta

from sqlalchemy import and_, case, func, or_, select
from sqlalchemy.sql.elements import ColumnElement

from app.services.orders.positions_service import _DEAD_ORDER_STATUSES
from engine.db import async_session_factory
from engine.db.models import AgentDecision, GhostOutcome, Order
from engine.risk.markets import INDIA_EXCHANGES

# Reusing RiskCaps.from_env()'s own profile-name resolution rather than a
# second, possibly-diverging re-derivation (CLAUDE.md §4.4) — this is the
# exact same env-var read `from_env()` itself does, just exposed here so
# the ledger can DISCLOSE which profile is live without needing a full
# RiskCaps instance.
from engine.risk.types import _select_risk_profile
from trading_agents.jobs.ghost_eval import trading_day_offset
from trading_agents.memory.decision_log import ALL_USERS


class _NoSuchTenant(Exception):
    """``user_id`` wasn't a UUID, so it can't match any decision row."""


MARKET_CURRENCY: dict[str, str] = {"US": "USD", "IN": "INR"}
"""Market code -> the currency every money figure in that ledger is in."""


def _check_market(market: str) -> str:
    """Return ``market`` unchanged, or raise ``ValueError`` for anything else."""
    if market not in MARKET_CURRENCY:
        raise ValueError(f"market must be one of {sorted(MARKET_CURRENCY)}, got {market!r}")
    return market


def _tenant_filters(user_id: str, market: str = "US") -> list[ColumnElement[bool]]:
    """WHERE fragment scoping a query to ``user_id`` and one market's ledger.

    The user clause is absent only for the ``ALL_USERS`` sentinel. A malformed
    id raises — an unparseable tenant must never widen into "every row". The
    market clause is always present: rupees and dollars are never summed.
    """
    _check_market(market)
    ledger = _USD_LEDGER if market == "US" else _INR_LEDGER
    if user_id == ALL_USERS:
        return [ledger]
    try:
        return [AgentDecision.user_id == uuid.UUID(user_id), ledger]
    except (ValueError, TypeError, AttributeError) as exc:
        raise _NoSuchTenant(user_id) from exc


# An NSE refusal's ghost P&L is in rupees (docs/PLAN_ZERODHA.md). The two
# ledgers are disjoint and each is single-currency: "US" is everything that
# is not an India-exchange symbol (today's behaviour, unchanged), "IN" is
# exactly the India-exchange symbols.
_INDIA_SYMBOL = or_(*[AgentDecision.symbol.like(f"{ex}:%") for ex in sorted(INDIA_EXCHANGES)])
_USD_LEDGER = ~_INDIA_SYMBOL
_INR_LEDGER = _INDIA_SYMBOL


@dataclass
class GhostBucket:
    count: int
    ghost_pnl: float
    pending_count: int
    # The next two exist so the frontend can explain "N pending" instead of
    # leaving it looking identical to a feature that was never built (a
    # real user complaint — see the Dashboard/Insights "pending" tiles).
    # Both describe the OLDEST still-marking row in this bucket, i.e. the
    # next one expected to finalize.
    oldest_pending_triggered_at: datetime | None = None
    oldest_pending_remaining_trading_days: int | None = None
    marked_pnl: float = 0.0
    """``ghost_pnl`` PLUS the running mark on every still-``partial`` row.

    ``ghost_pnl`` is the strict number and stays final-only: it is what
    the product claims. But a ghost finalizes only after
    ``horizon_days`` TRADING days, so on any window shorter than a week
    the strict number is 0.00 and the tile renders "$—" while the
    database is already holding real, marked-to-market counterfactuals.
    That is the Refusal Ledger — the entry's whole differentiator —
    showing nothing on precisely the days someone is looking at it.

    So this is reported ALONGSIDE, never instead: label it "so far"
    wherever it renders, never "saved". ``marked_count`` says how much of
    it is still provisional."""
    marked_count: int = 0
    """How many rows contribute to ``marked_pnl`` (finals + marked
    partials). Strictly ``>= count - pending_count``; the difference is
    the partials."""
    loss_avoided_usd: float = 0.0
    """Sum of the NEGATIVE marks, as a positive number — what these
    refusals would have LOST.

    Split from ``upside_blocked_usd`` because ``saved_usd`` collapses a
    two-sided distribution into one non-negative number: on 2026-09-04 the
    vetoed bucket held $30,788 of avoided losses AND $32,967 of blocked
    gains, netting +$2,179, and ``max(0.0, -2179)`` floored the tile to
    ``$0`` — rendering "our vetoes cost us money" identically to "no data".
    Both halves are the interesting part and neither survives a net."""
    upside_blocked_usd: float = 0.0
    """Sum of the POSITIVE marks — what these refusals would have MADE."""


@dataclass
class GhostSummary:
    window_days: int
    as_of: datetime
    vetoed: GhostBucket
    declined: GhostBucket
    saved_usd: float
    """Every ``*_usd`` field (here and on the buckets/rules) is named for wire
    compatibility only: it is in ``currency`` (USD for market "US", INR for
    "IN"). Never add figures from two different ``currency`` values."""
    missed_usd: float
    saved_so_far_usd: float = 0.0
    """``saved_usd`` computed over marks-so-far instead of finals only.
    PROVISIONAL — a partial can still move. Render it as "so far", never
    as the headline claim; ``saved_usd`` remains the number the product
    stands behind. See ``GhostBucket.marked_pnl``."""
    missed_so_far_usd: float = 0.0
    """The ``missed_usd`` counterpart. Same provisional contract."""
    market: str = "US"
    currency: str = "USD"


@dataclass
class VetoRuleRow:
    rule: str
    count: int
    blocked_notional: float
    ghost_pnl: float | None
    """FINALS ONLY — the number the product stands behind. ``None`` until a
    ghost under this rule reaches its full horizon."""
    prevented_loss_usd: float | None
    last_at: datetime | None
    latest_decision_id: str | None = None
    latest_symbol: str | None = None
    marked_pnl: float | None = None
    """``ghost_pnl`` plus every still-``partial`` mark under this rule.

    PROVISIONAL — a partial can still move. Exists because a ghost finalizes
    only after ``horizon_days`` TRADING days: on 2026-09-04 all 101 marked
    refusals were `partial` and the earliest could not finalize until ~Sep 8,
    so every per-rule cell rendered "pending" while the table already held
    real marked-to-market counterfactuals priced against live Alpaca option
    quotes. Render it labelled "so far", never as the settled number."""
    marked_count: int | None = None
    """How many ghosts contribute to ``marked_pnl`` (finals + marked partials)."""
    loss_avoided_usd: float | None = None
    """Sum of the NEGATIVE marks — what this rule's refusals would have lost.

    Split from ``upside_blocked_usd`` because collapsing a two-sided
    distribution into one signed total is what made the summary tiles read
    as broken: a rule can block $19,537 of losses AND $12,135 of gains, and
    only the net survived. Both halves are the interesting part."""
    upside_blocked_usd: float | None = None
    """Sum of the POSITIVE marks — what this rule's refusals would have made."""
    loss_avoided_count: int = 0
    gain_missed_count: int = 0
    flat_count: int = 0
    unpriced_count: int = 0


@dataclass
class DecisionCounts:
    """Each decision belongs in exactly one group. Veto marks can still move."""

    total: int = 0
    executed: int = 0
    loss_avoided: int = 0
    gain_missed: int = 0
    flat: int = 0
    unpriced: int = 0
    held: int = 0
    pending: int = 0
    declined: int = 0
    expired: int = 0
    other: int = 0


@dataclass
class TrimRuleRow:
    """One rule that SHRANK trades rather than blocking them."""

    rule: str
    count: int
    """How many approved trades this rule resized."""


@dataclass
class VetoLedger:
    window_days: int
    total_vetoes: int
    total_blocked_notional: float
    rules: list[VetoRuleRow]
    risk_profile: str
    decision_counts: DecisionCounts = field(default_factory=DecisionCounts)
    trims: list[TrimRuleRow] = field(default_factory=list)
    """Partial refusals, kept in their own list rather than mixed into
    ``rules``. A trim approved a smaller trade; a veto approved nothing.
    Summing them together would inflate the veto count with events that
    did not stop a trade — the same class of error that once let every
    strategy-fit HOLD land in this ledger as ``unnamed_rule``."""

    total_trims: int = 0
    market: str = "US"
    currency: str = "USD"
    """Currency of ``total_blocked_notional`` and every ``*_usd`` / pnl field
    on the rules (the names are wire-compat; the unit is this)."""


def _empty_summary(window_days: int, market: str = "US") -> GhostSummary:
    """Zeroed summary — what an unknown tenant sees."""
    empty = GhostBucket(count=0, ghost_pnl=0.0, pending_count=0)
    return GhostSummary(
        window_days=window_days,
        as_of=datetime.now(UTC),
        vetoed=empty,
        declined=empty,
        saved_usd=0.0,
        missed_usd=0.0,
        market=market,
        currency=MARKET_CURRENCY[market],
    )


def _bucket_from_rows(
    rows: Sequence[tuple[GhostOutcome, datetime]],
    reasons: tuple[str, ...],
    *,
    now: datetime,
) -> GhostBucket:
    """Pure aggregation, no DB — split out so it's testable in isolation,
    same reason ``count_trim_rules`` is split from its query below.

    ``oldest_pending_*`` walks the still-marking rows (status != "final",
    or "final" with no ``ghost_pnl`` yet — the same "not in finals" set
    ``pending_count`` already counted) for the one with the EARLIEST
    ``triggered_at``. That row is the next one expected to finalize, so its
    remaining trading-day count is the single most useful thing to tell a
    user staring at a `$—` tile: not just "N pending" but "here is when
    the next one resolves."

    Uses ``trading_day_offset`` — the exact function
    ``ghost_eval.evaluate_ghosts`` uses to decide when a ghost actually
    flips to ``final`` — rather than a second hand-rolled day count, so
    this can never disagree with the real finalization date (CLAUDE.md
    §4.4).
    """
    subset = [(g, t) for g, t in rows if g.reason in reasons]
    finals = [g for g, _ in subset if g.status == "final" and g.ghost_pnl is not None]
    final_ids = {id(g) for g in finals}
    pending_pairs = [(g, t) for g, t in subset if id(g) not in final_ids]

    oldest_pending_triggered_at: datetime | None = None
    oldest_pending_remaining_trading_days: int | None = None
    for g, triggered_at in pending_pairs:
        if triggered_at is None:
            continue
        if oldest_pending_triggered_at is not None and triggered_at >= oldest_pending_triggered_at:
            continue
        oldest_pending_triggered_at = triggered_at
        elapsed = trading_day_offset(triggered_at.date(), now.date())
        oldest_pending_remaining_trading_days = max(0, g.horizon_days - elapsed)

    # Every row carrying a mark, final or not. `evaluate_ghosts` writes
    # `ghost_pnl` on each pass, so a `partial` row's value is a real
    # mark-to-market against a real price — just not the one at the
    # horizon yet.
    marked = [g for g, _ in subset if g.ghost_pnl is not None]

    return GhostBucket(
        count=len(subset),
        ghost_pnl=round(sum(float(g.ghost_pnl) for g in finals), 2),
        pending_count=len(subset) - len(finals),
        oldest_pending_triggered_at=oldest_pending_triggered_at,
        oldest_pending_remaining_trading_days=oldest_pending_remaining_trading_days,
        marked_pnl=round(sum(float(g.ghost_pnl) for g in marked), 2),
        marked_count=len(marked),
        loss_avoided_usd=round(
            -sum(float(g.ghost_pnl) for g in marked if float(g.ghost_pnl) < 0), 2
        ),
        upside_blocked_usd=round(
            sum(float(g.ghost_pnl) for g in marked if float(g.ghost_pnl) > 0), 2
        ),
    )


async def build_ghost_summary(
    window_days: int = 30, *, user_id: str, market: str = "US"
) -> GhostSummary:
    """Vetoed/declined ghost P&L for ``user_id`` over the window, one market."""
    _check_market(market)
    now = datetime.now(UTC)
    cutoff = now - timedelta(days=window_days)
    try:
        tenant = _tenant_filters(user_id, market)
    except _NoSuchTenant:
        return _empty_summary(window_days, market)
    session_factory = async_session_factory()
    async with session_factory() as session:
        rows = (
            (
                await session.execute(
                    select(GhostOutcome, AgentDecision.triggered_at)
                    .join(AgentDecision, _observed_ghost())
                    .where(AgentDecision.triggered_at >= cutoff, *tenant)
                )
            )
            .all()
        )

    vetoed = _bucket_from_rows(rows, ("vetoed",), now=now)
    declined = _bucket_from_rows(rows, ("declined", "expired"), now=now)
    return GhostSummary(
        window_days=window_days,
        as_of=now,
        vetoed=vetoed,
        declined=declined,
        # Vetoed picks that WOULD have lost money = savings.
        saved_usd=round(max(0.0, -vetoed.ghost_pnl), 2),
        # Declined picks that WOULD have made money = missed upside.
        missed_usd=round(max(0.0, declined.ghost_pnl), 2),
        # Same two quantities computed over marks-so-far rather than
        # finals only. Provisional by construction — the UI must label
        # them as such — but they are what the ledger actually has to
        # show on any day before the first horizon lands.
        saved_so_far_usd=round(max(0.0, -vetoed.marked_pnl), 2),
        missed_so_far_usd=round(max(0.0, declined.marked_pnl), 2),
        market=market,
        currency=MARKET_CURRENCY[market],
    )


async def build_veto_ledger(
    window_days: int = 30, *, user_id: str, market: str = "US"
) -> VetoLedger:
    """Per-rule veto scorecard for ``user_id`` over the window, one market."""
    _check_market(market)
    now = datetime.now(UTC)
    cutoff = now - timedelta(days=window_days)
    # Same env var, same resolution `RiskCaps.from_env()` itself uses —
    # computed once, reused on every return path below.
    risk_profile = _select_risk_profile(os.environ.get("RISK_PROFILE", ""))
    try:
        tenant = _tenant_filters(user_id, market)
    except _NoSuchTenant:
        return VetoLedger(
            window_days=window_days,
            total_vetoes=0,
            total_blocked_notional=0.0,
            rules=[],
            risk_profile=risk_profile,
            market=market,
            currency=MARKET_CURRENCY[market],
        )
    session_factory = async_session_factory()
    async with session_factory() as session:
        rows = (
            (
                await session.execute(
                    select(AgentDecision, GhostOutcome)
                    .outerjoin(GhostOutcome, _observed_ghost())
                    .where(
                        AgentDecision.risk_approved.is_(False),
                        # A veto is a NAMED deterministic rule refusing a
                        # drafted proposal. Filtering on risk_approved
                        # alone also swept up every strategy-fit HOLD —
                        # symbols that matched no setup and so never
                        # reached the risk engine at all. Those have no
                        # rule and no proposal, and they were landing in
                        # the ledger as "unnamed_rule", which both
                        # overstated the veto count and made the per-rule
                        # scorecard read as broken.
                        AgentDecision.risk_veto_rule.is_not(None),
                        AgentDecision.triggered_at >= cutoff,
                        *tenant,
                    )
                )
            )
            .all()
        )

    by_rule: dict[str, list[tuple[AgentDecision, GhostOutcome | None]]] = {}
    for dec, ghost in rows:
        # The query guarantees a rule name; the fallback only guards a
        # row written before rule names were mandatory.
        rule = dec.risk_veto_rule or "unnamed_rule"
        by_rule.setdefault(rule, []).append((dec, ghost))

    out: list[VetoRuleRow] = []
    total_notional = 0.0
    for rule, pairs in by_rule.items():
        notional = 0.0
        ghost_finals: list[float] = []
        # Every mark this rule has, final or not. `evaluate_ghosts` writes
        # `ghost_pnl` on each pass, so a `partial` row's value is a real
        # mark against a real price — just not the one at the horizon yet.
        ghost_marks: list[float] = []
        latest = max((dec for dec, _ in pairs), key=lambda d: (d.triggered_at, str(d.id)))
        for dec, ghost in pairs:
            p = dec.proposal if isinstance(dec.proposal, dict) else {}
            n = p.get("estimatedNotional", p.get("estimated_notional"))
            if isinstance(n, (int, float)):
                notional += float(n)
            if ghost is not None and ghost.ghost_pnl is not None:
                value = float(ghost.ghost_pnl)
                ghost_marks.append(value)
                if ghost.status == "final":
                    ghost_finals.append(value)
        ghost_pnl = round(sum(ghost_finals), 2) if ghost_finals else None
        out.append(
            VetoRuleRow(
                rule=rule,
                count=len(pairs),
                blocked_notional=round(notional, 2),
                ghost_pnl=ghost_pnl,
                prevented_loss_usd=round(max(0.0, -ghost_pnl), 2) if ghost_pnl is not None else None,
                last_at=latest.triggered_at,
                latest_decision_id=str(latest.id),
                latest_symbol=latest.symbol,
                marked_pnl=round(sum(ghost_marks), 2) if ghost_marks else None,
                marked_count=len(ghost_marks) or None,
                loss_avoided_count=sum(v < 0 for v in ghost_marks),
                gain_missed_count=sum(v > 0 for v in ghost_marks),
                flat_count=sum(v == 0 for v in ghost_marks),
                unpriced_count=len(pairs) - len(ghost_marks),
                loss_avoided_usd=(
                    round(sum(v for v in ghost_marks if v < 0), 2) if ghost_marks else None
                ),
                upside_blocked_usd=(
                    round(sum(v for v in ghost_marks if v > 0), 2) if ghost_marks else None
                ),
            )
        )
        total_notional += notional

    out.sort(key=lambda r: r.count, reverse=True)
    trims = await _trim_rows(cutoff=cutoff, tenant=tenant)
    counts = await _decision_counts(rules=out, cutoff=cutoff, now=now, tenant=tenant)
    return VetoLedger(
        window_days=window_days,
        total_vetoes=sum(r.count for r in out),
        total_blocked_notional=round(total_notional, 2),
        rules=out,
        decision_counts=counts,
        risk_profile=risk_profile,
        trims=trims,
        total_trims=sum(t.count for t in trims),
        market=market,
        currency=MARKET_CURRENCY[market],
    )


async def _decision_counts(
    *,
    rules: list[VetoRuleRow],
    cutoff: datetime,
    now: datetime,
    tenant: list[ColumnElement[bool]],
) -> DecisionCounts:
    """Reuse the exact veto marks in the ledger and classify all remaining runs.

    A positive fill, including a partial, is the evidence of execution.
    Approval alone can mean a rejected order or no order at all. Only look
    up the latest order on unfilled approvals, so retries cannot add dots.
    """
    counts = DecisionCounts(
        total=sum(r.count for r in rules),
        loss_avoided=sum(r.loss_avoided_count for r in rules),
        gain_missed=sum(r.gain_missed_count for r in rules),
        flat=sum(r.flat_count for r in rules),
        unpriced=sum(r.unpriced_count for r in rules),
    )
    latest_status = (
        select(Order.status)
        .where(Order.user_id == AgentDecision.user_id, Order.agent_decision_id == AgentDecision.id)
        .order_by(Order.submitted_at.desc(), Order.id.desc())
        .limit(1)
        .correlate(AgentDecision)
        .scalar_subquery()
    )
    d = AgentDecision
    stmt = select(
        d.final_action, d.user_response, d.risk_approved, d.fill_qty, d.proposal["side"].astext,
        func.coalesce(d.proposal["expiresAt"].astext, d.proposal["expires_at"].astext),
        case((and_(d.user_response == "approved", func.coalesce(d.fill_qty, 0) <= 0), latest_status)),
    ).where(
        or_(d.risk_approved.is_(True), d.risk_veto_rule.is_(None)),
        d.triggered_at >= cutoff,
        *tenant,
    )
    session_factory = async_session_factory()
    async with session_factory() as session:
        rows = (await session.execute(stmt)).all()
    for action, response, approved, filled, side, expiry, status in rows:
        counts.total += 1
        if filled and filled > 0:
            counts.executed += 1
        elif response in ("declined", "rejected"):
            counts.declined += 1
        elif response == "expired":
            counts.expired += 1
        elif response == "executing" or (
            response == "approved" and status and status not in _DEAD_ORDER_STATUSES
        ):
            counts.pending += 1
        elif response is None and approved and side in ("BUY", "SELL"):
            try:
                expired = expiry is not None and datetime.fromisoformat(expiry) < now
            except (TypeError, ValueError):
                counts.other += 1  # malformed historical expiry
            else:
                if expired:
                    counts.expired += 1
                else:
                    counts.pending += 1
        elif action == "HOLD" and not side and not response:
            counts.held += 1
        else:
            counts.other += 1
    return counts


async def _trim_rows(
    *, cutoff: datetime, tenant: list[ColumnElement[bool]]
) -> list[TrimRuleRow]:
    """Rules that shrank a trade instead of blocking it.

    Read from ``reasoning.risk_trim_rules`` on APPROVED rows, which is why
    this cannot be folded into the veto query above: a trim lives on a row
    whose ``risk_veto_rule`` is NULL and whose ``risk_approved`` is true.
    They are the same story ("risk refused something") told about
    different rows, so they are counted separately and never summed.

    Filtering happens in Python rather than in a JSONB predicate: the list
    is short (one window of one tenant's decisions), and a ``->>`` array
    containment expression here would be one more place for the field name
    to drift out of sync with ``runtime._reasoning_block``.
    """
    session_factory = async_session_factory()
    async with session_factory() as session:
        rows = (
            (
                await session.execute(
                    select(AgentDecision.reasoning).where(
                        AgentDecision.risk_approved.is_(True),
                        AgentDecision.triggered_at >= cutoff,
                        AgentDecision.reasoning.is_not(None),
                        *tenant,
                    )
                )
            )
            .scalars()
            .all()
        )

    return count_trim_rules(rows)


def count_trim_rules(reasonings: Sequence[object]) -> list[TrimRuleRow]:
    """Tally ``reasoning.risk_trim_rules`` across decision rows.

    Split out from the query so the aggregation is testable without a
    database. Tolerant by construction: a row with no ``reasoning``, a
    non-dict, a missing key, or a non-string entry is skipped rather than
    raising — these rows are historical JSONB written by several
    generations of this code, and one malformed row must not empty the
    whole ledger.
    """
    counts: dict[str, int] = {}
    for reasoning in reasonings:
        if not isinstance(reasoning, dict):
            continue
        rules = reasoning.get("risk_trim_rules")
        if not isinstance(rules, list):
            continue
        for rule in rules:
            if isinstance(rule, str) and rule:
                counts[rule] = counts.get(rule, 0) + 1

    # Ties break alphabetically so the ledger's row order is stable across
    # reloads — a scorecard that reshuffles on refresh reads as broken.
    return sorted(
        (TrimRuleRow(rule=r, count=c) for r, c in counts.items()),
        key=lambda t: (-t.count, t.rule),
    )


@dataclass
class VetoExemplar:
    """The single most extreme finalized ghost under one rule — the "story
    trade" (IMPL_REFUSAL_LEDGER.md §2.2): the council wanted it, risk said
    no, and here is what it was worth."""

    decision_id: str
    rule: str
    symbol: str
    side: str
    qty: int
    entry_price: float
    last_price: float | None
    ghost_pnl: float
    prevented_loss_usd: float
    is_option: bool
    occ_symbol: str | None
    bull_case: str
    bear_case: str
    rationale: str
    estimated_notional: float | None
    triggered_at: datetime
    horizon_days: int


async def build_veto_exemplar(
    rule: str, *, user_id: str, market: str = "US", window_days: int | None = None
) -> VetoExemplar | None:
    """Largest ``abs(ghost_pnl)`` among FINALIZED ghosts for ``rule`` —
    never the most recent. None when nothing under this rule has finalized
    yet (the caller renders that as "pending", not a missing rule)."""
    _check_market(market)
    try:
        tenant = _tenant_filters(user_id, market)
    except _NoSuchTenant:
        return None
    if window_days is not None:
        tenant.append(AgentDecision.triggered_at >= datetime.now(UTC) - timedelta(days=window_days))
    session_factory = async_session_factory()
    async with session_factory() as session:
        rows = (
            (
                await session.execute(
                    select(AgentDecision, GhostOutcome)
                    .join(GhostOutcome, _observed_ghost())
                    .where(
                        AgentDecision.risk_approved.is_(False),
                        AgentDecision.risk_veto_rule == rule,
                        GhostOutcome.status == "final",
                        GhostOutcome.ghost_pnl.is_not(None),
                        *tenant,
                    )
                )
            )
            .all()
        )
    if not rows:
        return None

    dec, ghost = max(rows, key=lambda pair: abs(float(pair[1].ghost_pnl)))
    p = dec.proposal if isinstance(dec.proposal, dict) else {}
    ghost_pnl = float(ghost.ghost_pnl)
    notional = p.get("estimatedNotional", p.get("estimated_notional"))
    return VetoExemplar(
        decision_id=str(dec.id),
        rule=rule,
        symbol=dec.symbol,
        side=str(ghost.side),
        qty=int(ghost.qty),
        entry_price=float(ghost.entry_price),
        last_price=float(ghost.last_price) if ghost.last_price is not None else None,
        ghost_pnl=ghost_pnl,
        prevented_loss_usd=round(max(0.0, -ghost_pnl), 2),
        is_option=bool(p.get("isOption", p.get("is_option", False))),
        occ_symbol=p.get("occSymbol") or p.get("occ_symbol"),
        bull_case=str(dec.bull_case or p.get("bullCase") or p.get("bull_case") or ""),
        bear_case=str(dec.bear_case or p.get("bearCase") or p.get("bear_case") or ""),
        rationale=str(p.get("rationale") or ""),
        estimated_notional=float(notional) if isinstance(notional, (int, float)) else None,
        triggered_at=dec.triggered_at,
        horizon_days=int(ghost.horizon_days),
    )


def _observed_ghost():
    """Exclude simulated marks and decisions, including rows written by older workers."""
    return (
        (GhostOutcome.decision_id == AgentDecision.id)
        & GhostOutcome.price_source.is_distinct_from("synthetic")
        & AgentDecision.reasoning["decision_source"].astext.is_distinct_from("synthetic")
        & AgentDecision.reasoning["decision_source"].astext.is_distinct_from("mock")
        & AgentDecision.reasoning["feature_source"].astext.is_distinct_from("synthetic")
        & AgentDecision.reasoning["council_mode"].astext.is_distinct_from("demo")
    )
