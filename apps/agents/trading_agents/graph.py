"""One decision pipeline for scheduled scans and interactive runs.

Strategy fit can end the run before any paid call. Quant and Hybrid share
the same deterministic draft and risk check. Hybrid checks events and then
requires specialist consent, only for an approved proposal. Research runs selected analysts
concurrently. All ordinary proposals pass through the same final risk check.
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable, Coroutine
from typing import Any, Literal

from engine.risk import RiskCaps
from trading_agents.budget import BudgetBlocked
from trading_agents.llm import LLM
from trading_agents.mode import hosted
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

_AnalystName = Literal["technical", "fundamental", "macro"]
_ANALYSTS: tuple[tuple[_AnalystName, _AnalystFn], ...] = (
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

    async def emit(node: NodeName, status: NodeStatus, snapshot: CouncilState | None = None) -> None:
        nonlocal seq
        if progress_cb is None:
            return
        seq += 1
        summary = summarize_node(node, dict(snapshot or state)) if status == "completed" else None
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
    if inline_options:
        await emit("router", "skipped")
        for name, _ in _ANALYSTS:
            await emit(name, "skipped")
    elif not quant:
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
    if quant:
        if state.get("risk_approved") and state.get("proposal") and (
            state.get("council_mode") == "hybrid" or hosted()
        ):
            state = await _review_entry(state, llm, caps, emit)
        else:
            await emit("router", "skipped")
            for name, _ in _ANALYSTS:
                await emit(name, "skipped")
    await pace()
    await emit("risk_officer", "completed")
    return state


async def _review_entry(
    state: CouncilState, llm: LLM | None, caps: RiskCaps,
    emit: Callable[[NodeName, NodeStatus, CouncilState], Coroutine[Any, Any, None]],
) -> CouncilState:
    '''Only a veto is delegated. Keep the deterministic order immutable.'''
    names = [name for name, _ in _ANALYSTS]
    completed: set[NodeName] = set()

    async def hold(reason: str, rule: str = "entry_review_unavailable") -> CouncilState:
        stages: list[NodeName] = ["router", *names]
        for node in stages:
            if node not in completed:
                await emit(node, "skipped", state)
        status = "unavailable" if rule == "entry_review_unavailable" else "rejected"
        return {
            **state, "entry_review": {"status": status, "reason": reason},
            "risk_approved": False, "risk_reason": reason,
            "risk_veto_rule": rule, "final_action": "HOLD",
        }

    if state.get("council_mode") != "hybrid" or llm is None or llm.mock:
        return await hold("Full entry review requires an available model and budget.")
    ctx = state["context"]
    for key in ("technicals", "fundamentals", "macro"):
        block = ctx.get(key)
        if not isinstance(block, dict) or block.get("available") is False or not any(
            type(v) in (int, float) for v in block.values()
        ):
            return await hold(f"Entry review needs {key} data.")
    try:
        await emit("router", "started", state)
        state = await router_node(state, llm)
        state["decision_source"] = "model"
        await emit("router", "completed", state)
        completed.add("router")
        for name in names:
            await emit(name, "started", state)
        # Let all metered requests settle before recording the decision, even
        # if one call is denied a reservation or returns an invalid report.
        reports = await asyncio.gather(
            *(fn(state, llm) for _, fn in _ANALYSTS), return_exceptions=True
        )
        for name, report in zip(names, reports, strict=True):
            if isinstance(report, BaseException):
                continue
            state[name] = report[name]
            completed.add(name)
            await emit(name, "completed", state)
        if any(isinstance(report, BudgetBlocked) for report in reports):
            return await hold("Insufficient model budget for a complete entry review.")
        missing = [name for name in names if name not in completed]
        if missing:
            return await hold("Missing or incomplete review from " + ", ".join(missing) + ".")
    except BudgetBlocked:
        return await hold("Insufficient model budget for a complete entry review.")
    except Exception:
        if "router" not in completed:
            return await hold("Missing or incomplete review from router.")
        return await hold("The full entry review could not be verified.")
    votes = {name: state[name]["decision"] for name in names}
    vetoes = [name for name, vote in votes.items() if vote == "VETO"]
    if vetoes:
        return await hold("Entry veto from " + ", ".join(vetoes) + ".", "entry_review_veto")
    average = sum(state[name]["score"] for name in names) / len(names)
    if average < caps.min_specialist_avg_score:
        return await hold(
            f"Average support {average:.1f} below {caps.min_specialist_avg_score:.1f}.",
            "min_specialist_avg_score",
        )
    return {
        **state,
        "entry_review": {"status": "approved", "reason": "All three specialists approved."},
        "risk_checks_passed": [*(state.get("risk_checks_passed") or []), "entry_review"],
    }
