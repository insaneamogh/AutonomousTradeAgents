"""Read-only operator metrics. Every value is measured; what cannot be read is None.

Paper performance requires a matching broker entry and never includes ghost P&L.
"""

import asyncio
import os
from datetime import UTC, datetime
from typing import Any
from urllib.parse import urlsplit

from sqlalchemy import text

from app.services.platform import heartbeat
from app.services.platform.heartbeat import completed  # noqa: F401  (fleet imports it from here)
from engine.db.session import async_session_factory
from engine.env import env_flag
from trading_agents.mode import council_mode, daily_call_cap, daily_limit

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

EVENT_RULES = ("event_veto", "event_check_failed")
"""The model veto runs only after risk approval and is stored as a refusal with
one of these rules, so such a row did pass risk."""

TODAY = """
WITH decisions AS (
 SELECT d.selected_strategy, d.risk_approved, d.degraded_nodes,
 coalesce(d.risk_veto_rule IN ('event_veto','event_check_failed'),false) AS event_stopped,
 coalesce(jsonb_typeof(d.reasoning->'hybrid_review')='object'
   OR d.reasoning->'entry_review'->>'status' IN ('approved','rejected'), false) AS reviewed,
 EXISTS(SELECT 1 FROM orders o WHERE o.agent_decision_id=d.id
 AND o.user_id=d.user_id AND o.broker_order_id IS NOT NULL) AS submitted,
 EXISTS(SELECT 1 FROM orders o WHERE o.agent_decision_id=d.id
 AND o.user_id=d.user_id AND o.status='filled') AS filled
 FROM agent_decisions d WHERE d.triggered_at>=:midnight
 AND d.reasoning->>'decision_source' IN ('model','quant')
)
SELECT count(*) AS evaluated,count(selected_strategy) AS fit_passed,
 count(*) FILTER (WHERE risk_approved OR event_stopped) AS risk_approved,
 count(*) FILTER (WHERE risk_approved AND NOT event_stopped) AS event_passed,
 count(*) FILTER (WHERE reviewed) AS model_reviews,
 count(*) FILTER (WHERE submitted) AS submitted,count(*) FILTER (WHERE filled) AS filled,
 count(*) FILTER (WHERE cardinality(degraded_nodes)>0) AS degraded
 FROM decisions
"""

ACCOUNT = """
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
"""


async def _redis() -> dict[str, Any]:
    """PING over a raw socket: no redis client is installed and none is used elsewhere."""
    url = os.getenv("REDIS_URL", "").strip()
    if not url:
        return {"status": "not_configured"}
    parts = urlsplit(url)
    try:
        async with asyncio.timeout(2):
            reader, writer = await asyncio.open_connection(
                parts.hostname, parts.port or 6379, ssl=parts.scheme == "rediss" or None
            )
            try:
                if parts.password:
                    auth = ["AUTH", *([parts.username] if parts.username else []), parts.password]
                    writer.write(_resp(auth))
                    if not (await reader.readline()).startswith(b"+OK"):
                        return {"status": "down"}
                writer.write(_resp(["PING"]))
                await writer.drain()
                return {"status": "ok" if (await reader.readline()).startswith(b"+PONG") else "down"}
            finally:
                writer.close()
    except Exception:
        return {"status": "down"}


def _resp(args: list[str]) -> bytes:
    return f"*{len(args)}\r\n".encode() + b"".join(f"${len(a.encode())}\r\n{a}\r\n".encode() for a in args)


def _lag(at: datetime | None, now: datetime) -> float | None:
    return None if at is None else max(0.0, (now - at).total_seconds())


def _task(key: str, label: str, at: datetime | None, now: datetime, source: str) -> dict[str, Any]:
    return {"key": key, "label": label, "at": at, "lagSeconds": _lag(at, now), "source": source}


