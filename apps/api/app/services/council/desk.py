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
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from functools import wraps
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import select

from app.services.broker.broker_store import BrokerConnectionRecord
from app.services.broker.broker_use import with_broker_client
from app.services.council import desk_score
from app.services.orders import cash_fund
from app.services.platform.trading_mode import get_setting_store, live_trading_state, trading_mode
from engine.env import env_flag
from engine.features.market_calendar import us_market_session_bounds
from engine.risk import RiskCaps
from trading_agents.desk import data, record
from trading_agents.desk import opportunities as opp
from trading_agents.desk.agent import (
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
AI_CALLS_A_DAY = 24
LATE_CALLS = 6
"""Kept for the last hour, or a busy morning would leave nobody to judge the close."""
CHECK_TRADES_EVERY = timedelta(hours=1)
BEFORE_CLOSE = 30
"""Minutes left when today counts as a finished day, for fund setups, rule exits and stops."""

EDGE = timedelta(minutes=10)
"""No desk runs in the first or last ten minutes: spreads are widest there."""

_checked: dict[str, datetime] = {}
"""When each account was last looked at, for the next-look time in the app."""

_history: tuple[date, dict[str, list[Any]]] | None = None
_strays: tuple[date, dict[str, list[Any]]] | None = None


async def desk_enabled() -> bool:
    """Off unless asked for, and never while real money could move."""
    if os.environ.get("MORROW_DESK", "").strip().lower() != "agent":
        return False
    return trading_mode() == "paper" and not (await live_trading_state()).enabled


async def restarts_by_itself(conn: Any) -> bool:
    """Whether a drawdown halt ends at the next session without the owner's tap:
    only on a paper account that lets the desk trade. The owner asked for it on
    2026-12-23. In ten years of tests, a next-day restart cost nothing."""
    return bool(conn.is_paper and conn.auto_approve_consent) and await desk_enabled()


def interval_minutes() -> int:
    try:
        return max(5, int(os.environ.get("DESK_INTERVAL_MINUTES", "5")))
    except ValueError:
        return 5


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
    latest = await _last_run(user_id)
    if latest and datetime.fromisoformat(latest["at"]).astimezone(_NY).date() != now.astimezone(_NY).date():
        latest = {**latest, "problem": None}  # Yesterday's limit or halt is not today's.
    on = await desk_enabled() and any(
        c.user_id == user_id and c.auto_approve_consent for c in await _eligible_alpaca_accounts())
    if latest:
        latest = {**latest, "picks": await _with_outcome(user_id, latest)}
    following = next_run(now, _checked.get(user_id) or (datetime.fromisoformat(latest["at"]) if latest else None)) if on else None
    return {"enabled": on, "everyMinutes": interval_minutes(),
            "nextAt": following.isoformat() if following else None, "latest": latest,
            "score": await desk_score.saved(user_id)}


async def _with_outcome(user_id: str, run: dict[str, Any]) -> list[dict[str, Any]]:
    """What became of each pick: "placed", "waiting", "blocked" or "expired", and why."""
    from app.services.orders.auto_approver import last_refusal
    from engine.db.models import AgentDecision as D
    from engine.db.session import async_session_factory

    picks = run.get("picks") or []
    if not picks or not env_flag("USE_POSTGRES"):
        return picks
    asked = datetime.fromisoformat(run["at"])
    async with async_session_factory()() as session:
        rows = (await session.execute(select(D).where(
            D.user_id == uuid.UUID(user_id), D.symbol.in_([p["symbol"] for p in picks]),
            D.selected_strategy.like("desk\\_%"), D.triggered_at >= asked - timedelta(minutes=1),
        ).order_by(D.triggered_at))).scalars().all()
    made = {d.symbol: d for d in rows}
    out = []
    for p in picks:
        d, why = made.get(p["symbol"]), None
        proposal = (d.proposal or {}) if d else {}
        if d is None or not d.risk_approved:
            outcome, why = "blocked", (d.risk_reason if d else None) or "The trade could not be drafted."
        elif d.fill_qty:
            outcome = "placed"
        else:
            why = last_refusal(str(proposal.get("id")))
            old = datetime.now(UTC) - d.triggered_at > timedelta(hours=1)
            outcome = "waiting" if d.user_response == "approved" or not old else "expired"
        out.append({**p, "outcome": outcome, "outcomeReason": why})
    return out


async def _last_run(user_id: str) -> dict[str, Any] | None:
    saved = await get_setting_store().get(latest_key(user_id))
    return json.loads(saved.value) if saved else None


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


async def _off_list(symbols: set[str], today: date) -> dict[str, list[Any]]:
    """History for trades whose stock has left the list, so their exit rules still run."""
    global _strays
    if _strays is None or _strays[0] != today:
        _strays = (today, {})
    if wanted := sorted(symbols - _strays[1].keys()):
        got = await data.daily_bars(wanted, today)
        _strays[1].update({s: got[s] for s in wanted if s in got})
    return {s: b for s, b in _strays[1].items() if s in symbols}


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


async def _barred(broker: Any, symbols: set[str]) -> set[str]:
    """Those the broker says cannot be sold short freely. The risk check refuses them anyway,
    so asking the agent only wastes its choice, as IYT did on 2026-12-24. Unknown stays in:
    the risk check has the last word."""
    lookup = getattr(broker, "get_asset_info", None)
    out = set()
    for symbol in sorted(symbols) if lookup else ():
        try:
            asset = await lookup(symbol)
        except Exception:
            logger.warning("desk: could not look up whether %s can be shorted", symbol, exc_info=True)
            continue
        if asset is not None and (asset.shortable is False or asset.easy_to_borrow is False):
            out.add(symbol)
    return out


def _held_for(decision: Any, now: datetime) -> str:
    age = now - (decision.user_responded_at or decision.triggered_at)
    return f"{age.days} days" if age.days else f"{int(age.total_seconds() // 60)} minutes"


async def _close(session_factory: Any, user_id: str, decision: Any, why: str) -> bool | None:
    """True when a closing order went in, None when one was already on its way."""
    from app.services.orders.position_manager import _close_position, _has_in_flight_close

    async with session_factory() as session:
        if await _has_in_flight_close(session, decision.id):
            return None
    try:
        done = await _close_position(
            session_factory, user_id=user_id, decision=decision, reason="agent_signal")
    except Exception:
        logger.exception("desk: could not close %s", decision.symbol)
        return False
    if not done:
        logger.warning("desk: %s was NOT closed (%s)", decision.symbol, why)
        return False
    logger.info("desk: closing %s: %s", decision.symbol, why)
    return True


def _planned(decision: Any) -> str:
    """The hold chosen when the trade was opened."""
    hold = str(((getattr(decision, "reasoning", None) or {}).get("desk_pick") or {}).get("hold") or "")
    if not hold[:-1].isdigit():
        return "unknown"
    return f"{hold[:-1]} {'minutes' if hold[-1] == 'm' else 'sessions'}"


def _with_picks(provider: Any, picks: dict[str, dict[str, Any]], prices: dict[str, float]) -> Any:
    """The provider's price is the last finished day's close. A stock bought because it is up
    3% today was sized from that and its emergency stop sat 18.6% away, not 16% (2026-12-24)."""
    @wraps(provider, updated=())
    async def _provider(symbol: str, horizon: str = "short") -> dict[str, Any]:
        features = provider(symbol, horizon)
        if inspect.isawaitable(features):
            features = await features
        now = prices.get(symbol.upper())
        return {**features, **({"last_price": now} if now else {}), "desk_pick": picks[symbol.upper()]}

    return _provider


def _as_pick(pick: Pick, choice: Choice, now: datetime) -> dict[str, Any]:
    o = pick.opportunity
    days, exit_at = hold_until(pick.hold, now)
    # A trade that ends today may see no close, so its near stop rests at the broker.
    stop = o.rules.stop_pct * (1 if exit_at else opp.EMERGENCY_STOP)
    note = f"Stop {stop:g}% away" if exit_at else (
        f"Sold if a day ends {o.rules.stop_pct:g}% down; emergency stop {stop:g}% away")
    return {
        "strategy": f"desk_{o.kind}", "kind": o.kind, "direction": o.rules.direction,
        "form": pick.form, "hold": pick.hold, "hold_calendar_days": days,
        "exit_at": exit_at.isoformat() if exit_at else None, "stop_pct": stop, "stop_note": note,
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

    stocks = [s for s in bars if s not in opp.FUNDS]
    today = now.astimezone(_NY).date()
    open_rows, closed_rows, seen = await _desk_decisions(session_factory, user_id)
    strays = await _off_list({d.symbol for d in open_rows} - bars.keys(), today)
    bars = {**bars, **strays}
    live = await data.quotes([*stocks, *strays, *opp.FUNDS])
    late = left <= BEFORE_CLOSE
    found = [o for s in stocks for o in opp.daily_setups(s, bars[s], market)]
    found += [o for s in opp.FUNDS if s in bars for o in opp.fund_setups(s, bars[s], market)]
    if late:
        # Now from today's prices. A new id, so the agent looks at it afresh.
        tonight = replace(market, as_of=today)
        bars = {s: opp.with_today(b, live[s], today) if s in live else b for s, b in bars.items()}
        found = [o for o in found if o.kind not in ("bounce", "fade")]
        found += [replace(o, id=f"{o.id}:close") for s in opp.FUNDS if s in live and s in bars
                  for o in opp.fund_setups(s, bars[s], tonight) if o.kind in ("bounce", "fade")]
    elif "SPY" in live:
        spy_day = (live["SPY"].price / spy[-1].close - 1) * 100
        found += [o for s in stocks if s in live for o in opp.day_setups(s, bars[s], live[s], spy_day)]

    async with with_broker_client(user_id, broker="alpaca", is_paper=True) as (broker, _):
        equity = await broker.get_account_equity()
        positions = await broker.list_positions()
        barred = await _barred(broker, {o.symbol for o in found if o.rules.direction == "short"} - seen)
    caps = RiskCaps.from_env()

    # The setup's own exits come first and need no model.
    by_symbol = {p.symbol.upper(): p for p in positions}
    still_open = []
    for d in open_rows:
        kind = d.selected_strategy.removeprefix("desk_")
        rows = bars.get(d.symbol) or []
        entered = (d.user_responded_at or d.triggered_at).astimezone(_NY).date()
        why = opp.exit_rule(kind, rows) if rows and rows[-1].day >= entered else None
        held = by_symbol.get(d.symbol.upper())
        if not why and held and _form(d) == "shares" and rows and rows[-1].day >= entered:
            why = opp.closed_past_stop(kind, rows, held.avg_entry_price)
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
            _held_for(d, now), round(held.unrealized_pl_pct, 1) if held else None, _planned(d)))

    # SPY held by the cash fund counts as cash: it is sold when a trade needs the money.
    fund_on = cash_fund.enabled()
    trades_held = [p for p in positions
                   if p.qty > 0 and not (fund_on and not p.is_option and p.symbol.upper() == cash_fund.SYMBOL)]
    slot = equity * caps.max_position_pct / 100
    budget = cash_fund.investable(equity) if fund_on else equity
    share_slots = max(0, min(int((budget - sum(p.market_value for p in trades_held)) // slot),
                             caps.max_open_positions - len(trades_held)))
    # Shorts have a smaller limit of their own. Without this the agent spends its choice on
    # one that the risk check then refuses.
    short_room = equity * caps.max_short_gross_pct / 100 - sum(abs(p.market_value) for p in positions if p.qty < 0)
    short_slots = 0 if caps.forbid_short_phase_0 else max(0, int(short_room / (equity * caps.max_short_position_pct / 100)))
    history = [_closed(d) for d in closed_rows]
    rest = record.resting(history, now)
    halted = (await load_db_risk_state(session_factory, user_id=user_id)).drawdown_halted
    options_on = env_flag("ALLOW_OPTIONS")
    # A pick past the daily limit would only wait for a tap and expire.
    trades_left = await approvals_left_today(session_factory, user_id)
    may_open = trades_left != 0  # None is no count limit.
    busy = seen | {(p.symbol[:-15] if p.is_option else p.symbol).upper() for p in positions}

    offered, full, cannot = [], [], []
    for o in opp.balance([o for o in found if o.symbol not in busy]):
        forms = [f for f in o.rules.forms
                 if (o.kind, f) not in rest and (share_slots > 0 if f == "shares" else options_on)]
        if o.rules.direction == "short" and o.symbol in barred:
            cannot.append(o.symbol)
            continue
        if o.rules.direction == "short" and not short_slots:
            full.append(o.symbol)
            continue
        if forms and may_open and not halted:
            offered.append((o, forms))
    if on_tally is not None:
        on_tally(SweepTally(watchlist_size=len(bars), cleared_math=len({o.symbol for o in found}),
                            admitted_to_llm=len(offered), capped_breakdown={}, generated_at=now))
    run |= {"scanned": len(bars), "found": sum(o.rules.offered for o in found), "offered": len(offered), "noShortRoom": full,
            "cannotShort": cannot}

    # Code looks every few minutes. The model is asked only about something it has not
    # seen today, or once an hour about open trades.
    last = await _last_run(user_id)
    same_day = last is not None and datetime.fromisoformat(last["at"]).astimezone(_NY).date() == today
    known = set(last.get("considered", [])) if last and same_day else set()
    passed = dict(last.get("passedToday") or {}) if last and same_day else {}
    asked = last.get("aiCalls", 0) if last and same_day else 0
    asked_at = datetime.fromisoformat(last["aiAt"]) if last and same_day and last.get("aiAt") else None
    fresh = {o.id for o, _ in offered} - known
    due = bool(fresh) or bool(trades and (asked_at is None or now - asked_at >= CHECK_TRADES_EVERY))
    problem = ("New trades are halted after a drawdown." if halted
               else "Today's limit of new trades is used up." if not may_open else None)
    choice = Choice(problem=problem)
    ask = due and asked < AI_CALLS_A_DAY - (LATE_CALLS if left > 60 else 0) and bool(offered or trades)
    if ask:
        room: dict[str, Any] = {"new_share_positions": share_slots, "new_short_positions": short_slots,
                                "options_allowed": options_on}
        if trades_left is not None:
            room["new_trades_left_today"] = trades_left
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
                              record=record.summary(history), news=news, room=room, passed=passed),
            offered, trades, max_picks=trades_left, user_id=user_id)

    by_ref = {t.ref: d for t, d in zip(trades, still_open, strict=True)}
    not_closed = []
    for trade, why in choice.exits:
        closed = await _close(session_factory, user_id, by_ref[trade.ref], why)
        if closed:
            run["exits"].append({"symbol": trade.symbol, "by": "agent", "reason": why})
        elif closed is False:
            not_closed.append(trade.symbol)

    picks = {}
    for p in choice.picks:
        if p.form == "shares" and sum(q["form"] == "shares" for q in picks.values()) >= share_slots:
            continue
        short = p.opportunity.rules.direction == "short"
        if short and sum(q["direction"] == "short" for q in picks.values()) >= short_slots:
            continue
        picks[p.opportunity.symbol] = _as_pick(p, choice, now)
    if picks:
        await council(
            user_id, list(picks), force=False, skip_calendar_gate=True, skip_ghost_eval=True,
            skip_reflect=True, feature_provider=_with_picks(provider, picks, {s: q.price for s, q in live.items()}),
            instrument_by_symbol={s: "equity" if p["form"] == "shares" else "option" for s, p in picks.items()},
        )
    if "SPY" in live:
        try:
            run["cashFund"] = await cash_fund.rebalance(
                conn, live["SPY"].price, session_factory=session_factory, falling=market.mode == "falling")
        except Exception:
            logger.exception("desk: the SPY cash holding could not be adjusted")
    try:
        prices = {s: q.price for s, q in live.items()}
        if ask and choice.problem is None:
            await desk_score.remember(
                session_factory, user_id, shown=[o for o, _ in offered],
                picked={p.opportunity.id for p in choice.picks}, bars=bars, prices=prices, now=now)
        if "SPY" in live:
            await desk_score.update(
                session_factory, user_id, positions=by_symbol, bars=bars, spy_now=prices["SPY"],
                decisions=[*open_rows, *(d for d in closed_rows if _is_desk(d))],
                today=today, late=late, now=now)
    except Exception:
        logger.exception("desk: the scorecard could not be updated")
    names = {o.id: o.symbol for o, _ in offered}
    _checked[user_id] = now
    if not ask and last and same_day:
        # Nothing new to decide: the day's last decision stays on screen.
        if run["exits"] or run.get("cashFund") or (problem and problem != last.get("problem")):
            await _save(user_id, {**last, "exits": [*last["exits"], *run["exits"]],
                                  "cashFund": run.get("cashFund") or last.get("cashFund"),
                                  "problem": problem or last.get("problem")})
        logger.info("desk: checked %d symbols, %d found, nothing new to ask", len(bars), len(found))
        return run
    answered = ask and choice.problem is None
    run |= {"considered": sorted(known | ({o.id for o, _ in offered} if answered else set())),
            "passedToday": {k: why for k, why in {**passed, **dict(choice.passed)}.items()
                            if k not in {p.opportunity.id for p in choice.picks}},
            # An exit that did not go through is asked about again on the next look.
            "aiCalls": asked + ask, "aiAt": now.isoformat() if ask and not not_closed else None}
    run |= {
        "market_view": choice.market_view, "dropped": list(choice.dropped),
        "problem": choice.problem or (
            f"Could not close {', '.join(not_closed)}. Trying again in a few minutes." if not_closed else None),
        "picks": [{"symbol": s, **{k: p[k] for k in ("kind", "direction", "form", "hold", "conviction", "reason", "evidence")}}
                  for s, p in picks.items()],
        "passed": [{"symbol": names[i], "reason": why} for i, why in choice.passed],
        "resting": [{"kind": k, "form": f, "until": until.isoformat()} for (k, f), until in rest.items()],
    }
    await _save(user_id, run)
    logger.info("desk: %s market, %d found, %d offered, %d picked, %d closed%s", market.mode, len(found),
                len(offered), len(picks), len(run["exits"]), f" ({choice.problem})" if choice.problem else "")
    return run
