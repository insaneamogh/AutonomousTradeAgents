"""The account's finished trades, each with its automatic grade."""

from __future__ import annotations

import logging
import uuid
from datetime import UTC, date, datetime, timedelta
from statistics import fmean
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import select

from engine.risk.markets import market_of
from trading_agents.desk import data
from trading_agents.desk.grade import OPTION_RISK_PCT, TradeFacts, grade, letter

logger = logging.getLogger("api.trade_grades")
_NY = ZoneInfo("America/New_York")
_cache: dict[tuple[date, tuple[str, ...]], dict[str, list[Any]]] = {}


async def _bars(symbols: list[str]) -> dict[str, list[Any]]:
    """Daily prices, downloaded once a day. Empty when unavailable: trades are
    then graded on their result and exit alone."""
    today = datetime.now(_NY).date()
    key = (today, tuple(sorted(symbols)))
    if key not in _cache:
        try:
            bars = await data.daily_bars(symbols, today)
        except Exception:
            logger.warning("trade grades: prices unavailable", exc_info=True)
            return {}
        _cache.clear()
        _cache[key] = bars
    return _cache[key]


def _price_at(bars: list[Any], at: datetime) -> float | None:
    """The day's open for a morning trade, its close for a later one."""
    local = at.astimezone(_NY)
    for b in bars:
        if b.day >= local.date():
            return float(b.open if b.day > local.date() or local.hour < 12 else b.close)
    return float(bars[-1].close) if bars else None


def _facts(d: Any, bars: dict[str, list[Any]]) -> TradeFacts:
    proposal = d.proposal or {}
    option = bool(proposal.get("isOption", proposal.get("is_option")))
    entry = float(d.fill_avg_price)
    paid = entry * d.fill_qty * (int(proposal.get("multiplier") or 100) if option else 1)
    result = 100.0 * float(d.realized_pnl) / paid
    if option:
        ended = {"option_expired": "expired", "option_exercised": "exercised"}.get(d.close_reason, "sold")
        return TradeFacts("option", result, OPTION_RISK_PCT, ended=ended)  # type: ignore[arg-type]
    way = -1 if str(proposal.get("side") or d.final_action).upper() == "SELL" else 1
    stop = proposal.get("stopLoss") or proposal.get("stop_loss")
    risk = min(25.0, max(3.0, abs(float(stop) / entry - 1) * 100)) if stop else 8.0
    start, end = d.user_responded_at or d.triggered_at, d.closed_at
    spy = [_price_at(bars.get("SPY") or [], t) for t in (start, end)]
    held = [b for b in bars.get(d.symbol) or []
            if start.astimezone(_NY).date() <= b.day <= end.astimezone(_NY).date()]
    moves = [way * (p / entry - 1) * 100 for b in held for p in (b.high, b.low)]
    return TradeFacts(
        "shares", result, risk,
        spy_pct=(spy[1] / spy[0] - 1) * 100 if spy[0] and spy[1] else None,
        best_pct=max(moves) if moves else None, worst_pct=min(moves) if moves else None,
    )


def _kind(d: Any, facts: TradeFacts) -> str:
    if facts.form == "option":
        return "Options"
    return "Shares sold short" if str((d.proposal or {}).get("side") or d.final_action).upper() == "SELL" else "Shares bought"


async def build_report(user_id: str, session_factory: Any, *, days: int = 365) -> dict[str, Any]:
    from engine.db.models import AgentDecision as D

    async with session_factory() as session:
        rows = (await session.execute(select(D).where(
            D.user_id == uuid.UUID(user_id), D.closed_at >= datetime.now(UTC) - timedelta(days=days),
            D.realized_pnl.is_not(None), D.fill_qty > 0, D.fill_avg_price > 0,
        ).order_by(D.closed_at.desc()))).scalars().all()
    rows = [d for d in rows if market_of(d.symbol) == "US"]
    bars = await _bars(sorted({d.symbol for d in rows})) if rows else {}
    trades = []
    for d in rows:
        facts = _facts(d, bars)
        report = grade(facts)
        trades.append({
            "decisionId": str(d.id), "symbol": d.symbol, "kind": _kind(d, facts),
            "strategy": d.selected_strategy, "closedAt": d.closed_at.isoformat(),
            "closeReason": d.close_reason, "pnl": float(d.realized_pnl),
            "returnPct": round(facts.return_pct, 1),
            "spyPct": round(facts.spy_pct, 1) if facts.spy_pct is not None else None,
            "grade": report.letter, "score": report.score, "parts": list(report.parts), "lesson": report.lesson,
        })
    groups = []
    for name in ("Shares bought", "Shares sold short", "Options"):
        mine = [t for t in trades if t["kind"] == name]
        if mine:
            score = round(fmean(t["score"] for t in mine))
            groups.append({
                "name": name, "trades": len(mine), "wins": sum(t["pnl"] > 0 for t in mine),
                "pnl": round(sum(t["pnl"] for t in mine), 2), "score": score, "grade": letter(score)})
    overall = round(fmean(t["score"] for t in trades)) if trades else None
    return {"days": days, "trades": trades, "groups": groups, "score": overall,
            "grade": letter(overall) if overall is not None else None,
            "pnl": round(sum(t["pnl"] for t in trades), 2)}
