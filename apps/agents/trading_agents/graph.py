"""One decision pipeline for scheduled scans and interactive runs.

Strategy fit can end the run before any paid call. Quant and Hybrid share
the same deterministic draft and risk check; Hybrid then asks one narrow event
veto, only for an approved proposal. Research runs selected analysts
concurrently. All ordinary proposals pass through the same final risk check.
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable, Coroutine
from typing import Any

from engine.risk import RiskCaps
from trading_agents.llm import LLM
from trading_agents.nodes import (
    drafter_node,
    fundamental_analyst_node,
    macro_analyst_node,
    risk_officer_node,
    router_node,
    strategy_fit_node,
    technical_analyst_node,
)
from trading_agents.nodes.options_council import options_agent_enabled, options_council_node
from trading_agents.nodes.quant import event_veto_node, quant_drafter_node, quant_hold_reason
from trading_agents.progress import (
    NODE_ORDER,
    NodeName,
    NodeStatus,
    ProgressCallback,
    ProgressEvent,
    summarize_node,
)
from trading_agents.state import CouncilState

_AnalystFn = Callable[[CouncilState, LLM], Coroutine[Any, Any, CouncilState]]

_ANALYSTS: tuple[tuple[NodeName, _AnalystFn], ...] = (
    ("technical", technical_analyst_node),
    ("fundamental", fundamental_analyst_node),
    ("macro", macro_analyst_node),
)


async def _run_analysts_parallel(state: CouncilState, llm: LLM, subset: list[str]) -> CouncilState:
    """Each analyst sees the same input and contributes only its own result."""
    selected = [(name, fn) for name, fn in _ANALYSTS if name in subset]
    if not selected:
        return state
    results = await asyncio.gather(*(fn(state, llm) for _, fn in selected))
    merged: dict[str, Any] = dict(state)
    degraded = list(state.get("degraded_nodes") or [])
    for (name, _), result in zip(selected, results, strict=True):
        merged[name] = result.get(name)
        if name in (result.get("degraded_nodes") or []) and name not in degraded:
            degraded.append(name)
    merged["degraded_nodes"] = degraded
    return merged  # type: ignore[return-value]


async def run_graph(
    state: CouncilState,
    *,
    llm: LLM | None,
    risk_caps: RiskCaps | None = None,
    force_fallback: bool = False,
    progress_cb: ProgressCallback | None = None,
    pacing_seconds: float = 0.0,
) -> CouncilState:
    """Run once. The old force_fallback keyword is accepted for compatibility."""
    caps = risk_caps or RiskCaps.from_env()
    seq = 0

    async def emit(node: NodeName, status: NodeStatus) -> None:
        nonlocal seq
        if progress_cb is None:
            return
        seq += 1
        summary = summarize_node(node, dict(state)) if status == "completed" else None
        await progress_cb(ProgressEvent(seq=seq, node=node, status=status, summary=summary))

    async def pace() -> None:
        if progress_cb is not None and pacing_seconds > 0:
            await asyncio.sleep(pacing_seconds)

    await emit("selector", "started")
    state = await strategy_fit_node(state)
    await pace()
    await emit("selector", "completed")

    quant = state.get("council_mode") in ("quant", "hybrid")
    # Preserve the explicit data-quality reason even when no strategy matched.
    if state.get("selected_strategy") is None and not (quant and quant_hold_reason(state)):
        for node in NODE_ORDER[1:]:
            await emit(node, "skipped")
        return state

    # Only direct options callers can use the inline, risk-checked tool.
    # All runtime modes go through the normal proposal approval boundary.
    inline_options = state.get("council_mode") is None and options_agent_enabled(state)
    if quant or inline_options:
        await emit("router", "skipped")
        for name, _ in _ANALYSTS:
            await emit(name, "skipped")
    else:
        assert llm is not None
        if state.get("decision_source") != "synthetic":
            state = {**state, "decision_source": "mock" if llm.mock else "model"}
        await emit("router", "started")
        state = await router_node(state, llm)
        await pace()
        await emit("router", "completed")
        subset = state.get("analyst_subset", ["technical"])
        wanted = [name for name, _ in _ANALYSTS if name in subset]
        for name in wanted:
            await emit(name, "started")
        for name, _ in _ANALYSTS:
            if name not in subset:
                await emit(name, "skipped")
        if wanted:
            state = await _run_analysts_parallel(state, llm, subset)
            await pace()
            for name in wanted:
                await emit(name, "completed")

    await emit("drafter", "started")
    if quant:
        state = await quant_drafter_node(state)
    else:
        assert llm is not None
        if inline_options:
            state = await options_council_node(state, llm, caps)
        else:
            state = await drafter_node(state, llm)
    await pace()
    await emit("drafter", "completed")

    if inline_options:
        await emit("risk_officer", "skipped")
        return state

    await emit("risk_officer", "started")
    state = await risk_officer_node(state, caps)
    if state.get("risk_approved"):
        state["final_action"] = (state.get("proposal") or {}).get("side", "HOLD")
        # Risk first: a risk veto never reaches a model. The veto can only
        # turn this approval into a HOLD.
        if quant:
            state = await event_veto_node(state, llm)
    await pace()
    await emit("risk_officer", "completed")
    return state
