"""Read-only shadow book. Never reset the epoch on process restart or deployment."""
from collections import Counter
from datetime import UTC, datetime
from decimal import Decimal

from sqlalchemy import text

from app.services.council.paper_metrics import paper_metrics
from engine.db.session import async_session_factory

START = datetime(2026, 12, 19, 12, 35, tzinfo=UTC)
CAPITAL = 100_000

# One row per decision even when multiple fills or model calls were recorded.
# Sample at most 121 indexed snapshots per closed trade. Select the snapshot
# before expanding JSON so missing symbols never trigger a full history scan.
BOOK = text("""
WITH entries AS (
 SELECT DISTINCT ON (d.id) d.id, d.symbol, d.selected_strategy AS strategy,
   d.regime, d.selector_confidence AS confidence, d.technical_score,
   d.realized_pnl AS pnl, d.closed_at, d.close_reason AS reason,
   CASE WHEN o.is_option THEN (d.reasoning #>> '{option_exit,peak_pl_pct}')::numeric END AS option_peak,
   o.filled_at AS entered_at, o.side, o.broker_connection_id AS connection,
   d.fill_avg_price AS price, d.fill_qty AS qty,
   d.fill_avg_price*d.fill_qty*coalesce(nullif(d.proposal->>'multiplier','')::numeric,1) AS notional
 FROM orders o JOIN agent_decisions d ON d.id=o.agent_decision_id AND d.user_id=o.user_id
 JOIN broker_connections b ON b.id=o.broker_connection_id AND b.user_id=o.user_id
 WHERE o.user_id=:uid AND o.is_paper AND b.is_paper AND b.broker='alpaca'
 AND o.filled_qty>0 AND o.filled_at IS NOT NULL AND o.side=d.final_action
 AND d.fill_qty>0 AND d.fill_avg_price>0
 AND NOT EXISTS (SELECT 1 FROM orders x WHERE x.agent_decision_id=d.id AND NOT x.is_paper)
 ORDER BY d.id,o.filled_at,o.id
)
SELECT e.*, coalesce((
 SELECT CASE WHEN bool_and(l.model ILIKE '%gemini%') THEN 'gemini' ELSE 'other' END
 FROM llm_calls l WHERE l.agent_decision_id=e.id AND l.user_id=:uid
 AND NOT l.is_mock AND l.called_at<=e.entered_at HAVING count(*)>0
), 'rules') AS model,
coalesce(e.option_peak * e.notional / 100, (
 SELECT max((abs((p->>'market_value')::numeric / nullif((p->>'qty')::numeric,0))
    - e.price)*e.qty*(CASE WHEN e.side='SELL' THEN -1 ELSE 1 END))
 FROM generate_series(e.entered_at,e.closed_at,
      greatest(interval '30 minutes',(e.closed_at-e.entered_at)/120)) tick
 CROSS JOIN LATERAL (
   SELECT raw,source,open_positions FROM positions_snapshot
   WHERE user_id=:uid AND captured_at>=tick AND captured_at<=tick+interval '5 minutes'
     AND captured_at<e.closed_at ORDER BY captured_at LIMIT 1
 ) snap
 CROSS JOIN LATERAL jsonb_array_elements(snap.open_positions) p
 WHERE snap.source='alpaca' AND snap.raw->>'connection_id'=e.connection::text
 AND snap.raw->>'is_paper'='true' AND p->>'symbol'=e.symbol
 AND coalesce(p->>'is_option','false')='false' AND e.notional=e.price*e.qty
)) AS peak_pnl
FROM entries e
""")


def summarize(rows: list[dict]) -> dict:
    closed = [r for r in rows if r["closed_at"] and r["pnl"] is not None]
    fresh = [r for r in closed if r["entered_at"] >= START]
    active = [r for r in rows if not r["closed_at"]]
    counts = Counter((r["connection"], r["symbol"]) for r in active)
    pnl = sum((Decimal(str(r["pnl"])) for r in fresh), Decimal(0))
    return {
        "baseline": {
            "startedAt": START.isoformat(), "initial": CAPITAL, "balance": float(CAPITAL + pnl),
            "pnl": float(pnl), "closed": len(fresh),
            "open": sum(r["entered_at"] >= START for r in active),
        },
        "overlaps": [{"symbol": symbol, "lots": n} for (_, symbol), n in counts.items() if n > 1],
        "history": paper_metrics(closed),
        "experiment": paper_metrics(fresh),
    }


async def paper_performance(user_id: str) -> dict:
    async with async_session_factory()() as session:
        result = await session.execute(BOOK, {"uid": user_id})
        return summarize([dict(r) for r in result.mappings()])
