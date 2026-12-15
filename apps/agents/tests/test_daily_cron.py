"""Daily-cron tests.

Idempotency contract: a second run on the same UTC day with the same
(user, symbol) MUST skip the council call. We assert that by counting
calls into a stubbed ``run_council``.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest


@pytest.fixture(autouse=True)
def _reset_decision_log() -> None:
    from trading_agents.memory import reset_memory_stores_for_tests

    reset_memory_stores_for_tests()


@pytest.fixture(autouse=True)
def _force_trading_day(monkeypatch: pytest.MonkeyPatch) -> None:
    """Pin the market-calendar gate open.

    ``main(force=False)`` short-circuits before the council on weekends and
    holidays, so without this the idempotency/resilience assertions below
    only hold Mon-Fri (and the "already decided" test passed for the wrong
    reason at the weekend). These tests cover the per-symbol loop, not the
    calendar; the gate itself has its own tests in packages/engine.

    ``daily_cron.main`` imports the helper inside the function body, so we
    patch it on the defining module rather than on daily_cron.
    """
    import engine.features

    monkeypatch.setattr(engine.features, "is_us_trading_day", lambda _d: True)


async def test_skip_when_already_decided_today(monkeypatch) -> None:
    """Second call for (user, NVDA) on the same day must skip."""
    from trading_agents.jobs import daily_cron
    from trading_agents.memory import DecisionEntry, get_decision_log

    user_id = "00000000-0000-0000-0000-000000000001"

    # Seed a decision dated today.
    log = get_decision_log()
    await log.record(
        DecisionEntry(
            user_id=user_id,
            symbol="NVDA",
            horizon="short",
            triggered_at=datetime.now(UTC),
            selected_strategy="momentum",
            selector_confidence=0.6,
            final_action="BUY",
        )
    )

    called = 0

    async def fake_run_council(**kwargs):
        nonlocal called
        called += 1
        return {"final_action": "BUY", "selected_strategy": "momentum",
                "selector_confidence": 0.6, "decision_id": "dec-xxx"}

    monkeypatch.setattr(daily_cron, "run_council", fake_run_council)

    rc = await daily_cron.main(user_id, ["NVDA"], force=False)
    assert rc == 0
    assert called == 0  # council never called — pre-existing row blocked it


async def test_force_runs_even_when_already_decided(monkeypatch) -> None:
    """--force overrides the idempotency check."""
    from trading_agents.jobs import daily_cron
    from trading_agents.memory import DecisionEntry, get_decision_log

    user_id = "00000000-0000-0000-0000-000000000001"

    log = get_decision_log()
    await log.record(
        DecisionEntry(
            user_id=user_id,
            symbol="AAPL",
            horizon="short",
            triggered_at=datetime.now(UTC),
            selected_strategy="momentum",
            selector_confidence=0.6,
            final_action="BUY",
        )
    )

    called = 0

    async def fake_run_council(**kwargs):
        nonlocal called
        called += 1
        return {"final_action": "BUY", "selected_strategy": "momentum",
                "selector_confidence": 0.6, "decision_id": "dec-yyy"}

    monkeypatch.setattr(daily_cron, "run_council", fake_run_council)

    await daily_cron.main(user_id, ["AAPL"], force=True)
    assert called == 1


async def test_skip_calendar_gate_still_honors_dedup(monkeypatch) -> None:
    """``skip_calendar_gate`` must NOT bypass the once-per-symbol-per-day
    dedup check — only ``--force`` does that.

    This is the regression test for the bug where the scheduler's trigger
    loop called ``main(force=True, ...)`` and that single flag silently
    bypassed BOTH the calendar gate AND this dedup guard, so a
    scanner-triggered run could re-spend LLM cost on a symbol the baseline
    sweep (or an earlier trigger) had already decided today.
    """
    from trading_agents.jobs import daily_cron
    from trading_agents.memory import DecisionEntry, get_decision_log

    user_id = "00000000-0000-0000-0000-000000000001"

    log = get_decision_log()
    await log.record(
        DecisionEntry(
            user_id=user_id,
            symbol="META",
            horizon="short",
            triggered_at=datetime.now(UTC),
            selected_strategy="momentum",
            selector_confidence=0.6,
            final_action="BUY",
        )
    )

    called = 0

    async def fake_run_council(**kwargs):
        nonlocal called
        called += 1
        return {"final_action": "BUY", "selected_strategy": "momentum",
                "selector_confidence": 0.6, "decision_id": "dec-skipcal"}

    monkeypatch.setattr(daily_cron, "run_council", fake_run_council)

    rc = await daily_cron.main(
        user_id, ["META"], force=False, skip_calendar_gate=True
    )
    assert rc == 0
    assert called == 0  # already decided today — dedup still blocked it


async def test_skip_calendar_gate_bypasses_only_the_calendar(monkeypatch) -> None:
    """``skip_calendar_gate`` DOES bypass the calendar gate, independent of
    dedup: with no existing decision and the market reported closed, the
    council still runs when ``skip_calendar_gate=True`` — proving the two
    gates are now orthogonal rather than both keyed off ``force``.
    """
    import engine.features
    from trading_agents.jobs import daily_cron

    # Override the autouse `_force_trading_day` fixture for this test only —
    # monkeypatch unwinds both changes at teardown regardless of order.
    monkeypatch.setattr(engine.features, "is_us_trading_day", lambda _d: False)

    called = 0

    async def fake_run_council(**kwargs):
        nonlocal called
        called += 1
        return {"final_action": "BUY", "selected_strategy": "momentum",
                "selector_confidence": 0.6, "decision_id": "dec-calbypass"}

    monkeypatch.setattr(daily_cron, "run_council", fake_run_council)

    user_id = "00000000-0000-0000-0000-000000000001"
    rc = await daily_cron.main(
        user_id, ["GOOG"], force=False, skip_calendar_gate=True
    )
    assert rc == 0
    assert called == 1  # market "closed", but skip_calendar_gate ran it anyway


async def test_prior_day_does_not_block(monkeypatch) -> None:
    """A decision from yesterday should NOT block today's run."""
    from trading_agents.jobs import daily_cron
    from trading_agents.memory import DecisionEntry, get_decision_log

    user_id = "00000000-0000-0000-0000-000000000001"

    log = get_decision_log()
    await log.record(
        DecisionEntry(
            user_id=user_id,
            symbol="MSFT",
            horizon="short",
            triggered_at=datetime.now(UTC) - timedelta(days=2),
            selected_strategy="momentum",
            selector_confidence=0.6,
            final_action="BUY",
        )
    )

    called = 0

    async def fake_run_council(**kwargs):
        nonlocal called
        called += 1
        return {"final_action": "BUY", "selected_strategy": "momentum",
                "selector_confidence": 0.6, "decision_id": "dec-zzz"}

    monkeypatch.setattr(daily_cron, "run_council", fake_run_council)

    await daily_cron.main(user_id, ["MSFT"], force=False)
    assert called == 1


