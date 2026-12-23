"""Autonomy readiness: why the desk is, or is not, trading on its own.

Deterministic and read-only. Every check reuses the module that owns the
fact (the LLM resolver, the scheduler, the breaker service, the trading-mode
resolver, the cost ledger, the market calendar); nothing is re-derived here
except the arithmetic of combining them. No LLM is constructed or called, no
order is placed, and no secret value is ever put in the report: a key is
reported as present or absent, nothing more.

``build_report`` never raises. A check that errors becomes
``ok=False, severity="warning", detail="could not be read"``.
"""

from __future__ import annotations

import logging
import os
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime, timedelta

from app.schemas.autonomy import AutonomyCheck, AutonomyReport
from trading_agents.mode import council_mode

logger = logging.getLogger("api.autonomy")

_LLM_FIX = "Set GLM_API_KEY and LLM_PROVIDER=glm (or ANTHROPIC_API_KEY) on the API"
_ROUTING_FIX = "Configure an OpenAI, Gemini, or Anthropic API key on the API"
_UNREADABLE = "could not be read"
_PROVIDER_NAMES = {"openai": "OpenAI", "gemini": "Gemini", "anthropic": "Anthropic"}
_PROVIDER_STATUS = {
    "missing": "No API key configured.",
    "configured": "Key configured. No model response observed yet.",
    "healthy": "Latest model call succeeded.",
    "auth_failed": "Latest model call failed authentication.",
    "rate_limited": "Latest model call was rate limited.",
    "unavailable": "Latest model call could not reach a usable model.",
}
_PROVIDER_ERRORS = {"auth_failed", "rate_limited", "unavailable"}


def _llm_key_present(provider: str) -> bool:
    """Real key present: set, and not one of the stand-ins ``LLM`` itself
    treats as unset. Inspects config only; never builds an ``LLM``."""
    from trading_agents.llm import LLM, _key_for_provider

    key = _key_for_provider(provider)
    return bool(key) and key.lower() not in LLM._PLACEHOLDER_KEYS


async def _check_llm(user_id: str) -> AutonomyCheck:
    mode = council_mode()
    if mode in {"quant", "demo"}:
        return AutonomyCheck(
            id="llm", label="Model routing", ok=True, severity="info",
            detail="Quant mode uses deterministic signals without an API key."
            if mode == "quant" else "Local demo mode is isolated from broker execution.",
        )
    from trading_agents.llm import active_provider

    provider = active_provider()
    if provider not in {"glm", "jev"}:
        from trading_agents.routing import candidates

        configured = candidates()
        if configured:
            chain = " → ".join(_PROVIDER_NAMES[route] for route in configured)
            if len(configured) > 1 and os.getenv("LLM_PROVIDER", "").lower().strip() in ("auto", ""):
                return AutonomyCheck(
                    id="llm", label="Model routing", ok=True, severity="info",
                    detail=f"{mode.title()} selects by task. Available providers: {', '.join(_PROVIDER_NAMES[p] for p in configured)}.",
                )
            return AutonomyCheck(
                id="llm", label="Model routing", ok=True, severity="info",
                detail=f"{mode.title()} model order: {chain}.",
            )
        return AutonomyCheck(
            id="llm", label="Model routing", ok=False, severity="blocker",
            detail="No model provider has a usable API key.",
            fix=_ROUTING_FIX,
        )
    if _llm_key_present(provider):
        return AutonomyCheck(
            id="llm", label="LLM available", ok=True, severity="blocker",
            detail=f"Provider {provider} has an API key.",
        )
    return AutonomyCheck(
        id="llm", label="LLM available", ok=False, severity="blocker",
        detail=f"Provider {provider} has no usable API key.",
        fix=_LLM_FIX,
    )


