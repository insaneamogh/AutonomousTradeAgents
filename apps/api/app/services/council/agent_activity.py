"""Read-only, account-scoped evidence for the Agents and Calibration screens."""
from sqlalchemy import text

from engine.db.session import async_session_factory


async def agent_activity(user_id: str) -> dict:
    params = {"uid": user_id}
    async with async_session_factory()() as session:
        async def rows(sql):
            return [dict(r) for r in (await session.execute(text(sql), params)).mappings()]

        # An event veto runs after risk passed, so it counts as cleared but not
        # as event_passed. `submitted` needs the broker's own order id.
        totals = await rows("""
            SELECT count(*) AS scanned,
                   count(*) FILTER (WHERE risk_approved
                     OR risk_veto_rule IN ('event_veto','event_check_failed')) AS cleared,
                   count(*) FILTER (WHERE risk_approved) AS event_passed,
                   count(*) FILTER (WHERE EXISTS (
                     SELECT 1 FROM orders o WHERE o.agent_decision_id = agent_decisions.id
                     AND o.user_id = agent_decisions.user_id AND o.broker_order_id IS NOT NULL
                   )) AS submitted,
                   count(*) FILTER (WHERE risk_veto_rule IS NOT NULL AND NOT risk_approved
                     AND risk_veto_rule NOT IN ('event_veto','event_check_failed')) AS blocked,
                   count(*) FILTER (WHERE fill_qty > 0) AS filled
            FROM agent_decisions WHERE user_id = CAST(:uid AS uuid)
            AND triggered_at >= now() - interval '30 days'
        """)
        exits = await rows("""
            SELECT d.close_reason AS reason, count(*) AS trades,
                   count(*) FILTER (WHERE d.realized_pnl > 0) AS wins,
                   sum(d.realized_pnl) AS pnl
            FROM agent_decisions d
            WHERE d.user_id=CAST(:uid AS uuid) AND d.realized_pnl IS NOT NULL
            AND d.closed_at BETWEEN now() - interval '30 days' AND now()
            AND EXISTS (
                SELECT 1 FROM orders o JOIN broker_connections b ON b.id=o.broker_connection_id
                WHERE o.agent_decision_id=d.id AND o.user_id=d.user_id AND b.user_id=d.user_id
                AND o.is_paper AND o.filled_qty>0 AND b.broker='alpaca'
            )
            AND NOT EXISTS (
                SELECT 1 FROM orders o WHERE o.agent_decision_id=d.id AND NOT o.is_paper
            )
            GROUP BY d.close_reason ORDER BY trades DESC
        """)
        models = await rows("""
            SELECT model, count(*) AS calls, sum(input_tokens) AS inputs,
                   sum(output_tokens) AS outputs, sum(cost_usd) AS cost, max(called_at) AS latest
            FROM llm_calls WHERE user_id = CAST(:uid AS uuid) AND NOT is_mock
            AND called_at >= now() - interval '30 days'
            GROUP BY model ORDER BY latest DESC
        """)
        calls = await rows("""
            SELECT l.model, l.role, l.cost_usd AS cost, l.input_tokens AS inputs,
                   l.output_tokens AS outputs, l.called_at AS at, d.id, d.symbol, d.final_action AS action,
                   d.fill_qty AS qty, d.fill_avg_price AS price, d.risk_veto_rule AS rule,
                   d.closed_at AS closed, d.realized_pnl AS pnl
            FROM llm_calls l LEFT JOIN agent_decisions d
            ON d.id=l.agent_decision_id AND d.user_id=l.user_id
            WHERE l.user_id=CAST(:uid AS uuid) AND NOT l.is_mock
            AND l.called_at >= now() - interval '30 days'
            ORDER BY l.called_at DESC LIMIT 20
        """)
        grades = await rows("""
            SELECT r.reviewed_at AS at, r.grade, d.symbol, d.id, d.realized_pnl AS pnl
            FROM decision_review r JOIN agent_decisions d
            ON d.id=r.decision_id AND d.user_id=r.operator_user_id
            WHERE r.operator_user_id=CAST(:uid AS uuid) AND d.realized_pnl IS NOT NULL
            AND r.reviewed_at >= now() - interval '180 days'
            ORDER BY r.reviewed_at DESC LIMIT 20
        """)
    return {**totals[0], "exits": exits, "models": models, "calls": calls, "grades": grades}
