"""LLM cost ledger — every Anthropic call writes a row.

PLAN.md §9 cost story. We compute USD cost in code (so price reps can
land without a migration) and persist the call shape. ``/api/v1/health/full``
sums YTD from this same data.

Architecture:
  - ``LedgerEntry`` is the dataclass crossing the boundary.
  - ``CostLedger`` Protocol + ``InMemoryCostLedger`` + (factory-deferred)
    ``PostgresCostLedger``.
  - ``compute_cost_usd`` is pure — no I/O — so it's trivially testable.
  - ``record(...)`` is called from the LLM wrapper after each successful
    completion (real OR mock). Mocks land with ``is_mock=True`` so the
    YTD spend slicing excludes them.

The pricing table below is the **per-million-token** cost. Source:
public Anthropic pricing as of 2026-05-30. Keep it in sync as Anthropic
revs prices. Cache reads are charged at 10% of input.
"""

from __future__ import annotations

import logging
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Protocol, runtime_checkable

from engine.env import env_flag

logger = logging.getLogger("agents.cost")

# ─────────────────────────────────────────────────────────────────────
# Pricing table
# ─────────────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class ModelPrice:
    input_per_million: float
    output_per_million: float
    cache_read_per_million: float
    cache_creation_per_million: float


# Per-million-token USD. Cache reads are 10% of base input; cache creation
# is 125% of base input — both Anthropic conventions.
_PRICES: dict[str, ModelPrice] = {
    "gpt-4.1-mini": ModelPrice(0.40, 1.60, 0.10, 0),
    "gemini-3.1-flash-lite": ModelPrice(0.25, 1.50, 0.025, 0),
    # Haiku 4.5
    "claude-haiku-4-5-20251001": ModelPrice(
        input_per_million=1.00,
        output_per_million=5.00,
        cache_read_per_million=0.10,
        cache_creation_per_million=1.25,
    ),
    # Sonnet 4.6
    "claude-sonnet-4-6": ModelPrice(
        input_per_million=3.00,
        output_per_million=15.00,
        cache_read_per_million=0.30,
        cache_creation_per_million=3.75,
    ),
    # Sonnet 5.6 — what a GLM call falls back to when Z.ai cannot be reached
    # (llm.FALLBACK_MODEL). Anthropic list price: $2 in / $10 out per
    # million, cache reads $0.10, 5-minute cache writes $2.50. Without this
    # row a fallback call would be billed at the Sonnet 4.6 fallback rate
    # ($3/$15), overstating an outage's cost by half.
    "claude-sonnet-5-6": ModelPrice(
        input_per_million=2.00,
        output_per_million=10.00,
        cache_read_per_million=0.10,
        cache_creation_per_million=2.50,
    ),
    "claude-sonnet-5-5": ModelPrice(
        input_per_million=2.00,
        output_per_million=10.00,
        cache_read_per_million=0.10,
        cache_creation_per_million=2.50,
    ),
    # GLM (Z.ai, Anthropic-compatible endpoint). Without these rows
    # `_FALLBACK_PRICE` would bill GLM at Sonnet rates and the ledger would
    # report a saving that never happened. That is worse than no saving,
    # because the whole point is to MEASURE whether the cheaper model is
    # worth its quality cost, and it also trips MAX_DAILY_LLM_SPEND_USD on
    # phantom spend.
    #
    # Numbers are Z.ai's published list prices, docs.z.ai pricing page,
    # fetched 2026-09-23. Z.ai now publishes a cached-input price, and cache
    # storage is listed as free, so cache CREATION is billed at the base
    # input rate (no Anthropic-style 125% write premium). The old glm-4.6 row
    # (0.43/1.74) had drifted below the published 0.60/2.20. It understated
    # cost, the unsafe direction for a spend cap.
    #
    # Every id in llm._GLM_MODEL_MAP must have a row here, pinned by
    # test_every_default_glm_tier_is_priced.
    "glm-5.3": ModelPrice(  # reasoning tier default
        input_per_million=1.40,
        output_per_million=4.40,
        cache_read_per_million=0.26,
        cache_creation_per_million=1.40,
    ),
    "glm-5.3-flash": ModelPrice(  # fast tier default
        input_per_million=0.15,
        output_per_million=0.50,
        cache_read_per_million=0.03,
        cache_creation_per_million=0.15,
    ),
    "glm-4.7": ModelPrice(  # Z.ai's own Claude-Code default for the Sonnet tier
        input_per_million=0.60,
        output_per_million=2.20,
        cache_read_per_million=0.11,
        cache_creation_per_million=0.60,
    ),
    "glm-4.6": ModelPrice(  # the previous default; kept so old ledger rows re-price
        input_per_million=0.60,
        output_per_million=2.20,
        cache_read_per_million=0.11,
        cache_creation_per_million=0.60,
    ),
    "glm-4.5-air": ModelPrice(  # the previous fast-tier default
        input_per_million=0.20,
        output_per_million=1.10,
        cache_read_per_million=0.03,
        cache_creation_per_million=0.20,
    ),
    # TypeSafe Jev — a structured-decision model. Output is GENUINELY FREE:
    # it returns a typed choice/score, so there is no generated text to
    # bill for. That is a real pricing model, not a missing row.
    #
    # The zeros below are load-bearing. If a future cleanup decides "0 must
    # mean unpriced" and routes this to `_FALLBACK_PRICE`, Jev silently
    # starts being billed at Sonnet's $15/M output — a 100%-fictional cost
    # on the cheapest thing we have. `test_jev_output_is_free_not_unpriced`
    # guards it.
    "jev-1.13.0": ModelPrice(
        input_per_million=0.042,
        output_per_million=0.0,
        cache_read_per_million=0.0042,
        cache_creation_per_million=0.0525,
    ),
    # Opus 4.7
    "claude-opus-4-7": ModelPrice(
        input_per_million=15.00,
        output_per_million=75.00,
        cache_read_per_million=1.50,
        cache_creation_per_million=18.75,
    ),
}

