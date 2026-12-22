"""Experimental review priority. Scores are neither probabilities nor order permissions."""

from collections import defaultdict
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from math import isfinite
from typing import Any


@dataclass(frozen=True)
class Candidate:
    symbol: str
    strategy: str
    direction: str
    fit: float
    conviction: float
    sector: str = "other"


@dataclass(frozen=True)
class Outcome:
    strategy: str
    direction: str
    return_pct: float


@dataclass(frozen=True)
class Ranked:
    candidate: Candidate
    score: float
    samples: int
    history_adjustment: float
    exposure_penalty: float


def rank_candidates(
    candidates: Iterable[Candidate], outcomes: Iterable[Outcome],
    holdings: Iterable[Mapping[str, Any]], equity: float,
) -> list[Ranked]:
    """Use only outcomes closed before the signal. Keep the incumbent fit tie-break.

    Clip realized returns to +/-10%, shrink toward 20 flat observations,
    then allow at most ten points of directional adjustment on a 100-point
    scale. Charge one point per percent of duplicate or same-sector gross
    exposure, capped at 25. Unclassified names only incur duplicate exposure.
    """
    if not isfinite(equity) or equity <= 0:
        raise ValueError("Positive portfolio equity required")
    samples: dict[tuple[str, str], list[float]] = defaultdict(list)
    for trade in outcomes:
        if isfinite(trade.return_pct):
            samples[trade.strategy, trade.direction].append(max(-10., min(10., trade.return_pct)))

    sectors: dict[str, float] = defaultdict(float)
    names: dict[str, float] = defaultdict(float)
    for h in holdings:
        weight = abs(float(h["market_value"])) / equity
        if not isfinite(weight):
            raise ValueError("Nonfinite holding")
        names[h["symbol"]] += weight
        sector = h.get("sector")
        if sector and sector.lower() not in ("other", "unknown"):
            sectors[sector] += weight

    result = []
    for c in candidates:
        returns = samples[c.strategy, c.direction]
        adjustment = sum(returns) / (20 + len(returns)) / 100
        penalty = min(0.25, max(names[c.symbol], sectors[c.sector]))
        result.append(Ranked(c, c.conviction + adjustment - penalty,
                             len(returns), adjustment, penalty))
    return sorted(result, key=lambda r: (-r.score, -r.candidate.fit, r.candidate.symbol))
