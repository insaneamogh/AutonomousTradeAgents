"""Tenant-scoped evidence for trade selection. No model or broker calls."""

from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

DAYS = 180

# The same decision can have many orders. Require an actual entry on the
# recorded account; exits and partial fills must never multiply the P&L.
_ACCOUNT = """
FROM agent_decisions d
JOIN broker_connections b ON b.user_id = d.user_id AND b.broker = 'alpaca' AND b.is_paper
 AND d.reasoning->'execution_account'->>'connection_id' = b.id::text
WHERE d.user_id = :uid
 AND d.reasoning->'execution_account'->>'is_paper' = 'true'
 AND d.reasoning->>'feature_source' = 'alpaca'
 AND d.reasoning->>'decision_source' IN ('quant','model')
 AND d.reasoning->>'council_mode' IN ('quant','hybrid','research')
"""

_RANKINGS = """
SELECT * FROM (
 SELECT DISTINCT ON (d.symbol) d.symbol, d.triggered_at AS at, d.reasoning->'shadow_rank' AS ranking
""" + _ACCOUNT + """
 AND d.triggered_at BETWEEN now() - :days * interval '1 day' AND now()
 AND jsonb_typeof(d.reasoning->'shadow_rank') = 'object'
 ORDER BY d.symbol, d.triggered_at DESC, d.id DESC
) latest ORDER BY at DESC, symbol LIMIT 3
"""

_PAPER = _ACCOUNT + """
 AND d.proposal->>'side' IN ('BUY','SELL')
 AND coalesce(d.proposal->>'isOption', d.proposal->>'is_option', 'false') = 'false'
"""

_CLOSED = """
SELECT coalesce(d.selected_strategy,'unclassified') AS strategy,
 CASE d.proposal->>'side' WHEN 'BUY' THEN 'long' ELSE 'short' END AS direction,
 count(*) AS closed, count(*) FILTER (WHERE d.realized_pnl > 0) AS wins,
 sum(d.realized_pnl) AS realized
""" + _PAPER + """
 AND d.closed_at BETWEEN now() - :days * interval '1 day' AND now()
 AND d.realized_pnl IS NOT NULL AND d.close_reason IS DISTINCT FROM 'external_broker'
 AND EXISTS (
    SELECT 1 FROM orders o WHERE o.agent_decision_id = d.id AND o.user_id = d.user_id
    AND o.broker_connection_id = b.id AND o.is_paper AND NOT o.is_option
    AND upper(o.side) = d.proposal->>'side' AND o.filled_qty > 0
 )
GROUP BY 1,2 ORDER BY 1,2
"""

# Veto counts can overlap. Each analyst is judged against the counterfactual
# on votes they cast, never credited for a missing report or a risk block.
_VOTES = """
WITH reviews AS (
 SELECT d.id, d.proposal->>'side' AS side, d.risk_veto_rule AS rule,
 d.reasoning->'entry_review'->>'status' AS status,
 d.technical->>'decision' AS technical, d.fundamental->>'decision' AS fundamental,
 d.macro->>'decision' AS macro
""" + _PAPER + """
 AND d.triggered_at BETWEEN now() - :days * interval '1 day' AND now()
 AND d.reasoning->>'council_mode' = 'hybrid'
 AND d.risk_veto_rule IN ('entry_review_veto','entry_review_unavailable')
 AND NOT d.risk_approved AND coalesce(d.fill_qty,0) = 0
), valid AS (
 SELECT * FROM reviews WHERE status = 'rejected' AND rule = 'entry_review_veto'
 AND technical IN ('VETO','APPROVE') AND fundamental IN ('VETO','APPROVE')
 AND macro IN ('VETO','APPROVE') AND 'VETO' IN (technical,fundamental,macro)
), votes AS (
 SELECT v.analyst, g.ghost_pnl AS pnl FROM valid r
 CROSS JOIN LATERAL (VALUES ('technical',technical),('fundamental',fundamental),('macro',macro))
 AS v(analyst,decision)
 LEFT JOIN ghost_outcomes g ON g.decision_id = r.id AND g.status = 'final'
 AND g.reason = 'vetoed' AND g.price_source = 'alpaca' AND g.side = r.side
 WHERE v.decision = 'VETO'
)
SELECT a.analyst, count(v.pnl) AS matured, count(v.analyst) - count(v.pnl) AS pending,
 -coalesce(sum(v.pnl) FILTER (WHERE v.pnl < 0),0) AS avoided,
 coalesce(sum(v.pnl) FILTER (WHERE v.pnl > 0),0) AS missed,
 -coalesce(sum(v.pnl),0) AS net,
 (SELECT count(*) FROM reviews) - (SELECT count(*) FROM valid) AS incomplete
FROM (VALUES ('technical'),('fundamental'),('macro')) AS a(analyst)
LEFT JOIN votes v ON v.analyst = a.analyst GROUP BY a.analyst ORDER BY a.analyst
"""


async def accountability(db: AsyncSession, user_id: str) -> dict[str, Any]:
    args = {"uid": user_id, "days": DAYS}
    strategies = [dict(r) for r in (await db.execute(text(_CLOSED), args)).mappings()]
    analysts = [dict(r) for r in (await db.execute(text(_VOTES), args)).mappings()]
    rankings = [
        {**r["ranking"], "at": r["at"], "symbol": r["symbol"]}
        for r in (await db.execute(text(_RANKINGS), args)).mappings()
    ]
    for strategy in strategies:
        strategy["realized"] = float(strategy["realized"])
    incomplete = analysts[0]["incomplete"]
    for row in analysts:
        del row["incomplete"]
        for key in ("avoided", "missed", "net"):
            row[key] = float(row[key])
    return {
        "days": DAYS, "strategies": strategies, "analysts": analysts,
        "incomplete": incomplete, "rankings": rankings,
    }