async def _check_llm_fallback(user_id: str) -> AutonomyCheck:
    mode = council_mode()
    if mode in {"quant", "demo"}:
        return AutonomyCheck(
            id="llm_fallback", label="LLM fallback", ok=True, severity="info",
            detail="This mode does not require a model fallback.",
        )
    from trading_agents.llm import active_provider, fallback_status

    provider = active_provider()
    if provider != "glm":
        if provider != "jev":
            from trading_agents.routing import candidates

            configured_count = len(candidates())
            fallback = (
                "The next configured provider can take over when the preferred model is unavailable."
                if configured_count > 1 else "No alternate model provider is available."
            )
            return AutonomyCheck(
                id="llm_fallback", label="Model fallback", ok=True, severity="info",
                detail=fallback
                + (" A failed required review holds the trade." if mode == "hybrid"
                   else " Research requires a model response."),
            )
        return AutonomyCheck(
            id="llm_fallback", label="LLM fallback", ok=True, severity="info",
            detail=f"Not applicable: provider is {provider}; the fallback only backs GLM.",
        )
    status = fallback_status()
    armed = _llm_key_present("anthropic")
    if status.get("active"):
        return AutonomyCheck(
            id="llm_fallback", label="LLM fallback", ok=False, severity="warning",
            detail=f"GLM is failing; calls are being served by {status.get('model')} ({status.get('reason') or 'reason unknown'}).",
        )
    if armed:
        return AutonomyCheck(
            id="llm_fallback", label="LLM fallback", ok=True, severity="info",
            detail=f"Armed: an Anthropic key is set, so {status.get('model')} takes over if GLM fails.",
        )
    return AutonomyCheck(
        id="llm_fallback", label="LLM fallback", ok=False, severity="info",
        detail="No Anthropic fallback. GLM failures use the configured council mode’s failure path.",
        fix="Set ANTHROPIC_API_KEY on the API to arm the fallback (optional)",
    )


def _check_model_providers() -> list[AutonomyCheck]:
    from trading_agents.llm import active_provider
    from trading_agents.routing import diagnostics

    if active_provider() in {"glm", "jev"}:
        return []
    checks = []
    for route in diagnostics():
        provider = route["provider"]
        status = route["status"]
        failed = status in _PROVIDER_ERRORS
        checks.append(AutonomyCheck(
            id=f"model_{provider}",
            label=_PROVIDER_NAMES[provider],
            ok=not failed,
            severity="warning" if failed else "info",
            detail=f"{route['model']}. {_PROVIDER_STATUS[status]}"
            + (" First choice." if route["preferred"] and os.getenv("LLM_PROVIDER", "").strip().lower() not in ("auto", "") and council_mode() in {"hybrid", "research"} else ""),
        ))
    return checks


async def _check_scheduler(user_id: str) -> AutonomyCheck:
    from app.services.council import scheduler as sch

    if not sch._enabled():
        return AutonomyCheck(
            id="scheduler", label="Scheduler armed", ok=False, severity="blocker",
            detail="COUNCIL_SCHEDULER_ENABLED is off, so no sweep ever starts.",
            fix="Set COUNCIL_SCHEDULER_ENABLED=1 on the API",
        )
    if sch.get_council_scheduler() is None:
        return AutonomyCheck(
            id="scheduler", label="Scheduler armed", ok=False, severity="warning",
            detail="Enabled in config but not running in this process.",
            fix="Restart the API",
        )
    if council_mode() == "demo":
        return AutonomyCheck(
            id="scheduler", label="Scheduler armed", ok=False, severity="blocker",
            detail="Broker-connected sweeps are unavailable in local demo mode.",
        )
    return AutonomyCheck(
        id="scheduler", label="Scheduler armed", ok=True, severity="blocker",
        detail="The council scheduler is running.",
    )