async def test_continues_past_per_symbol_failures(monkeypatch, caplog) -> None:
    """One symbol throwing must NOT stop the rest of the watchlist."""
    from trading_agents.jobs import daily_cron

    user_id = "00000000-0000-0000-0000-000000000001"

    calls: list[str] = []

    async def fake_run_council(**kwargs):
        calls.append(kwargs["symbol"])
        if kwargs["symbol"] == "BROKE":
            raise RuntimeError("simulated council failure")
        return {"final_action": "BUY", "selected_strategy": "momentum",
                "selector_confidence": 0.5, "decision_id": "dec-ok"}

    monkeypatch.setattr(daily_cron, "run_council", fake_run_council)

    rc = await daily_cron.main(user_id, ["GOOD1", "BROKE", "GOOD2"], force=False)
    # All three were attempted. Asserted as a SET: the contract under test
    # is completeness ("one symbol throwing must not stop the rest"), and
    # the paid loop now runs admitted symbols in descending score order,
    # so pinning the sequence here would pin an unrelated decision.
    assert set(calls) == {"GOOD1", "BROKE", "GOOD2"}
    assert len(calls) == 3, "no symbol attempted twice"
    # Return code reflects the failure but the loop completed.
    assert rc == 1


async def test_reflection_pass_uses_a_window_wide_enough_for_multi_day_holds(
    monkeypatch,
) -> None:
    """Regression guard for the exact production bug found investigating the
    Strategies screen: this call used to hardcode ``since=timedelta(hours=24)``,
    but ``list_pending_reflection`` filters on ``triggered_at`` (entry time)
    while ``realized_pnl`` only becomes known once a position CLOSES -- days
    later for this system's normal multi-day horizons. A 24h window meant
    reflection could run every single day forever and still never see a
    trade's outcome, which is exactly what happened: production's
    ``strategy_confidence`` table has never recorded a non-default row.

    Pins the actual value passed, not just "some value" -- must cover
    ghost_eval's own horizon-derived lookback (max horizon 20d + 7d buffer).
    """
    import trading_agents.nodes as nodes_mod
    from trading_agents.jobs import daily_cron

    captured: dict[str, object] = {}

    async def fake_reflection_agent_run(*, llm, decision_log, confidence_store, since, **_kw):
        captured["since"] = since
        return {"reviewed": 0, "per_strategy": {}}

    monkeypatch.setattr(nodes_mod, "reflection_agent_run", fake_reflection_agent_run)

    user_id = "00000000-0000-0000-0000-000000000001"
    rc = await daily_cron.main(user_id, [], force=False, skip_ghost_eval=True)

    assert rc == 0
    assert "since" in captured, "reflection pass never ran (skip_reflect default changed?)"
    assert captured["since"] >= timedelta(days=20), (
        f"reflection window is only {captured['since']} -- too narrow to catch "
        "a trade that takes several days to close (the production bug)"
    )


