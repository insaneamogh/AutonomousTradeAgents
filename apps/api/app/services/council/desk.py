"""Runs the autonomous desk for one Alpaca paper account.

    scan -> agent chooses -> council path (size, risk, news veto) -> auto-approve

The model picks among what the scan found. Nothing it writes sets a symbol, a
direction, a size, a price or a stop.
"""

from __future__ import annotations

import inspect
import json
import logging
import os
import uuid
from datetime import UTC, date, datetime, timedelta
from functools import wraps
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import select

from app.services.broker.broker_store import BrokerConnectionRecord
from app.services.broker.broker_use import with_broker_client
from app.services.platform.trading_mode import get_setting_store, live_trading_state, trading_mode
from engine.env import env_flag
from engine.features.market_calendar import us_market_session_bounds
from engine.risk import RiskCaps
from trading_agents.desk import data, record
from trading_agents.desk import opportunities as opp
from trading_agents.desk.agent import (
    MAX_PICKS,
    Choice,
    OpenTrade,
    Pick,
    build_prompt,
    decide,
    hold_until,
)

logger = logging.getLogger("api.desk")

_NY = ZoneInfo("America/New_York")
_UNIVERSE_KEY = "desk.universe"
EDGE = timedelta(minutes=10)
"""No desk runs in the first or last ten minutes: spreads are widest there."""

_history: tuple[date, dict[str, list[Any]]] | None = None


async def desk_enabled() -> bool:
    """Off unless asked for, and never while real money could move."""
    if os.environ.get("MORROW_DESK", "").strip().lower() != "agent":
        return False
    return trading_mode() == "paper" and not (await live_trading_state()).enabled


def interval_minutes() -> int:
    try:
        return max(10, int(os.environ.get("DESK_INTERVAL_MINUTES", "30")))
    except ValueError:
        return 30


