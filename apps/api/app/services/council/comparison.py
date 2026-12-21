"""Reprice recorded paper decisions, never trade or run a model.

The ledgers below are signal experiments. They do not assume a risk veto
would have filled or infer unobserved reviews on Quant-only proposals.
"""
from __future__ import annotations

from bisect import bisect_right
from collections import defaultdict
from dataclasses import dataclass
from datetime import date
from math import isfinite
from statistics import mean
from zoneinfo import ZoneInfo

from engine.features.technicals import DailyBar

NY = ZoneInfo("America/New_York")
MIN_SAMPLE = 20


def recorded_review(info: dict) -> dict:
    """Use the final panel outcome, never count an interrupted review as a vote."""
    entry = info.get("entry_review")
    if not isinstance(entry, dict):
        return info.get("hybrid_review") or {}
    status = entry.get("status")
    if status not in ("approved", "rejected"):
        return {}
    return {
        "status": "completed", "trigger": "entry_review", "model": "Full council",
        "verdict": "AGREE" if status == "approved" else "HOLD",
    }


@dataclass(frozen=True)
class Window:
    start: int
    sign: int
    agree: bool
    model: str
    strategy: str
    regime: str
    trigger: str
    cost: float | None

    @property
    def end(self) -> int:
        return self.start + 4


def _curve(rows, periods, sessions, fee, slip):
    """Reinvest on the next signal. Charge both legs on traded notional."""
    balance = peak = 1.0
    drawdown = fees = slippage = 0.0
    invested = trades = 0
    for start, end, sign in periods:
        if balance <= 0:
            break
        entry = rows[start].open
        principal = balance
        trades += 1
        for i in range(start, end + 1):
            invested += 1
            ratio = rows[i].close / entry
            legs = (1 if i == start else 0) + (ratio if i == end else 0)
            fees += principal * fee * legs
            slippage += principal * slip * legs
            costs = (fee + slip) * (1 + (ratio if i == end else 0))
            balance = principal * max(0, 1 + sign * (ratio - 1) - costs)
            peak = max(peak, balance)
            drawdown = max(drawdown, 1 - balance / peak)
            if balance == 0:
                break
    return dict(
        trades=trades, netPct=(balance - 1) * 100, drawdownPct=drawdown * 100,
        exposurePct=invested / sessions * 100, feesPct=fees * 100, slippagePct=slippage * 100,
    )


def _outcome(rows, w, fee, slip):
    return _curve(rows, [(w.start, w.end, w.sign)], 5, fee, slip)["netPct"]


def _groups(rows, windows, key, fee, slip):
    groups = defaultdict(list)
    for w in windows:
        groups[key(w)].append(w)
    results = []
    for label, group in sorted(groups.items(), key=lambda item: (-len(item[1]), item[0])):
        outcomes = [_outcome(rows, w, fee, slip) for w in group]
        hybrid = [v if w.agree else 0 for w, v in zip(group, outcomes, strict=True)]
        costs = [w.cost for w in group if w.cost is not None]
        results.append(dict(
            label=label, sample=len(group), limited=len(group) < MIN_SAMPLE,
            holds=sum(not w.agree for w in group),
            quantMeanPct=mean(outcomes), hybridMeanPct=mean(hybrid),
            reviewDeltaPp=mean(hybrid) - mean(outcomes),
            recordedCostUsd=sum(costs) if costs else None, pricedReviews=len(costs),
        ))
    return results