# Fallback for unknown models — assume Sonnet-tier. Logged at WARNING
# so we notice when a new model slipped in without a price row.
_FALLBACK_PRICE = _PRICES["claude-sonnet-4-6"]

_warned_unpriced: set[str] = set()


def _warn_unpriced(model: str) -> None:
    """Once per process per model — this is called on every LLM call and a
    per-call warning would bury the log it is meant to surface in."""
    if model in _warned_unpriced:
        return
    _warned_unpriced.add(model)
    logger.warning(
        "no price row for model %r — billing it at %s rates in the cost "
        "ledger. Add a row to _PRICES; every figure reported for this model "
        "until then is WRONG.",
        model,
        "claude-sonnet-4-6",
    )


def compute_cost_usd(
    *,
    model: str,
    input_tokens: int,
    output_tokens: int,
    cache_read_tokens: int = 0,
    cache_creation_tokens: int = 0,
) -> float:
    """Pure cost calc. Returns 0.0 only when ALL token counts are
    non-positive (mock responses) — cache reads / creation alone DO
    incur cost so they count.
    """
    if (
        input_tokens <= 0
        and output_tokens <= 0
        and cache_read_tokens <= 0
        and cache_creation_tokens <= 0
    ):
        return 0.0

    # Strip mock suffix that ``llm._mock_response`` adds.
    base_model = model.split("+", 1)[0]
    price = _PRICES.get(base_model)
    if price is None:
        # Loudly, and once per model. A missing row used to fall through to
        # Sonnet in silence, which is the worst possible direction for the
        # error: every provider we add is added BECAUSE it is cheaper, so an
        # unpriced cheap model reports ~7x (GLM) to ~140x (Jev) its real cost
        # and the ledger says the migration saved nothing. It bit Jev, whose
        # id is `jev-1.13.0` while the row said `jev-1.13`.
        #
        # Warn rather than raise: a pricing gap is an accounting bug, and an
        # accounting bug must never halt a live council mid-pass.
        _warn_unpriced(base_model)
        price = _FALLBACK_PRICE

    cost = (
        max(0, input_tokens) * price.input_per_million
        + max(0, output_tokens) * price.output_per_million
        + max(0, cache_read_tokens) * price.cache_read_per_million
        + max(0, cache_creation_tokens) * price.cache_creation_per_million
    ) / 1_000_000.0
    return round(cost, 6)