def minutes_left(now: datetime) -> int | None:
    """Minutes to the close, or None when the desk should not run."""
    bounds = us_market_session_bounds(now.astimezone(_NY).date())
    if bounds is None or not bounds[0] + EDGE <= now <= bounds[1] - EDGE:
        return None
    return int((bounds[1] - now).total_seconds() // 60)


def next_run(now: datetime, last: datetime | None) -> datetime | None:
    """When the desk looks at the market next, if nothing delays it."""
    if minutes_left(now) is not None:
        return max(now, last + timedelta(minutes=interval_minutes())) if last else now
    today = now.astimezone(_NY).date()
    for ahead in range(10):
        bounds = us_market_session_bounds(today + timedelta(days=ahead))
        if bounds is not None and bounds[0] + EDGE > now:
            return bounds[0] + EDGE
    return None


async def status(user_id: str, now: datetime | None = None) -> dict[str, Any]:
    """What the app shows: is it on for this person, when it runs, what it last did."""
    from app.services.council.scheduler import _eligible_alpaca_accounts

    now = now or datetime.now(UTC)
    saved = await get_setting_store().get(latest_key(user_id))
    latest = json.loads(saved.value) if saved else None
    on = await desk_enabled() and any(
        c.user_id == user_id and c.auto_approve_consent for c in await _eligible_alpaca_accounts())
    following = next_run(now, datetime.fromisoformat(latest["at"]) if latest else None) if on else None
    return {"enabled": on, "everyMinutes": interval_minutes(),
            "nextAt": following.isoformat() if following else None, "latest": latest}


async def _save(user_id: str, run: dict[str, Any]) -> dict[str, Any]:
    await get_setting_store().set(latest_key(user_id), json.dumps(run), changed_by="desk")
    return run


def latest_key(user_id: str) -> str:
    return f"desk.latest.{user_id}"


async def _universe(today: date) -> list[str]:
    store = get_setting_store()
    saved = await store.get(_UNIVERSE_KEY)
    if saved is not None:
        body = json.loads(saved.value)
        if today - date.fromisoformat(body["as_of"]) < timedelta(days=data.UNIVERSE_MAX_AGE_DAYS):
            return list(body["symbols"])
    symbols = await data.build_universe(today)
    if len(symbols) < 100:
        raise RuntimeError(f"Only {len(symbols)} symbols in the desk universe")
    await store.set(
        _UNIVERSE_KEY, json.dumps({"as_of": today.isoformat(), "symbols": symbols}), changed_by="desk")
    return symbols


async def _bars(today: date) -> dict[str, list[Any]]:
    """One download a day. Every account shares it."""
    global _history
    if _history is None or _history[0] != today:
        _history = (today, await data.daily_bars(await _universe(today), today))
    return _history[1]


async def _desk_decisions(session_factory: Any, user_id: str) -> tuple[list[Any], list[Any], set[str]]:
    """(open desk trades, every closed trade in the account, symbols already looked at today)."""
    from engine.db.models import AgentDecision as D

    uid = uuid.UUID(user_id)
    midnight = datetime.now(UTC).replace(hour=0, minute=0, second=0, microsecond=0)
    async with session_factory() as session:
        rows = (await session.execute(select(D).where(
            D.user_id == uid, D.fill_qty > 0,
        ).order_by(D.triggered_at))).scalars().all()
        today = (await session.execute(select(D.symbol).where(
            D.user_id == uid, D.triggered_at >= midnight,
            D.selected_strategy.like("desk\\_%")))).scalars().all()
    return (
        [d for d in rows if d.closed_at is None and _is_desk(d)],
        [d for d in rows if d.closed_at is not None and d.realized_pnl is not None], set(today),
    )


def _is_desk(decision: Any) -> bool:
    return (decision.selected_strategy or "").startswith("desk_")


def _form(decision: Any) -> str:
    """shares, call or put, from what was really bought."""
    proposal = decision.proposal or {}
    if not proposal.get("isOption", proposal.get("is_option")):
        return "shares"
    return str(proposal.get("contractType") or proposal.get("contract_type") or "call").lower()


def _closed(decision: Any) -> record.Closed:
    multiplier = int((decision.proposal or {}).get("multiplier") or 1) if _form(decision) != "shares" else 1
    paid = float(decision.fill_avg_price) * decision.fill_qty * multiplier
    return record.Closed(
        decision.selected_strategy.removeprefix("desk_") if _is_desk(decision) else "before the desk",
        _form(decision),
        100.0 * float(decision.realized_pnl) / paid if paid else 0.0, decision.closed_at)


def _held_for(decision: Any, now: datetime) -> str:
    age = now - (decision.user_responded_at or decision.triggered_at)
    return f"{age.days} days" if age.days else f"{int(age.total_seconds() // 60)} minutes"


async def _close(session_factory: Any, user_id: str, decision: Any, why: str) -> bool:
    from app.services.orders.position_manager import _close_position, _has_in_flight_close

    async with session_factory() as session:
        if await _has_in_flight_close(session, decision.id):
            return False
    try:
        done = await _close_position(
            session_factory, user_id=user_id, decision=decision, reason="agent_signal")
    except Exception:
        logger.exception("desk: could not close %s", decision.symbol)
        return False
    logger.info("desk: closing %s: %s", decision.symbol, why)
    return bool(done)


def _with_picks(provider: Any, picks: dict[str, dict[str, Any]]) -> Any:
    @wraps(provider, updated=())
    async def _provider(symbol: str, horizon: str = "short") -> dict[str, Any]:
        features = provider(symbol, horizon)
        if inspect.isawaitable(features):
            features = await features
        return {**features, "desk_pick": picks[symbol.upper()]}

    return _provider


def _as_pick(pick: Pick, choice: Choice, now: datetime) -> dict[str, Any]:
    o = pick.opportunity
    days, exit_at = hold_until(pick.hold, now)
    return {
        "strategy": f"desk_{o.kind}", "kind": o.kind, "direction": o.rules.direction,
        "form": pick.form, "hold": pick.hold, "hold_calendar_days": days,
        "exit_at": exit_at.isoformat() if exit_at else None, "stop_pct": o.rules.stop_pct,
        "conviction": pick.conviction, "reason": pick.reason, "evidence": o.evidence,
        "market_view": choice.market_view,
    }


async def run_desk(
    conn: BrokerConnectionRecord, provider: Any, *, session_factory: Any,
    llm: Any = None, now: datetime | None = None, on_tally: Any = None,
) -> dict[str, Any]:
    """One pass. Returns what is shown in the app and saved as the latest run."""
    from app.services.orders.auto_approver import approvals_left_today
    from engine.risk.postgres_context import load_db_risk_state
    from trading_agents.jobs.daily_cron import SweepTally
    from trading_agents.jobs.daily_cron import main as council

    now = now or datetime.now(UTC)
    run: dict[str, Any] = {"at": now.isoformat(), "picks": [], "exits": [], "passed": [], "problem": None}
    left = minutes_left(now)
    if not conn.is_paper or not await desk_enabled() or left is None:
        return {**run, "problem": "The desk is off or the market is closed."}

    user_id = conn.user_id
    bars = await _bars(now.astimezone(_NY).date())
    spy = bars.get("SPY") or []
    market = opp.market_state(spy)
    if market is None or (now.astimezone(_NY).date() - market.as_of).days > 5:
        return await _save(user_id, {
            **run, "problem": "SPY history is missing or old, so the desk did not run."})
    run["market"] = {"state": market.mode, "spy_vs_200_day_pct": market.spy_vs_200d_pct,
                     "spy_volatility_pct": market.spy_vol_pct}

    funds = {*opp.INDEX_ETFS, *opp.MACRO_ETFS}
    stocks = [s for s in bars if s not in funds]
    live = await data.quotes([*stocks, "SPY"])
    found = [o for s in stocks for o in opp.daily_setups(s, bars[s], market)]
    found += [o for s in sorted(funds & bars.keys()) for o in opp.fund_setups(s, bars[s], market)]
    if "SPY" in live:
        spy_day = (live["SPY"].price / spy[-1].close - 1) * 100
        found += [o for s in stocks if s in live for o in opp.day_setups(s, bars[s], live[s], spy_day)]

    open_rows, closed_rows, seen = await _desk_decisions(session_factory, user_id)
    async with with_broker_client(user_id, broker="alpaca", is_paper=True) as (broker, _):
        equity = await broker.get_account_equity()
        positions = await broker.list_positions()
    caps = RiskCaps.from_env()

    # The setup's own exits come first and need no model.
    by_symbol = {p.symbol.upper(): p for p in positions}
    still_open = []
    for d in open_rows:
        kind = d.selected_strategy.removeprefix("desk_")
        rows = bars.get(d.symbol) or []
        entered = (d.user_responded_at or d.triggered_at).astimezone(_NY).date()
        why = opp.exit_rule(kind, rows) if rows and rows[-1].day >= entered else None
        if why and await _close(session_factory, user_id, d, why):
            run["exits"].append({"symbol": d.symbol, "by": "rule", "reason": why})
        else:
            still_open.append(d)
    trades = []
    for i, d in enumerate(still_open, 1):
        wire = str((d.proposal or {}).get("occSymbol") or d.symbol).upper()
        held = by_symbol.get(wire)
        trades.append(OpenTrade(
            f"P{i}", str(d.id), d.symbol, d.selected_strategy.removeprefix("desk_"), _form(d),
            _held_for(d, now), round(held.unrealized_pl_pct, 1) if held else None))

    long_value = sum(p.market_value for p in positions if not p.is_option and p.qty > 0)
    slot = equity * caps.max_position_pct / 100
    share_slots = max(0, min(int((equity - long_value) // slot),
                             caps.max_open_positions - sum(1 for p in positions if p.qty > 0)))
    history = [_closed(d) for d in closed_rows]
    rest = record.resting(history, now)
    halted = (await load_db_risk_state(session_factory, user_id=user_id)).drawdown_halted
    options_on = env_flag("ALLOW_OPTIONS")
    # A pick past the daily limit would only wait for a tap and expire.
    trades_left = await approvals_left_today(session_factory, user_id)
    busy = seen | {(p.symbol[:-15] if p.is_option else p.symbol).upper() for p in positions}

    offered = []
    for o in opp.balance([o for o in found if o.symbol not in busy]):
        forms = [f for f in o.rules.forms
                 if (o.kind, f) not in rest and (share_slots > 0 if f == "shares" else options_on)]
        if forms and trades_left and not halted:
            offered.append((o, forms))
    if on_tally is not None:
        on_tally(SweepTally(watchlist_size=len(bars), cleared_math=len({o.symbol for o in found}),
                            admitted_to_llm=len(offered), generated_at=now))
    run |= {"scanned": len(bars), "found": len(found), "offered": len(offered)}

    choice = Choice(problem="New trades are halted after a drawdown." if halted
                    else "Today's limit of new trades is used up." if not trades_left else None)
    if offered or trades:
        room: dict[str, Any] = {"new_share_positions": share_slots, "options_allowed": options_on,
                                "new_trades_left_today": trades_left}
        try:
            news = await data.headlines([o.symbol for o, _ in offered] + [t.symbol for t in trades], now)
        except Exception:
            logger.warning("desk: headlines unavailable", exc_info=True)
            news, room["news"] = {}, "unavailable"
        if llm is None:
            from trading_agents.llm import LLM

            llm = LLM()
        choice = await decide(
            llm, build_prompt(market=market, minutes_left=left, offered=offered, open_trades=trades,
                              record=record.summary(history), news=news, room=room),
            offered, trades, max_picks=min(MAX_PICKS, trades_left), user_id=user_id)

    by_ref = {t.ref: d for t, d in zip(trades, still_open, strict=True)}
    for trade, why in choice.exits:
        if await _close(session_factory, user_id, by_ref[trade.ref], why):
            run["exits"].append({"symbol": trade.symbol, "by": "agent", "reason": why})

    picks = {}
    for p in choice.picks:
        if p.form == "shares" and sum(q["form"] == "shares" for q in picks.values()) >= share_slots:
            continue
        picks[p.opportunity.symbol] = _as_pick(p, choice, now)
    if picks:
        await council(
            user_id, list(picks), force=False, skip_calendar_gate=True, skip_ghost_eval=True,
            skip_reflect=True, feature_provider=_with_picks(provider, picks),
            instrument_by_symbol={s: "equity" if p["form"] == "shares" else "option" for s, p in picks.items()},
        )
    names = {o.id: o.symbol for o, _ in offered}
    run |= {
        "market_view": choice.market_view, "problem": choice.problem, "dropped": list(choice.dropped),
        "picks": [{"symbol": s, **{k: p[k] for k in ("kind", "form", "hold", "conviction", "reason", "evidence")}}
                  for s, p in picks.items()],
        "passed": [{"symbol": names[i], "reason": why} for i, why in choice.passed],
        "resting": [{"kind": k, "form": f, "until": until.isoformat()} for (k, f), until in rest.items()],
    }
    await _save(user_id, run)
    logger.info("desk: %s market, %d found, %d offered, %d picked, %d closed%s", market.mode, len(found),
                len(offered), len(picks), len(run["exits"]), f" ({choice.problem})" if choice.problem else "")
    return run