def compare(symbol, rows: list[DailyBar], benchmark, decisions, account, today: date,
            *, fee_bps=1.0, slippage_bps=5.0):
    """Use only completed, same-account reviews with matching benchmark sessions."""
    if any(not isfinite(v) or not 0 <= v <= 100 for v in (fee_bps, slippage_bps)):
        raise ValueError("Invalid simulation costs")
    fee, slip = fee_bps / 10000, slippage_bps / 10000
    report = dict(
        status="no_pairs", pairs=0, pending=0, overlapping=0, unmatched=0,
        minSample=MIN_SAMPLE, limited=True, feeBps=fee_bps, slippageBps=slippage_bps,
        portfolios={}, byModel=[], byTrigger=[], byStrategyRegime=[], byRiskRule=[],
        method=("Single-symbol reviewed signals before risk checks. Earliest non-overlapping "
                "next open through fifth close, full allocation, cash on Hybrid holds. "
                "SPY held continuously over the same dates. Daily closing drawdown. "
                "Excludes dividends, financing, borrow and model costs."),
    )
    spy = sorted((b for b in benchmark if b.day < today), key=lambda b: b.day)
    spy_dates = [b.day for b in spy]
    if (not spy or len(set(spy_dates)) != len(spy) or any(
        not (isfinite(b.open) and b.open > 0 and isfinite(b.close) and b.close > 0)
        for b in spy
    )):
        return {**report, "status": "benchmark_unavailable"}
    dates = [b.day for b in rows]
    windows: list[Window] = []
    vetoes = defaultdict(list)
    for d in sorted(decisions, key=lambda d: d.triggered_at):
        info = d.reasoning or {}
        if (d.symbol != symbol or info.get("execution_account") != account
                or info.get("feature_source") != "alpaca"
                or info.get("selected_direction") not in {"long", "short"}):
            continue
        day = d.triggered_at.astimezone(NY).date()
        if not dates or day < max(dates[0], spy_dates[0]):
            continue
        review = recorded_review(info)
        reviewed = review.get("status") == "completed" and review.get("verdict") in ("AGREE", "HOLD")
        veto = info.get("risk_veto_rule")
        if not (reviewed or veto):
            continue
        i = bisect_right(dates, day)
        j = bisect_right(spy_dates, day)
        if i + 4 >= len(rows) or j + 4 >= len(spy):
            report["pending"] += int(reviewed)
            continue
        if dates[i:i+5] != spy_dates[j:j+5]:
            report["unmatched"] += int(reviewed)
            continue
        technicals = (info.get("feature_snapshot") or {}).get("technicals") or {}
        cost = getattr(d, "model_cost", None)
        w = Window(
            start=i, sign=1 if info["selected_direction"] == "long" else -1,
            agree=review.get("verdict") == "AGREE", model=review.get("model") or "Unrecorded",
            strategy=getattr(d, "selected_strategy", None) or "Unknown",
            regime=technicals.get("trend_regime") or getattr(d, "regime", None) or "Unknown",
            trigger=review.get("trigger") or "Unknown",
            cost=float(cost) if cost is not None else (0 if review.get("cached") else None),
        )
        if veto:
            vetoes[veto].append(_outcome(rows, w, fee, slip))
        if not reviewed:
            continue
        if windows and i <= windows[-1].end:
            report["overlapping"] += 1
            continue
        windows.append(w)
    for rule, values in sorted(vetoes.items()):
        report["byRiskRule"].append(dict(
            label=rule, sample=len(values), limited=len(values) < MIN_SAMPLE,
            lossesAvoided=sum(v < 0 for v in values), gainsMissed=sum(v > 0 for v in values),
            meanBlockedPct=mean(values),
        ))
    if not windows:
        return report
    first, last = windows[0].start, windows[-1].end
    start, end = spy_dates.index(dates[first]), spy_dates.index(dates[last])
    sessions = end - start + 1
    quant = [(w.start, w.end, w.sign) for w in windows]
    hybrid = [(w.start, w.end, w.sign) for w in windows if w.agree]
    report.update(
        status="ready", pairs=len(windows), limited=len(windows) < MIN_SAMPLE,
        start=dates[first], end=dates[last], sessions=sessions,
        portfolios=dict(
            Quant=_curve(rows, quant, sessions, fee, slip),
            Hybrid=_curve(rows, hybrid, sessions, fee, slip),
            SPY=_curve(spy, [(start, end, 1)], sessions, fee, slip),
        ),
        byModel=_groups(rows, windows, lambda w: w.model, fee, slip),
        byTrigger=_groups(rows, windows, lambda w: w.trigger, fee, slip),
        byStrategyRegime=_groups(rows, windows, lambda w: f"{w.strategy} · {w.regime}", fee, slip),
    )
    return report
