"""Read-only operator metrics. Paper performance requires a matching broker entry."""

from datetime import UTC, datetime
from typing import Any

from sqlalchemy import text

from engine.db.session import async_session_factory
from engine.env import env_flag
from trading_agents.mode import council_mode, daily_limit

# Process local by design. Missing heartbeats must never look like successful work.
heartbeats: dict[str, datetime] = {}


def completed(task: str) -> None:
    heartbeats[task] = datetime.now(UTC)


# Aggregate orders before joining to avoid counting a decision's P&L per fill.
PAPER = """
WITH entries AS (
 SELECT d.id, d.selected_strategy AS strategy, d.reasoning->>'council_mode' AS mode,
        d.realized_pnl, d.closed_at, d.close_reason, o.status,
        CASE WHEN o.avg_fill_price > 0 AND o.limit_price > 0 THEN
          (o.avg_fill_price / o.limit_price - 1) * 10000 *
          CASE WHEN lower(o.side)='buy' THEN 1 ELSE -1 END END AS slip
 FROM orders o JOIN agent_decisions d ON d.id=o.agent_decision_id AND d.user_id=o.user_id
 JOIN broker_connections b ON b.id=o.broker_connection_id AND b.user_id=o.user_id
 WHERE b.broker='alpaca' AND b.is_paper AND o.is_paper AND NOT o.is_option
 AND d.reasoning->>'feature_source'='alpaca'
 AND d.reasoning->>'decision_source' IN ('model','quant')
 AND d.reasoning->>'council_mode' IN ('quant','hybrid','research')
 AND d.reasoning->'execution_account'->>'connection_id'=b.id::text
 AND d.reasoning->'execution_account'->>'is_paper'='true'
 AND lower(o.side)='buy' AND lower(d.proposal->>'side')='buy'
 AND o.submitted_at >= now() - interval '180 days'
), per_decision AS (
 SELECT id,strategy,mode,count(*) AS orders,
 count(*) FILTER (WHERE status='filled') AS filled,
 sum(slip) AS slip_sum,count(slip) AS priced,
 max(realized_pnl) FILTER (WHERE closed_at IS NOT NULL AND status='filled'
     AND close_reason IS DISTINCT FROM 'external_broker') AS realized
 FROM entries GROUP BY id,strategy,mode
)
SELECT strategy,mode,sum(orders) AS orders,sum(filled) AS filled,
 sum(slip_sum)/nullif(sum(priced),0) AS slippage_bps,sum(realized) AS realized
 FROM per_decision GROUP BY strategy,mode ORDER BY strategy,mode
"""

TODAY = """
WITH decisions AS (
 SELECT d.*, EXISTS(SELECT 1 FROM orders o WHERE o.agent_decision_id=d.id
 AND o.user_id=d.user_id AND o.broker_order_id IS NOT NULL) AS submitted,
 EXISTS(SELECT 1 FROM orders o WHERE o.agent_decision_id=d.id
 AND o.user_id=d.user_id AND o.status='filled') AS filled
 FROM agent_decisions d WHERE d.triggered_at>=:midnight
 AND d.reasoning->>'decision_source' IN ('model','quant')
)
SELECT count(*) AS decisions,count(selected_strategy) AS matched,
 count(*) FILTER (WHERE reasoning->>'decision_source'='model') AS model_reviews,
 count(*) FILTER (WHERE risk_approved) AS approved,
 count(*) FILTER (WHERE submitted) AS submitted,count(*) FILTER (WHERE filled) AS filled,
 count(*) FILTER (WHERE cardinality(degraded_nodes)>0) AS degraded
 FROM decisions
"""


