"""Reconciler (Phase 1).

Periodic asyncio task: polls the broker → writes a ``positions_snapshot``
row → evaluates the drawdown circuit breaker → halts on threshold breach.

Public surface:
    from engine.reconciler import (
        Reconciler, ReconcilerConfig, ReconcilerTickResult,
        BrokerPoller, MockBrokerPoller, AlpacaBrokerPoller, RawAccountState,
        write_snapshot, evaluate_breaker, BreakerTransition,
    )

Architecture rule (PLAN.md §6.4 + §12): the reconciler is the only thing
that flips ``circuit_breaker_state``. A halt lasts until the user acknowledges
it, or on the autonomous paper desk until the next session opens.
"""

from engine.reconciler.breaker import (
    BreakerTransition,
    evaluate_breaker,
    next_session_open,
    start_session,
)
from engine.reconciler.poller import (
    AlpacaBrokerPoller,
    BrokerPoller,
    MockBrokerPoller,
    RawAccountState,
)
from engine.reconciler.reconciler import (
    Reconciler,
    ReconcilerConfig,
    ReconcilerTickResult,
)
from engine.reconciler.snapshot import write_snapshot

__all__ = [
    "AlpacaBrokerPoller",
    "BreakerTransition",
    "BrokerPoller",
    "MockBrokerPoller",
    "RawAccountState",
    "Reconciler",
    "ReconcilerConfig",
    "ReconcilerTickResult",
    "evaluate_breaker",
    "next_session_open",
    "start_session",
    "write_snapshot",
]
