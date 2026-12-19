"""Descriptive statistics over one account's filled, closed paper decisions."""

from collections import defaultdict
from datetime import timedelta
from decimal import Decimal
from itertools import groupby
from statistics import fmean

Row = dict


def _stats(label: str, rows: list[Row]) -> dict:
    # Close-time order. Net simultaneous closes to avoid artificial drawdowns
    # from an arbitrary ordering of records stamped by the same broker sync.
    balance = high = drawdown = Decimal(0)
    for _, batch in groupby(rows, key=lambda r: r["closed_at"]):
        balance += sum(Decimal(str(r["pnl"])) for r in batch)
        high = max(high, balance)
        drawdown = max(drawdown, high - balance)
    wins = sum(r["pnl"] > 0 for r in rows)
    returns = [float(r["pnl"]) / float(r["notional"]) for r in rows if (r.get("notional") or 0) > 0]
    return {
        "label": label,
        "trades": len(rows),
        "wins": wins,
        "winRate": wins / len(rows),
        "pnl": float(balance),
        "expectancy": float(balance / len(rows)),
        "drawdown": float(drawdown),
        "avgReturn": fmean(returns) if returns else None,
    }


def _entry_labels(row: Row):
    yield "Side · " + (row["side"] or "Unknown")
    if row.get("regime"):
        yield "Regime · " + row["regime"].replace("_", " ")
    fit = row.get("confidence")
    if fit is not None:
        band = "under 60%" if fit < 0.6 else "60% to <80%" if fit < 0.8 else "80% and above"
        yield "Strategy fit · " + band
    score = row.get("technical_score")
    if score is not None:
        band = "under 40" if score < 40 else "40 to <60" if score < 60 else "60 and above"
        yield "Technical score · " + band


def _exit_stats(label: str, rows: list[Row]) -> dict:
    # Observed peaks can miss the fill itself. Never report a negative giveback.
    gaps = [
        max(0.0, float(r["peak_pnl"]) - float(r["pnl"]))
        for r in rows
        if r.get("peak_pnl") is not None and r["peak_pnl"] > 0
    ]
    return {
        **_stats(label, rows),
        "observed": len(gaps),
        "giveback": round(sum(gaps), 2) if gaps else None,
    }


def _compare(rows: list[Row]) -> dict:
    """Match oldest entries first within each stratum. Never select on outcome."""
    strata = defaultdict(lambda: ([], []))
    for row in rows:
        if (
            not row.get("entered_at")
            or not row.get("strategy")
            or row["side"] not in ("BUY", "SELL")
        ):
            continue
        if row["model"] not in ("gemini", "rules") or (row.get("notional") or 0) <= 0:
            continue
        key = (row["strategy"], row["side"], row.get("regime"))
        strata[key][int(row["model"] == "rules")].append(row)

    matched = set()
    for reviewed, rules in strata.values():
        for cohort in (reviewed, rules):
            cohort.sort(key=lambda r: (r["entered_at"], r["id"]))
        i = j = 0
        while i < len(reviewed) and j < len(rules):
            gap = reviewed[i]["entered_at"] - rules[j]["entered_at"]
            if abs(gap) <= timedelta(days=30):
                matched.update((reviewed[i]["id"], rules[j]["id"]))
                i += 1
                j += 1
            elif gap.days < 0:
                i += 1
            else:
                j += 1
    pairs = [row for row in rows if row["id"] in matched]
    return {
        "pairs": len(pairs) // 2,
        "gemini": _stats("Gemini", [r for r in pairs if r["model"] == "gemini"]) if pairs else None,
        "deterministic": _stats("Rules", [r for r in pairs if r["model"] == "rules"])
        if pairs
        else None,
    }


def paper_metrics(rows: list[Row]) -> dict:
    closed = sorted(
        (r for r in rows if r.get("closed_at") and r.get("pnl") is not None),
        key=lambda r: (r["closed_at"], r["id"]),
    )
    strategies, entries, exits = defaultdict(list), defaultdict(list), defaultdict(list)
    for row in closed:
        strategies[row.get("strategy") or "Unknown"].append(row)
        for label in _entry_labels(row):
            entries[label].append(row)
        exits[row.get("reason") or "Unknown"].append(row)
    return {
        "strategies": [_stats(k, v) for k, v in sorted(strategies.items())],
        "entries": [_stats(k, v) for k, v in sorted(entries.items())],
        "exits": [_exit_stats(k, v) for k, v in sorted(exits.items())],
        "comparison": _compare(closed),
    }
