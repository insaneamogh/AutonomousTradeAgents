"""One policy for manual runs, jobs and model transports."""
import os
from contextvars import ContextVar
from decimal import Decimal, InvalidOperation

# Set by the scheduled loop: unattended runs never use the research council.
scheduled: ContextVar[bool] = ContextVar("scheduled_run", default=False)


def hosted() -> bool:
    return bool(os.getenv("RAILWAY_ENVIRONMENT") or os.getenv("RAILWAY_PROJECT_ID")) or (
        os.getenv("ENV", "local").strip().lower() not in {"local", "development", "dev", "test", "testing", "ci"}
    )


def daily_limit() -> Decimal:
    try:
        limit = Decimal(os.getenv("MAX_DAILY_LLM_SPEND_USD", "3").strip())
        if limit.is_finite() and limit > 0:
            return limit
    except InvalidOperation:
        pass
    return Decimal(0)


def daily_call_cap(mode: str) -> int | None:
    """Hard cap on model calls per day. Hybrid defaults to 5; research has none
    unless set. A malformed or negative value means no calls."""
    raw = os.getenv("MAX_DAILY_LLM_CALLS", "").strip()
    if not raw:
        return 5 if mode == "hybrid" else None
    try:
        return max(int(raw), 0)
    except ValueError:
        return 0


def council_mode() -> str:
    from trading_agents.llm import LLM, _key_for_provider, active_provider

    requested = os.getenv("MORROW_MODE", "").strip().lower()
    if requested in ("", "demo") and not hosted():
        return "demo"
    from trading_agents import routing

    provider = active_provider()
    if provider in routing.MODELS and not routing.candidates():
        return "quant"
    key = _key_for_provider(provider)
    if not daily_limit() or not key or key.lower() in LLM._PLACEHOLDER_KEYS:
        return "quant"
    if requested in ("", "hybrid", "research"):
        return "hybrid" if scheduled.get() else requested or "hybrid"
    return "quant"