async def test_an_nse_run_gates_on_the_nse_calendar_and_drops_us_symbols(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import engine.features
    from trading_agents.jobs import daily_cron

    # A US holiday must not stop an NSE run; an NSE holiday must.
    monkeypatch.setattr(engine.features, "is_us_trading_day", lambda _d: False)
    monkeypatch.setattr(engine.features, "is_in_trading_day", lambda _d: False)
    user = "00000000-0000-0000-0000-000000000001"
    assert await daily_cron.main(user, ["NSE:RELIANCE"], force=False, market="IN") == 0

    ran: list[str] = []

    class _Stop(Exception):
        pass

    def _llm_refuses():
        ran.append("past the calendar gate")
        raise _Stop

    monkeypatch.setattr(engine.features, "is_in_trading_day", lambda _d: True)
    monkeypatch.setattr(daily_cron, "LLM", _llm_refuses)
    with pytest.raises(_Stop):
        await daily_cron.main(user, ["NSE:RELIANCE", "AAPL"], force=False, market="IN")
    assert ran == ["past the calendar gate"]


async def test_quant_sweep_bypasses_paid_limits_and_reflection(monkeypatch):
    from trading_agents import cost_ledger, nodes
    from trading_agents.jobs import daily_cron

    monkeypatch.setenv("MORROW_MODE", "quant")
    monkeypatch.setenv("MAX_DAILY_LLM_SPEND_USD", "0")
    monkeypatch.setenv("MAX_LLM_SYMBOLS_PER_SWEEP", "1")
    monkeypatch.setenv("MIN_LLM_SCORE", "0.9")
    monkeypatch.setenv("AGENTS_REQUIRE_REAL_LLM", "1")
    calls = []

    async def scores(*args):
        return {"AAPL": 0.8, "NVDA": 0.7}, {"AAPL": 0.6, "NVDA": 0.5}

    def no_paid_work(*args, **kwargs):
        pytest.fail("quant sweeps cannot use the paid ledger or reflection")

    async def run_one(user_id, symbol, llm, **kwargs):
        assert llm is None
        calls.append(symbol)
        return {"symbol": symbol}

    monkeypatch.setattr(daily_cron, "LLM", no_paid_work)
    monkeypatch.setattr(cost_ledger, "get_cost_ledger", no_paid_work)
    monkeypatch.setattr(nodes, "reflection_agent_run", no_paid_work)
    monkeypatch.setattr(daily_cron, "_score_candidates_for_sweep", scores)
    monkeypatch.setattr(daily_cron, "_run_one", run_one)

    rc = await daily_cron.main(
        "00000000-0000-0000-0000-000000000001",
        ["AAPL", "NVDA"],
        force=True,
        feature_provider=lambda symbol: {"symbol": symbol},
    )

    assert rc == 0
    assert calls == ["AAPL", "NVDA"]


async def test_triggered_sweep_prefetches_us_actions_and_fetches_missing_bars_once(monkeypatch):
    from engine.features import InsufficientBarsError
    from trading_agents.jobs import daily_cron

    prefetched = []
    feature_calls = []

    class Actions:
        async def prefetch(self, symbols):
            prefetched.append(symbols)

    class Features:
        corporate_actions = Actions()

        async def __call__(self, symbol, horizon):
            assert prefetched == [["AAPL"]]
            feature_calls.append(symbol)
            raise InsufficientBarsError(f"no daily bars available for {symbol}")

    async def unexpected_council(*args, **kwargs):
        pytest.fail("the sweep already knows the symbol has insufficient bars")

    monkeypatch.setattr(daily_cron, "_run_one", unexpected_council)
    result = await daily_cron.main(
        "00000000-0000-0000-0000-000000000001",
        ["AAPL", "NSE:RELIANCE"],
        force=True,
        feature_provider=Features(),
        scan_context={"AAPL": daily_cron.SymbolScanContext()},
    )

    assert result == 1
    assert feature_calls == ["AAPL"]
