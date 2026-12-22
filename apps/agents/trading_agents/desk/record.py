"""What the desk's own closed paper trades say, and when to stop a losing kind."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime, timedelta
from statistics import fmean
from typing import Any

JUDGE_AFTER = 20
TRIAL = 5
REST = timedelta(days=28)


@dataclass(frozen=True)
class Closed:
    kind: str
    form: str
    return_pct: float
    at: datetime


def _groups(trades: Iterable[Closed]) -> dict[tuple[str, str], list[Closed]]:
    groups: dict[tuple[str, str], list[Closed]] = defaultdict(list)
    for t in sorted(trades, key=lambda t: t.at):
        groups[t.kind, t.form].append(t)
    return groups


def summary(trades: Iterable[Closed]) -> list[dict[str, Any]]:
    return [
        {"setup": kind, "form": form, "closed": len(rows),
         **({"win_rate_pct": round(100 * sum(r.return_pct > 0 for r in rows) / len(rows)),
             "average_return_pct": round(fmean(r.return_pct for r in rows), 2)}
            if len(rows) >= 10 else {"note": "too few to judge"})}
        for (kind, form), rows in sorted(_groups(trades).items())
    ]


def resting(trades: Iterable[Closed], now: datetime) -> dict[tuple[str, str], datetime]:
    """Options that lost money over their last 20 closes, and until when they
    rest. Afterwards five fresh trades are allowed before judging again.

    Shares never rest: in ten years of tests that missed the recoveries
    (docs/STRATEGY_RESULTS.md). Options were not part of that test."""
    out = {}
    for key, rows in _groups(t for t in trades if t.form != "shares").items():
        window: list[Closed] = []
        until = None
        for row in rows:
            window.append(row)
            if len(window) >= JUDGE_AFTER and fmean(r.return_pct for r in window[-JUDGE_AFTER:]) < 0:
                until = row.at + REST
                window = window[-(JUDGE_AFTER - TRIAL):]
        if until is not None and until > now:
            out[key] = until
    return out
