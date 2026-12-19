"""Process-local provider health. Reading status never sends prompts or probes."""

import hashlib
import os
import time
from typing import Any

from engine.env import env_flag

MODELS = {
    "anthropic": "claude-sonnet-4-6",
    "gemini": "gemini-3.1-flash-lite",
    "openai": "gpt-4.1-mini",
}
_health: dict[str, tuple[bytes, str, float]] = {}


def _fingerprint(key: str) -> bytes:
    return hashlib.sha256(key.encode()).digest()


def status(provider: str, key: str) -> str:
    from trading_agents.llm import LLM

    if not key or key.lower() in LLM._PLACEHOLDER_KEYS:
        return "missing"
    record = _health.get(provider)
    if record and record[0] == _fingerprint(key) and record[2] > time.monotonic():
        return record[1]
    return "configured"


def success(provider: str, key: str) -> None:
    _health[provider] = (_fingerprint(key), "healthy", time.monotonic() + 900)


def failure(provider: str, key: str, code: int, retry_after: float = 0) -> None:
    if code in (401, 403):
        state, delay = "auth_failed", float("inf")
    elif code == 429:
        state, delay = "rate_limited", max(60, retry_after)
    else:
        state, delay = "unavailable", max(60, retry_after)
    _health[provider] = (_fingerprint(key), state, time.monotonic() + delay)


def order() -> list[str]:
    first = os.getenv("LLM_PROVIDER", "").strip().lower()
    if first in ("glm", "jev"):
        return []
    if first not in MODELS:
        first = "anthropic"
    fallback = os.getenv("MORROW_FALLBACK_PROVIDER", "").strip().lower()
    if fallback:
        return [first, fallback] if fallback in MODELS and fallback != first else [first]
    return [first, *(p for p in MODELS if p != first)]


def candidates() -> list[str]:
    from trading_agents.llm import _key_for_provider

    providers = order()
    if not env_flag("LLM_FALLBACK_ENABLED", default=True):
        providers = providers[:1]
    return [p for p in providers if status(p, _key_for_provider(p)) in ("healthy", "configured")]


def diagnostics() -> list[dict[str, Any]]:
    from trading_agents.llm import _key_for_provider

    eligible = candidates()
    rows = []
    for p in order() or MODELS:
        state = status(p, _key_for_provider(p))
        rows.append(
            dict(
                provider=p,
                model=MODELS[p],
                configured=state != "missing",
                status=state,
                preferred=eligible[:1] == [p],
            )
        )
    return rows


def for_task(task: str) -> list[str]:
    """Rank only permitted providers. Explicit selection always wins."""
    routes = candidates()
    if os.getenv("LLM_PROVIDER", "").strip().lower() not in ("", "auto"):
        return routes
    preferred = {
        "event_veto": "gemini",
        "router": "gemini",
        "technical": "gemini",
        "fundamental": "openai",
        "macro": "openai",
        "reflection": "openai",
    }.get(task)
    if preferred in routes:
        routes.remove(preferred)
        routes.insert(0, preferred)
    return routes