async def report(user_id: str) -> dict[str, Any]:
    from app.services.council.scan_funnel_service import build_scan_funnel_report_for_scheduler
    from app.services.council.scanner_status import build_scanner_status_report
    from app.services.platform.trading_mode import live_trading_state
    from trading_agents.strategies.fit import _SCORERS

    now = datetime.now(UTC)
    args = {"midnight": now.replace(hour=0, minute=0, second=0, microsecond=0)}
    scanner = await build_scanner_status_report(user_id)
    scan = await build_scan_funnel_report_for_scheduler(user_id)
    mode = await live_trading_state()
    result: dict[str, Any] = {
        "mode": council_mode(),
        "live": mode.enabled,
        "locked": mode.locked,
        "automatic": env_flag("AUTO_APPROVE_ENABLED"),
        "budget": daily_limit(),
        "clock": scanner.market_open_source,
        "lastScan": scanner.last_scan_at,
        "lastRun": scanner.last_council_run_at,
        "heartbeats": dict(heartbeats),
        "asOf": now,
        "sweep": scan.sweep,
    }
    async with async_session_factory()() as db:

        async def rows(query: str) -> list[dict[str, Any]]:
            return [dict(r) for r in (await db.execute(text(query), args)).mappings()]

        paused = {
            r["key"]
            for r in await rows(
                "SELECT key FROM platform_settings WHERE key LIKE 'pause.buy.%' AND value='1'"
            )
        }
        result["strategies"] = {k: "pause.buy." + k in paused for k in _SCORERS}
        # Only the requesting operator's own paper connection, never a mixed-account curve.
        account_rows = await db.execute(
            text("""
            WITH history AS (
              SELECT s.captured_at,s.account_equity,s.open_positions,
                max(s.account_equity) OVER (ORDER BY s.captured_at) AS peak
              FROM positions_snapshot s JOIN broker_connections b
                ON b.user_id=s.user_id AND b.id::text=s.raw->>'connection_id'
              WHERE s.source='alpaca' AND s.raw->>'is_paper'='true' AND b.is_paper
                AND b.broker='alpaca' AND b.status='active' AND s.user_id=:uid
                AND s.captured_at >= greatest(b.created_at,now()-interval '180 days')
            )
            SELECT captured_at,open_positions,min(100*(account_equity/nullif(peak,0)-1)) OVER () AS drawdown
            FROM history ORDER BY captured_at DESC LIMIT 1
        """),
            {"uid": user_id},
        )
        latest = account_rows.mappings().first()
        if latest:
            marks = [p.get("unrealized_pl") for p in latest["open_positions"]]
            result["account"] = {
                "captured": latest["captured_at"],
                "drawdown": latest["drawdown"],
                "unrealized": sum(marks)
                if all(isinstance(m, (float, int)) for m in marks)
                else None,
            }
        result["paper"] = await rows(PAPER)
        result["funnel"] = (await rows(TODAY))[0]
        result["vetoes"] = await rows("""
          SELECT risk_veto_rule AS rule,count(*) AS total FROM agent_decisions
          WHERE triggered_at>=:midnight AND risk_veto_rule IS NOT NULL
          AND reasoning->>'decision_source' IN ('model','quant')
          GROUP BY 1 ORDER BY 2 DESC LIMIT 5""")
        result["accounts"] = await rows("""
          SELECT broker,is_paper,count(*) AS connections,count(distinct user_id) AS owners,
            count(*) FILTER (WHERE access_token_expires_at<=now()) AS expired
          FROM broker_connections WHERE status='active' GROUP BY broker,is_paper ORDER BY 1,2""")
        result.update(
            (
                await rows("""
          SELECT (SELECT count(*) FROM circuit_breaker_state WHERE status='halted') AS halted,
          (SELECT count(*) FROM agent_decisions WHERE approval_mode='auto'
            AND user_responded_at>=:midnight) AS automatic_today,
          (SELECT count(distinct user_id) FROM user_sessions WHERE revoked_at IS NULL
            AND expires_at>now()) AS signed_in,
          (SELECT count(*) FROM (SELECT account_number FROM broker_connections
            WHERE status='active' AND account_number IS NOT NULL AND account_number<>''
            GROUP BY broker,is_paper,account_number HAVING count(distinct user_id)>1) shared) AS shared_accounts,
          (SELECT count(*) FROM broker_connections WHERE status='active' AND
            (account_number IS NULL OR account_number='')) AS unknown_accounts,
          (SELECT coalesce(sum(cost_usd),0) FROM llm_calls WHERE NOT is_mock
            AND called_at>=:midnight) AS spent""")
            )[0]
        )
    return result