async def _check_broker(user_id: str) -> AutonomyCheck:
    from app.services.broker.broker_use import get_active_broker_connection
    from app.services.platform.trading_mode import trading_mode

    mode = trading_mode()
    conn = await get_active_broker_connection(user_id, broker="alpaca", is_paper=mode == "paper")
    if conn is None:
        return AutonomyCheck(
            id="broker", label="Broker connected", ok=False, severity="blocker",
            detail=f"No active Alpaca {mode} connection for the US scheduler.",
            fix=f"Connect an Alpaca {mode} account in Settings",
        )
    from app.routers.broker import _connection_source, _needs_reconnect

    source = _connection_source(conn)
    if _needs_reconnect(conn, source=source):
        return AutonomyCheck(
            id="broker", label="Broker connected", ok=False, severity="blocker",
            detail=(
                "Server-managed Alpaca paper access is disabled for this account."
                if source == "environment" else f"The {conn.broker} session has expired."
            ),
            fix=f"Reconnect {conn.broker}",
        )
    return AutonomyCheck(
        id="broker", label="Broker connected", ok=True, severity="blocker",
        detail=f"{conn.broker} is connected and the session is alive.",
    )


async def _check_breaker(user_id: str) -> AutonomyCheck:
    from app.services.platform import circuit_breaker_service as cb

    s = await cb.get_status(user_id)
    if s.halted:
        return AutonomyCheck(
            id="breaker", label="Circuit breaker", ok=False, severity="blocker",
            detail="The drawdown breaker is latched: "
            + (s.reason or "trading is halted") + ".",
            fix="Restarts at the next market open" if s.resumes_at else "Acknowledge the breaker",
        )
    return AutonomyCheck(
        id="breaker", label="Circuit breaker", ok=True, severity="blocker",
        detail="Not latched.",
    )


async def _check_auto_approve(user_id: str) -> AutonomyCheck:
    from app.services.orders.auto_approver import _resolve_paper_connection
    from app.services.platform.trading_mode import live_trading_state, trading_mode
    from engine.env import env_flag

    if trading_mode() != "paper" or (await live_trading_state()).enabled:
        return AutonomyCheck(
            id="auto_approve", label="Auto-approve", ok=False, severity="warning",
            detail="Auto-approval requires paper mode with live trading switched off.",
        )
    if council_mode() == "demo":
        return AutonomyCheck(
            id="auto_approve", label="Auto-approve", ok=False, severity="warning",
            detail="Local demo decisions cannot execute automatically.",
        )

    env_on = env_flag("AUTO_APPROVE_ENABLED")
    conn = await _resolve_paper_connection(user_id)
    consent = bool(conn and conn.auto_approve_consent)
    if env_on and consent:
        return AutonomyCheck(
            id="auto_approve", label="Auto-approve", ok=True, severity="warning",
            detail="On: approved entries are placed without a tap (paper only).",
        )
    missing = []
    if not env_on:
        missing.append("AUTO_APPROVE_ENABLED is off")
    if not consent:
        missing.append("no auto-approve consent on the connection")
    return AutonomyCheck(
        id="auto_approve", label="Auto-approve", ok=False, severity="warning",
        detail="Every entry waits for your tap (" + "; ".join(missing) + ").",
        fix="Set AUTO_APPROVE_ENABLED=1 and turn on auto-approve in Settings"
        if not (env_on and consent) else None,
    )


async def _check_trading_mode(user_id: str) -> AutonomyCheck:
    from app.services.platform.trading_mode import live_trading_state, trading_mode

    st = await live_trading_state()
    mode = trading_mode()
    if st.enabled:
        return AutonomyCheck(
            id="trading_mode", label="Trading mode", ok=True, severity="info",
            detail=f"Configured account mode is {mode}. The live switch is on, so every entry requires approval.",
        )
    if mode == "live":
        return AutonomyCheck(
            id="trading_mode", label="Trading mode", ok=False, severity="blocker",
            detail="Live account mode is selected and the live trading switch is off.",
        )
    return AutonomyCheck(
        id="trading_mode", label="Trading mode", ok=True, severity="info",
        detail="Paper trading.",
    )


def _market_open(now: datetime) -> bool:
    from engine.features import is_us_market_open

    return bool(is_us_market_open(now))


