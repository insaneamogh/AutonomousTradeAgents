"""Read-only historical baselines and paired hybrid outcomes. Never routes orders."""
from __future__ import annotations

from bisect import bisect_right
from datetime import UTC, datetime, time
from math import isfinite
from statistics import mean
from zoneinfo import ZoneInfo

from engine.backtester.events import Bar
from engine.backtester.feed import InMemoryBarFeed
from engine.backtester.strategies import (
    Breakout,
    Momentum,
    RsiMeanReversion,
    SmaCrossover,
    VolRegimeSwitch,
)
from engine.backtester.walk_forward import walk_forward

NY = ZoneInfo("America/New_York")
BASELINES = {
    "sma_crossover": SmaCrossover,
    "rsi_mean_reversion": RsiMeanReversion,
    "momentum": Momentum,
    "breakout": Breakout,
    "vol_regime_switch": VolRegimeSwitch,
}


def study(symbol, history, decisions, account, benchmark=(), *, fee_bps=1.0, slippage_bps=5.0):
    from app.services.council.comparison import compare, recorded_review

    today = datetime.now(NY).date()
    rows = sorted((r for r in history if r.day < today), key=lambda r: r.day)
    dates = [r.day for r in rows]
    if len(set(dates)) != len(rows) or any(
        not (0 < r.low <= min(r.open, r.close) <= max(r.open, r.close) <= r.high)
        or not isfinite(r.high) or not isfinite(r.volume) or r.volume < 0 for r in rows
    ):
        raise ValueError("Invalid daily bars")
    bars = [Bar(symbol, datetime.combine(r.day, time(16), NY).astimezone(UTC),
                r.open, r.high, r.low, r.close, int(r.volume)) for r in rows]
    baselines = []
    for name, factory in BASELINES.items():
        report = walk_forward(factory, InMemoryBarFeed(bars), train_bars=260,
                              test_bars=60, strategy_name=name)
        windows = [w.return_pct for w in report.windows]
        status = "insufficient_history"
        if report.total_trades >= 20 and len(windows) >= 4:
            status = "review" if max(windows[-2:]) < 0 or mean(windows) < 0 else "observe"
        baselines.append(dict(strategy=name, windows=windows, trades=report.total_trades,
                              meanReturnPct=report.mean_return_pct if windows else None,
                              worstDrawdownPct=report.worst_drawdown_pct if windows else None,
                              status=status))

    # Both branches use the same entry/exit marks. No fills or broker P&L inferred.
    quant, hybrid = [], []
    pending = 0
    for d in decisions:
        info = d.reasoning or {}
        review = recorded_review(info)
        if (d.symbol != symbol or info.get("execution_account") != account
                or info.get("feature_source") != "alpaca"
                or review.get("status") != "completed" or review.get("verdict") not in {"AGREE", "HOLD"}
                or info.get("selected_direction") not in {"long", "short"}):
            continue
        day = d.triggered_at.astimezone(NY).date()
        if not dates or day < dates[0]:
            continue
        i = bisect_right(dates, day)
        if i + 4 >= len(rows):
            pending += 1
            continue
        sign = 1 if info["selected_direction"] == "long" else -1
        change = sign * 100 * (rows[i+4].close / rows[i].open - 1)
        quant.append(change)
        hybrid.append(change if review["verdict"] == "AGREE" else 0)
    return dict(symbol=symbol, asOf=dates[-1] if dates else None, bars=len(rows),
                baselineVersion="reference-v1", warmupBars=260, testBars=60,
                comparison=compare(symbol, rows, benchmark, decisions, account, today,
                                   fee_bps=fee_bps, slippage_bps=slippage_bps),
                strategies=baselines, shadow=dict(
                    description="Reviewed signals only. Next session open to fifth close. Gross directional returns before costs, not portfolio P&L.",
                    paired=len(quant), pending=pending, quantMeanPct=mean(quant) if quant else None,
                    hybridMeanPct=mean(hybrid) if hybrid else None))


def pause_candidates(records, now):
    """Seven-day cooling off after two consecutive negative ten-close samples."""
    from datetime import timedelta

    groups = {}
    for strategy, closed, pnl in sorted(records, key=lambda r: r[1], reverse=True):
        if strategy in BASELINES and closed <= now and pnl is not None:
            groups.setdefault(strategy, []).append((closed, pnl))
    paused = {}
    for strategy, values in groups.items():
        until = values[0][0] + timedelta(days=7)
        if (len(values) >= 20 and until > now and
                all(sum(p for _, p in values[i:i+10]) < 0 for i in (0, 10))):
            paused[strategy] = until.isoformat()
    return paused


async def paper_pauses(user_id, account):
    import uuid
    from datetime import timedelta

    from sqlalchemy import select

    from engine.db import async_session_factory
    from engine.db.models import AgentDecision as D

    now = datetime.now(UTC)
    stmt = select(D.selected_strategy, D.closed_at, D.realized_pnl).where(
        D.user_id == uuid.UUID(user_id), D.closed_at >= now - timedelta(days=90),
        D.realized_pnl.is_not(None), D.reasoning["execution_account"] == account,
        D.reasoning["council_mode"].astext.in_(("quant", "hybrid")),
        D.reasoning["decision_source"].astext.in_(("quant", "model")),
    )
    async with async_session_factory()() as session:
        return pause_candidates((await session.execute(stmt)).all(), now)


async def reviewed_signals(user_id, account, symbol, first_day):
    """Select only the authenticated account's matching calls, never a full book."""
    import uuid

    from sqlalchemy import select

    from engine.db import async_session_factory
    from engine.db.models import AgentDecision as D
    from engine.env import env_flag

    if not env_flag("USE_POSTGRES"):
        return []
    from sqlalchemy import func, or_

    from engine.db.models import LlmCall

    costs = select(func.sum(LlmCall.cost_usd)).where(
        LlmCall.agent_decision_id == D.id, LlmCall.user_id == D.user_id,
        LlmCall.is_mock.is_(False), ~LlmCall.role.startswith("reserved:"),
        LlmCall.role != "rejected",
    ).correlate(D).scalar_subquery()
    stmt = select(D.symbol, D.triggered_at, D.reasoning, D.selected_strategy, D.regime,
                  costs.label("model_cost")).where(
        D.user_id == uuid.UUID(user_id), D.symbol == symbol,
        D.triggered_at >= datetime.combine(first_day, time.min, NY),
        D.reasoning["execution_account"] == account,
        or_(D.reasoning["entry_review"]["status"].astext.in_(["approved", "rejected"]),
            D.reasoning["hybrid_review"]["status"].astext == "completed",
            D.reasoning["risk_veto_rule"].astext.is_not(None)),
    ).order_by(D.triggered_at, D.id)
    async with async_session_factory()() as session:
        return (await session.execute(stmt)).all()