async def report(user_id: str) -> dict[str, Any]:
    """Five panels. A panel that cannot be read is None and named in ``errors``."""
    from app.services.council.scan_funnel_service import build_scan_funnel_report_for_scheduler
    from app.services.council.scanner_status import build_scanner_status_report
    from app.services.platform.trading_mode import live_trading_state
    from trading_agents.strategies import STRATEGY_REGISTRY

    now = datetime.now(UTC)
    args = {"midnight": now.replace(hour=0, minute=0, second=0, microsecond=0), "uid": user_id}
    result: dict[str, Any] = {"asOf": now, "errors": {}}
    scanner = scan = mode = None
    try:
        scanner = await build_scanner_status_report(user_id)
        scan = await build_scan_funnel_report_for_scheduler(user_id)
        mode = await live_trading_state()
    except Exception as exc:
        result["errors"]["scheduler"] = type(exc).__name__

    async with async_session_factory()() as db:

        async def rows(query: str) -> list[dict[str, Any]]:
            return [dict(r) for r in (await db.execute(text(query), args)).mappings()]

        async def panel(name: str, build) -> None:
            try:
                result[name] = await build()
            except Exception as exc:
                await db.rollback()
                result[name] = None
                result["errors"][name] = type(exc).__name__

        async def runtime() -> dict[str, Any]:
            await db.execute(text("SELECT 1"))
            beats = await heartbeat.read_all(db)
            council = (await rows("SELECT max(triggered_at) AS at FROM agent_decisions"))[0]["at"]
            tasks = [_task(k, v, beats[k], now, "heartbeat") for k, v in heartbeat.LABELS.items()]
            tasks.append(_task("scanner", "Scanner", scanner.last_scan_at if scanner else None, now, "scanner"))
            tasks.append(_task("council", "Council (latest decision)", council, now, "agent_decisions"))
            return {
                "tasks": tasks,
                "postgres": {"status": "ok"},
                "redis": await _redis(),
                "brokerTokens": await rows(
                    "SELECT broker,is_paper AS \"isPaper\",count(*) FILTER (WHERE status='active') AS active,"
                    "count(*) FILTER (WHERE status='active' AND access_token_expires_at<=now()) AS expired,"
                    "count(*) FILTER (WHERE status<>'active') AS inactive "
                    "FROM broker_connections GROUP BY broker,is_paper ORDER BY 1,2"
                ),
                "marketOpenSource": scanner.market_open_source if scanner else None,
            }

        async def safety() -> dict[str, Any]:
            from app.services.orders.auto_approver import _DEFAULT_MAX_PER_DAY, _env_int
            from app.services.platform import circuit_breaker_service as cb

            paused = {r["key"] for r in await rows(
                "SELECT key FROM platform_settings WHERE key LIKE 'pause.buy.%' AND value='1'")}
            breaker = await cb.get_status(user_id)
            counts = (await rows("""
              SELECT (SELECT count(*) FROM circuit_breaker_state WHERE status='halted') AS halted,
              (SELECT count(*) FROM agent_decisions WHERE approval_mode='auto'
                AND user_responded_at>=:midnight) AS total,
              (SELECT coalesce(max(n),0) FROM (SELECT count(*) AS n FROM agent_decisions
                WHERE approval_mode='auto' AND user_responded_at>=:midnight GROUP BY user_id) c) AS busiest"""))[0]
            last = await cb.last_reset(user_id)
            return {
                "trading": {
                    "mode": None if mode is None else "live" if mode.enabled else "paper",
                    "source": mode.source if mode else None,
                    "locked": mode.locked if mode else None,
                },
                "breaker": {
                    "halted": breaker.halted, "reason": breaker.reason, "haltedAt": breaker.halted_at,
                    "drawdownPct": breaker.observed_drawdown_pct, "thresholdPct": breaker.threshold_pct,
                    "haltedAccounts": counts["halted"], "lastReset": last,
                },
                "buyPauses": {k: "pause.buy." + k in paused for k in STRATEGY_REGISTRY},
                "autoApprove": {
                    "enabled": env_flag("AUTO_APPROVE_ENABLED"),
                    "todayTotal": counts["total"], "todayBusiestUser": counts["busiest"],
                    "maxPerUserPerDay": _env_int("AUTO_APPROVE_MAX_PER_DAY", _DEFAULT_MAX_PER_DAY),
                },
            }

        async def paper() -> dict[str, Any]:
            latest = (await db.execute(text(ACCOUNT), args)).mappings().first()
            account = None
            if latest:
                marks = [p.get("unrealized_pl") for p in latest["open_positions"]]
                account = {
                    "capturedAt": latest["captured_at"], "maxDrawdownPct": latest["drawdown"],
                    "unrealized": sum(marks) if all(isinstance(m, (float, int)) for m in marks) else None,
                }
            return {"rows": await rows(PAPER), "account": account}

        async def funnel() -> dict[str, Any]:
            f = (await rows(TODAY))[0]
            sweep = scan.sweep if scan else None
            steps = [
                ("scanned", "Scanned (last sweep)", sweep.watchlist_size if sweep else None),
                ("fit", "Strategy fit passed", f["fit_passed"]),
                ("risk", "Risk approved", f["risk_approved"]),
                ("event", "Event veto passed", f["event_passed"]),
                ("submitted", "Submitted", f["submitted"]),
                ("filled", "Filled", f["filled"]),
            ]
            vetoes = [{"kind": "event" if r["rule"] in EVENT_RULES else "risk", **r} for r in await rows("""
              SELECT risk_veto_rule AS rule,count(*) AS total FROM agent_decisions
              WHERE triggered_at>=:midnight AND risk_veto_rule IS NOT NULL
              AND reasoning->>'decision_source' IN ('model','quant')
              GROUP BY 1 ORDER BY 2 DESC LIMIT 6""")]
            return {
                "steps": [{"key": k, "label": label, "count": n} for k, label, n in steps],
                "evaluated": f["evaluated"], "modelReviews": f["model_reviews"],
                "vetoes": vetoes,
            }

        async def spend() -> dict[str, Any]:
            try:
                from trading_agents.llm import fallback_model

                fallback = fallback_model()
            except Exception:
                fallback = None
            row = (await db.execute(text("""
              SELECT coalesce(sum(cost_usd),0) AS spent,count(*) AS calls,
               count(*) FILTER (WHERE model=:fallback) AS fallback_calls
              FROM llm_calls WHERE NOT is_mock AND called_at>=:midnight
               AND coalesce(role,'')<>'rejected'"""),
                {**args, "fallback": fallback or ""})).mappings().one()
            degraded = (await rows(TODAY))[0]["degraded"]
            tenants = (await rows("""
              SELECT (SELECT count(distinct user_id) FROM user_sessions WHERE revoked_at IS NULL
                AND expires_at>now()) AS signed_in,
              (SELECT count(*) FROM (SELECT 1 FROM broker_connections
                WHERE status='active' AND account_number IS NOT NULL AND account_number<>''
                GROUP BY broker,is_paper,account_number HAVING count(distinct user_id)>1) s) AS shared,
              (SELECT count(*) FROM broker_connections WHERE status='active' AND
                (account_number IS NULL OR account_number='')) AS unverified"""))[0]
            return {
                "spentUsd": row["spent"], "limitUsd": daily_limit(),
                "calls": row["calls"], "callLimit": daily_call_cap(council_mode()),
                "fallbackCalls": row["fallback_calls"] if fallback else None,
                "degradedDecisions": degraded, "signedInUsers": tenants["signed_in"],
                "sharedAccounts": tenants["shared"], "unverifiedAccounts": tenants["unverified"],
            }

        async def accountability_panel() -> dict[str, Any]:
            from app.services.council.accountability import accountability

            return await accountability(db, user_id)

        for name, build in (("runtime", runtime), ("safety", safety), ("paper", paper),
                            ("funnel", funnel), ("spend", spend), ("accountability", accountability_panel)):
            await panel(name, build)
    result["councilMode"] = council_mode()
    return result
