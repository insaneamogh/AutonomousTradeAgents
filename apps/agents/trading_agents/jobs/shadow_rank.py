"""Account-bound diagnostics only. Never change the admission list or draft."""
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import select

from engine.db.models import AgentDecision, PositionsSnapshot
from engine.db.session import async_session_factory
from trading_agents.strategies.portfolio_rank import Candidate, Outcome, rank_candidates


async def shadow_ranks(
    user_id: str, account: dict[str, Any], candidates: list[Candidate],
) -> dict[str, dict[str, Any]]:
    if not candidates or account.get("broker") != "alpaca" or account.get("is_paper") is not True:
        return {}
    if not account.get("connection_id") or not account.get("account_number"):
        return {}
    uid, now = UUID(user_id), datetime.now(UTC)
    p, d = PositionsSnapshot, AgentDecision
    async with async_session_factory()() as db:
        snapshot = await db.scalar(select(p).where(
            p.user_id == uid, p.source == "alpaca",
            p.raw["connection_id"].astext == str(account["connection_id"]),
            p.raw["is_paper"].astext == "true",
            p.captured_at.between(now - timedelta(minutes=5), now),
        ).order_by(p.captured_at.desc()).limit(1))
        if snapshot is None:
            return {}
        history = (await db.execute(select(
            d.selected_strategy, d.proposal["side"].astext, d.realized_pnl,
            d.fill_avg_price, d.fill_qty,
        ).where(
            d.user_id == uid, d.reasoning["execution_account"] == account,
            d.reasoning["feature_source"].astext == "alpaca",
            d.closed_at.between(now - timedelta(days=180), now),
            d.fill_qty > 0, d.fill_avg_price > 0, d.realized_pnl.is_not(None),
            d.selected_strategy.is_not(None), d.proposal["side"].astext.in_(("BUY", "SELL")),
            d.proposal["isOption"].astext.is_distinct_from("true"),
            d.proposal["is_option"].astext.is_distinct_from("true"),
        ))).all()
    outcomes = [
        Outcome(strategy, "long" if side == "BUY" else "short", float(100 * pnl / (price * qty)))
        for strategy, side, pnl, price, qty in history
    ]
    rows = rank_candidates(candidates, outcomes, snapshot.open_positions, float(snapshot.account_equity))
    return {
        r.candidate.symbol: {
            "rank": i, "total": len(rows), "symbol": r.candidate.symbol,
            "direction": r.candidate.direction, "strategy": r.candidate.strategy,
            "score": round(r.score, 6), "samples": r.samples,
            "history_adjustment": round(r.history_adjustment, 6),
            "exposure_penalty": round(r.exposure_penalty, 6),
            "alternatives": [a.candidate.symbol for a in rows[:4] if a is not r][:3],
        }
        for i, r in enumerate(rows, 1)
    }