async def _check_market(user_id: str) -> AutonomyCheck:
    if _market_open(datetime.now(UTC)):
        return AutonomyCheck(
            id="market", label="US market", ok=True, severity="info",
            detail="The regular session is open.",
        )
    return AutonomyCheck(
        id="market", label="US market", ok=False, severity="info",
        detail="The US market is closed; the desk waits for the next session.",
    )


async def _check_spend(user_id: str) -> AutonomyCheck:
    mode = council_mode()
    if mode in {"quant", "demo"}:
        return AutonomyCheck(
            id="spend", label="Daily LLM spend", ok=True, severity="info",
            detail="This mode requires no model spend.",
        )
    from trading_agents.cost_ledger import get_cost_ledger
    from trading_agents.jobs.daily_cron import (
        _max_daily_llm_spend_usd,
        _seconds_since_midnight_utc,
    )

    cap = _max_daily_llm_spend_usd()
    spent, _calls = await get_cost_ledger().sum_cost_since(_seconds_since_midnight_utc())
    if spent >= cap:
        return AutonomyCheck(
            id="spend", label="Daily LLM spend", ok=False,
            severity="warning" if mode == "hybrid" else "blocker",
            detail=f"${spent:.2f} spent today against a ${cap:.2f} cap. "
            + ("Entries with fresh news or earnings to read wait for budget. Others continue." if mode == "hybrid"
               else "Model-backed decisions pause until UTC midnight."),
            fix="Wait for the budget to reset at UTC midnight.",
        )
    return AutonomyCheck(
        id="spend", label="Daily LLM spend", ok=True, severity="blocker",
        detail=f"${spent:.2f} of ${cap:.2f} used today.",
    )


_CHECKS: list[tuple[str, str, str, Callable[[str], Awaitable[AutonomyCheck]]]] = [
    ("llm", "LLM available", "blocker", _check_llm),
    ("llm_fallback", "LLM fallback", "info", _check_llm_fallback),
    ("scheduler", "Scheduler armed", "blocker", _check_scheduler),
    ("broker", "Broker connected", "blocker", _check_broker),
    ("breaker", "Circuit breaker", "blocker", _check_breaker),
    ("auto_approve", "Auto-approve", "warning", _check_auto_approve),
    ("trading_mode", "Trading mode", "info", _check_trading_mode),
    ("market", "US market", "info", _check_market),
    ("spend", "Daily LLM spend", "blocker", _check_spend),
]


async def _run(cid: str, label: str, fn: Callable[[str], Awaitable[AutonomyCheck]], user_id: str) -> AutonomyCheck:
    try:
        return await fn(user_id)
    except Exception:
        logger.exception("autonomy: check %s failed", cid)
        return AutonomyCheck(
            id=cid, label=label, ok=False, severity="warning", detail=_UNREADABLE,
        )


def _sweep_times(now: datetime, user_id: str) -> tuple[datetime | None, datetime | None]:
    """(last, next) baseline sweep. Last is what the running scheduler
    recorded; next is derived with the scheduler's own scan-time helpers,
    and only when the scheduler is armed."""
    from app.services.council import scheduler as sch

    s = sch.get_council_scheduler()
    if s is not None and sch._flag("USE_POSTGRES"):
        status = s.account_status.get(user_id)
        last = getattr(status, "last_sweep_tally_at", None)
    else:
        last = s.last_run_at if s is not None else None
    nxt = None
    if s is not None and sch._flag("COUNCIL_BASELINE_ENABLED", default=True):
        nxt = now + timedelta(seconds=sch._seconds_until_next(now, sch._scan_times()))
    return last, nxt


def _headline(state: str, checks: list[AutonomyCheck]) -> str:
    by_id = {c.id: c for c in checks}
    if state == "blocked":
        first = next(c for c in checks if c.severity == "blocker" and not c.ok)
        return f"Blocked: {first.detail}"
    if state == "running":
        return "Running: the desk is armed and the market is open."
    sched = by_id.get("scheduler")
    if sched is not None and not sched.ok:
        return "Idle: the scheduler is not running."
    return "Idle: waiting for the next US market session."


