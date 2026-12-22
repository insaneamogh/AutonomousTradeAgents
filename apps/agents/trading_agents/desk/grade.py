"""A letter for one finished trade, from prices only. No model and no opinion.

Three questions, 100 points: did it beat the market over the same days (40),
was the timing good (20), and was the exit handled well (40). A loss kept
inside its planned risk can still earn a C; a lucky win that trailed SPY or gave
most of its gain back does not earn an A.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Literal

OPTION_RISK_PCT = 40.0
"""The desk's stop on an option's premium."""


@dataclass(frozen=True)
class TradeFacts:
    form: str
    return_pct: float
    planned_risk_pct: float
    spy_pct: float | None = None
    """What holding SPY over the same time returned. None for an option."""
    best_pct: float | None = None
    worst_pct: float | None = None
    """The furthest it ran for and against the trade. None when unknown."""
    ended: Literal["sold", "expired", "exercised"] = "sold"


@dataclass(frozen=True)
class Report:
    letter: str
    score: int
    parts: tuple[dict[str, Any], ...]
    lesson: str


def _clip(x: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, x))


def letter(score: float) -> str:
    return next(name for floor, name in ((80, "A"), (65, "B"), (50, "C"), (35, "D"), (-1, "F")) if score >= floor)


def grade(t: TradeFacts) -> Report:
    risk = max(t.planned_risk_pct, 0.1)
    best = max(t.best_pct, t.return_pct, 0.0) if t.best_pct is not None else None
    worst = min(t.worst_pct, t.return_pct, 0.0) if t.worst_pct is not None else None
    extra = t.return_pct - (t.spy_pct or 0.0)

    parts = [("Against SPY" if t.spy_pct is not None else "Result", 20 + 20 * _clip(extra / risk, -1, 1), 40)]
    if best is not None and worst is not None:
        parts.append(("Timing", 20 * best / (best - worst) if best > worst else 10.0, 20))
    if t.ended != "sold":
        kept = 0.0
    elif t.return_pct > 0:
        kept = _clip(t.return_pct / best, 0, 1) if best else 0.75
    else:
        overrun = _clip((-t.return_pct - risk) / risk, 0, 1)
        gave_back = _clip(best / (2 * risk), 0, 1) if best else 0.0
        kept = 1 - max(overrun, gave_back)
    parts.append(("Exit", 40 * kept, 40))
    score = round(100 * sum(p for _, p, _ in parts) / sum(m for _, _, m in parts))
    return Report(
        letter(score), score,
        tuple({"name": n, "points": round(p), "outOf": m} for n, p, m in parts),
        _lesson(t, risk, best, extra),
    )


def _lesson(t: TradeFacts, risk: float, best: float | None, extra: float) -> str:
    if t.ended == "expired":
        return "Expired worthless. It should have been sold while it still had value."
    if t.ended == "exercised":
        return "Never sold. At expiry it turned into 100 shares a contract."
    if abs(t.return_pct) < 0.05 * risk and (best is None or best < 0.15 * risk):
        return "Closed before it had time to work."
    if t.return_pct <= -1.25 * risk:
        return f"Lost {-t.return_pct:.0f}%, more than the {risk:.0f}% planned."
    if best is not None and best >= 0.5 * risk and t.return_pct < 0.35 * best:
        return f"Was up {best:.1f}% and ended at {t.return_pct:+.1f}%. The gain was not protected."
    if t.return_pct > 0 and t.spy_pct is not None and extra < 0:
        return f"Made {t.return_pct:.1f}%, but SPY did better over the same days."
    if t.return_pct > 0:
        if t.spy_pct is None:
            return "Sold at a profit."
        return "Beat SPY and kept most of its gain." if not best or t.return_pct >= 0.6 * best \
            else f"Beat SPY, but kept only {t.return_pct:.1f}% of a {best:.1f}% gain."
    if best is not None and best < 0.15 * risk:
        return "Never worked. It went against the trade from the start."
    return "A normal loss, kept inside the plan."