# ─────────────────────────────────────────────────────────────────────
# Ledger entry + store
# ─────────────────────────────────────────────────────────────────────


NON_ENTRY_ROLES: frozenset[str] = frozenset({"options_escalation", "reflection"})
"""Roles whose calls are real SPEND but not a paid ENTRY pass.

`count_runs_since` backs MAX_LLM_SYMBOLS_PER_DAY/HOUR, which ration how
many symbols get debated for a possible entry. Escalation reviews an OPEN
position and runs under that position's original `council_run_id`. On
any day after entry, that id is outside the window, so each escalated
position used to count as a fresh "symbol" and ate an entry slot, and
escalation can fire on every 30s fleet tick. Reflection is a daily
bookkeeping pass. Both still count in full toward MAX_DAILY_LLM_SPEND_USD
through `sum_cost_since`, because dollars are dollars."""


@dataclass
class LedgerEntry:
    id: str = field(default_factory=lambda: f"llm-{uuid.uuid4().hex[:12]}")
    agent_decision_id: str | None = None
    user_id: str | None = None
    council_run_id: str | None = None
    """Correlates every LLM call in one council pass, written BEFORE the
    matching ``agent_decisions`` row exists (that row's id isn't assigned
    until strictly after every LLM call in the pass has completed — see
    ``trading_agents.runtime.run_council``). ``agent_decision_id`` above
    starts NULL for a live call and gets backfilled afterwards via
    ``CostLedger.backfill_decision_id`` once the real decision id exists."""
    model: str = ""
    role: str = "unknown"
    """Role of the call — router / technical / fundamental / macro /
    selector / drafter / reflection / unknown."""
    input_tokens: int = 0
    output_tokens: int = 0
    cache_read_tokens: int = 0
    cache_creation_tokens: int = 0
    cost_usd: float = 0.0
    is_mock: bool = False
    called_at: datetime = field(default_factory=lambda: datetime.now(UTC))


@runtime_checkable
class CostLedger(Protocol):
    async def record(self, entry: LedgerEntry) -> LedgerEntry: ...
    async def sum_cost_since(
        self, since: timedelta, *, exclude_mock: bool = True
    ) -> tuple[float, int]:
        """Returns (total_usd, call_count)."""

    async def count_runs_since(
        self, since: timedelta, *, exclude_mock: bool = True
    ) -> int:
        """Distinct ``council_run_id``s that reached a real LLM call.

        The unit a per-DAY budget is actually spent in. ``sum_cost_since``
        counts CALLS (one pass is 3-5 of them) and dollars; neither answers
        "how many symbols have we paid to debate today", which is the
        number an operator reasons about and the one
        ``MAX_LLM_SYMBOLS_PER_DAY`` caps.

        One council pass runs exactly one symbol, so distinct runs is the
        paid-symbol count — and a symbol debated twice correctly counts
        twice, because it was paid for twice.
        """

    async def all(self) -> list[LedgerEntry]:
        """Debug / testing only."""

    async def backfill_decision_id(
        self, *, council_run_id: str, decision_id: str
    ) -> None:
        """Attach ``decision_id`` to every row sharing ``council_run_id``.

        Called once per council pass, right after the decision row is
        recorded — every LLM call in that pass wrote with
        ``agent_decision_id=None`` and ``council_run_id`` set (the decision
        didn't exist yet). Must never clobber a row some other path already
        attributed. Best-effort: a ledger outage must never take down a
        council run.
        """