async def build_report(user_id: str) -> AutonomyReport:
    now = datetime.now(UTC)
    checks = [await _run(cid, label, fn, user_id) for cid, label, _sev, fn in _CHECKS]
    try:
        checks.extend(_check_model_providers())
    except Exception:
        logger.exception("autonomy: model diagnostics unreadable")
        checks.append(AutonomyCheck(
            id="model_providers", label="Model providers", ok=False,
            severity="warning", detail=_UNREADABLE,
        ))
    checks.append(await _run("data", "Alpaca data", _check_data, user_id))
    by_id = {c.id: c for c in checks}
    blocked = any(c.severity == "blocker" and not c.ok for c in checks)
    armed = by_id["scheduler"].ok
    market = by_id["market"].ok
    state = "blocked" if blocked else ("running" if armed and market else "idle")
    try:
        last, nxt = _sweep_times(now, user_id)
        if armed:
            from app.services.council import desk

            on = await desk.status(user_id, now)
            if on["enabled"]:
                last = datetime.fromisoformat(on["latest"]["at"]) if on["latest"] else None
                nxt = datetime.fromisoformat(on["nextAt"]) if on["nextAt"] else None
    except Exception:
        logger.exception("autonomy: sweep times unreadable")
        last, nxt = None, None
    return AutonomyReport(
        state=state, headline=_headline(state, checks), checks=checks,
        last_sweep_at=last, next_sweep_at=nxt, as_of=now,
    )


async def _check_data(user_id: str) -> AutonomyCheck:
    """Account-specific observed evidence and server configuration, without probes."""
    from uuid import UUID

    from sqlalchemy import select

    from app.services.broker.broker_use import get_active_broker_connection
    from app.services.platform.trading_mode import trading_mode
    from engine.db import async_session_factory
    from engine.db.models import AgentDecision
    from engine.env import env_flag
    from engine.features.bars import stock_feed
    from engine.features.fundamentals import fundamentals_from_env

    shared = all(os.getenv(k, "").strip() for k in ("ALPACA_API_KEY", "ALPACA_SECRET_KEY"))
    sources = {
        "SEC": fundamentals_from_env() is not None,
        "FRED": bool(os.getenv("FRED_API_KEY", "").strip()),
        "Finnhub": bool(os.getenv("FINNHUB_API_KEY", "").strip()),
    }
    conn = await get_active_broker_connection(user_id, broker="alpaca", is_paper=trading_mode() == "paper")
    path = "shared credentials" if shared else ("account connection" if conn else "no connection")
    details = [f"{stock_feed().upper()} requested via {path}."]
    missing = [k for k, enabled in sources.items() if not enabled]
    details.append("Sources off: " + ", ".join(missing) + "." if missing else "SEC, FRED and Finnhub configured.")
    if conn and env_flag("USE_POSTGRES"):
        query = select(AgentDecision.symbol, AgentDecision.triggered_at, AgentDecision.reasoning["evidence"]).where(
            AgentDecision.user_id == UUID(user_id),
            AgentDecision.reasoning["execution_account"]["connection_id"].astext == str(conn.id),
            AgentDecision.reasoning["evidence"]["available"].is_not(None),
        ).order_by(AgentDecision.triggered_at.desc()).limit(1)
        async with async_session_factory()() as session:
            row = (await session.execute(query)).first()
        if row:
            symbol, observed, snapshot = row
            count = len(snapshot["available"])
            details.append(f"{symbol} · {observed:%d %b %H:%M UTC} · {count}/{count + len(snapshot['missing'])} inputs observed.")
            if snapshot["missing"]:
                details.append("Missing: " + ", ".join(snapshot["missing"]) + ".")
        else:
            details.append("No recent input snapshot for this connection.")
    return AutonomyCheck(id="data", label="Alpaca data", ok=bool(shared or conn),
                         severity="info", detail=" ".join(details))