class InMemoryCostLedger:
    def __init__(self) -> None:
        self._rows: list[LedgerEntry] = []

    async def record(self, entry: LedgerEntry) -> LedgerEntry:
        self._rows.append(entry)
        return entry

    async def sum_cost_since(
        self, since: timedelta, *, exclude_mock: bool = True
    ) -> tuple[float, int]:
        cutoff = datetime.now(UTC) - since
        rows = [
            r for r in self._rows
            if r.called_at >= cutoff and (not exclude_mock or not r.is_mock)
        ]
        return (round(sum(r.cost_usd for r in rows), 6), len(rows))

    async def count_runs_since(
        self, since: timedelta, *, exclude_mock: bool = True
    ) -> int:
        cutoff = datetime.now(UTC) - since
        return len({
            r.council_run_id for r in self._rows
            if r.called_at >= cutoff
            and r.council_run_id
            and r.role not in NON_ENTRY_ROLES
            and (not exclude_mock or not r.is_mock)
        })

    async def all(self) -> list[LedgerEntry]:
        return list(self._rows)

    async def backfill_decision_id(
        self, *, council_run_id: str, decision_id: str
    ) -> None:
        # Same NULL-guard as the Postgres impl (``AND agent_decision_id IS
        # NULL``): a row some other path already attributed must not be
        # clobbered.
        for row in self._rows:
            if row.council_run_id == council_run_id and row.agent_decision_id is None:
                row.agent_decision_id = decision_id


# ─────────────────────────────────────────────────────────────────────
# Role inference from the prompt — same anchor the mock LLM uses
# ─────────────────────────────────────────────────────────────────────


def infer_role_from_system_prompt(system: str) -> str:
    """Cheap role tag for the cost ledger. Matches ``_mock_response``'s
    role anchor so the slicing stays consistent.
    """
    line = system[:160].lower()
    if line.startswith("you are morrow, a read-only trading journal assistant"):
        return "chat"
    if line.startswith("you are an event veto"):
        return "event_veto"
    if line.startswith("you run an autonomous paper trading desk"):
        return "desk"
    if "you are the router" in line:
        return "router"
    if "you are the technical analyst" in line:
        return "technical"
    if "you are the fundamental analyst" in line:
        return "fundamental"
    if "you are the macro analyst" in line:
        return "macro"
    # NOTE: "strategy selector" is retained only so historical ledger rows
    # written before the Selector became deterministic still resolve to a
    # role. No live call produces it any more.
    if "you are the strategy selector" in line:
        return "selector"
    if "you are the proposal drafter" in line:
        return "drafter"
    if "you are the reflection agent" in line:
        return "reflection"
    if "you are the options bull agent" in line:
        return "options_bull"
    if "you are the options bear agent" in line:
        return "options_bear"
    if "you are the options escalation agent" in line:
        return "options_escalation"
    return "unknown"


# ─────────────────────────────────────────────────────────────────────
# Factory
# ─────────────────────────────────────────────────────────────────────


_cost_ledger: CostLedger | None = None


def get_cost_ledger() -> CostLedger:
    """Process singleton. Postgres-backed when ``USE_POSTGRES`` is set.

    Falls back to the in-memory ledger if the Postgres impl can't be
    constructed (no DATABASE_URL, driver missing). That degrades cost
    *reporting*, which is recoverable; refusing to build a ledger would
    take down every council run, which is not.
    """
    import logging

    global _cost_ledger
    if _cost_ledger is None:
        if env_flag("USE_POSTGRES"):
            try:
                from trading_agents.memory.cost_ledger_postgres import (
                    PostgresCostLedger,
                )

                _cost_ledger = PostgresCostLedger()
                return _cost_ledger
            except Exception:
                logging.getLogger("agents.cost").exception(
                    "PostgresCostLedger unavailable — falling back to "
                    "InMemoryCostLedger. Costs won't persist."
                )
        _cost_ledger = InMemoryCostLedger()
    return _cost_ledger


def reset_cost_ledger_for_tests() -> None:
    global _cost_ledger
    _cost_ledger = None
