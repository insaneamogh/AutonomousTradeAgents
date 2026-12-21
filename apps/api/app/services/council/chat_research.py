"""Read-only, account-scoped research. No model output or scoring can create an order."""

from __future__ import annotations

import math
import re
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from statistics import fmean

from pydantic import BaseModel

from app.services.council.account import council_account
from app.services.council.store import get_store
from app.services.orders.chat_actions import option_debit
from app.services.watchlist.watchlist_store import get_watchlist_store
from engine.risk.markets import broker_for_symbol


class Card(BaseModel):
    symbol: str
    title: str
    detail: str
    prompt: str | None = None


_OPTION_CAP = re.compile(
    r"(?:find |show )?(?:puts?|calls?|options?) (?:under|up to) \$(\d{1,9}(?:\.\d{1,2})?)"
)


def intent(question: str) -> tuple[str, str] | None:
    q = question.strip().lower().rstrip(".!?")
    if _OPTION_CAP.fullmatch(q):
        return "options", q
    if re.search(r"\b(?:options?|puts?|calls?)\b", q) and re.search(
        r"\b(?:buy|find|suggest|take|trade|show|recommend)\b", q
    ):
        return "options", q
    if re.search(r"\b(?:bearish|berish|short positions?|short candidates)\b", q):
        return "short", q
    if re.search(r"\blong[ -]term\b", q) and re.search(r"stocks?|recommend|ideas?|candidates?", q):
        return "long", q
    if re.search(
        r"\b(?:find|show|suggest|recommend|best|good|what|which)\b.*\b(?:trades|trade ideas|setups)\b",
        q,
    ):
        return "today", q
    match = re.search(
        r"\b(?:analysis (?:of|for|on)|analy[sz]e|research) \$?([a-z][a-z .-]{0,38})$", q
    )
    return ("analysis", match[1]) if match else None


async def pending_cards(uid: str, kind: str, q: str, cap: Decimal | None = None) -> list[Card]:
    cards = []
    now = datetime.now(UTC)
    for p in await get_store().list_pending(uid):
        if broker_for_symbol(p.symbol) != "alpaca" or (p.expires_at and p.expires_at <= now):
            continue
        if kind == "options":
            debit = option_debit(p)
            if (
                not debit
                or (cap is not None and debit > cap)
                or (re.search(r"\bputs?\b", q) and p.contract_type != "put")
            ):
                continue
            if re.search(r"\bcalls?\b", q) and p.contract_type != "call":
                continue
            cards.append(
                Card(
                    symbol=p.symbol,
                    title=f"Pending · {p.qty} × {p.occ_symbol}",
                    detail=f"Limit ${p.limit_price:.2f} · Up to ${debit:.2f} premium before fees. The entire premium is at risk.",
                    prompt=f"Review contract {p.occ_symbol} up to ${debit:.2f}",
                )
            )
        elif not p.is_option and not p.occ_symbol and (kind != "short" or p.opens_short):
            cards.append(
                Card(
                    symbol=p.symbol,
                    title=f"Pending · {'Short' if p.opens_short else p.side} {p.qty}",
                    detail=f"Estimated ${p.estimated_notional:,.2f} · {p.rationale[:180]}",
                    prompt=f"Approve {p.symbol}",
                )
            )
        if len(cards) == 3:
            break
    return cards


async def research(uid: str, kind: str, q: str) -> tuple[str, list[Card]]:
    if kind == "options":
        cap = _OPTION_CAP.fullmatch(q)
        if re.search(r"\b(?:and|then)\b.*\b(?:sell|buy|short|close|exit|approve|decline)\b", q):
            return "Please review one trade at a time. No actions were taken.", []
        if cap or not re.search(r"\d|drawdown|risk|stop", q):
            return await _options(uid, q, Decimal(cap[1]) if cap else None)
        return (
            "What maximum total premium in dollars can you lose before fees? "
            "A 5% drawdown on $100 would mean $5 if you mean the trade budget. "
            "I cannot guarantee a drawdown or stop price. Ask for “puts under $5” to screen pending limit proposals.",
            [],
        )
    pending = await pending_cards(uid, kind, q) if kind in ("today", "short") else []
    if kind == "analysis":
        from app.routers.strategies import _research_ticker

        symbols = [await _research_ticker(q)]
    else:
        rows = await get_watchlist_store().list_items(uid)
        symbols = sorted(
            {r.symbol for r in rows if r.active and broker_for_symbol(r.symbol) == "alpaca"}
        )
    if not symbols:
        return "No US symbols to screen. Add a stock in Settings → Watchlist.", pending

    async with council_account(uid, broker="alpaca") as (provider, _):
        account = getattr(provider, "execution_account", None)
        if not account or not account.get("is_paper") or not account.get("account_number"):
            return "Connect a verified Alpaca paper account to run a study.", []
        days = 400 if kind in ("long", "analysis") else 90
        bars = provider.bars
        if len(symbols) > 1:
            # Each broker context starts with a new cache. An incomplete batch
            # must not fan out into hundreds of single-symbol HTTP retries.
            loaded = await bars.prefetch_daily_bars(symbols, lookback_days=days)
            if loaded != len(symbols):
                return "Alpaca returned an incomplete batch. Try the watchlist scan again.", pending
        histories = {s: await bars.daily_bars(s, lookback_days=days) for s in symbols}
    return summarize(kind, histories, pending)


async def _options(uid: str, q: str, cap: Decimal | None) -> tuple[str, list[Card]]:
    pending = await pending_cards(uid, "options", q, cap)
    if not pending:
        return (
            "No pending buy-to-open limit proposal matches. Check the options watchlist in Settings. No order was created.",
            [],
        )
    return (
        "These pending proposals are available for review. Check the exact contract and premium before confirming.",
        pending,
    )


def summarize(kind, histories, pending):
    as_of = max((rows[-1].day for rows in histories.values() if rows), default=None)
    if not as_of or as_of < datetime.now(UTC).date() - timedelta(days=5):
        return "Recent daily prices are unavailable. No new ranking was generated.", pending
    ranked = []
    for symbol, rows in histories.items():
        if len(rows) < (253 if kind == "long" else 21) or rows[-1].day != as_of:
            continue
        closes = [float(row.close) for row in rows]
        if not all(math.isfinite(v) and v > 0 for v in closes):
            continue
        price = closes[-1]
        ma = 200 if kind == "long" else 20
        period = 252 if kind == "long" else 20
        average = fmean(closes[-ma:])
        gain = 100 * (price / closes[-1 - period] - 1)
        daily = 100 * (price / closes[-2] - 1)
        if kind == "short" and not (daily < 0 and gain < 0 and price < average):
            continue
        if kind in ("long", "today") and not (gain > 0 and price > average):
            continue
        high = max(closes[-period:])
        detail = (
            f"Close ${price:,.2f} ({daily:+.2f}%) · {ma}-session average ${average:,.2f}. "
            f"{100 * (price / high - 1):+.2f}% from the {period}-session high."
        )
        ranked.append(
            (
                gain,
                Card(
                    symbol=symbol,
                    title=f"{period}-session return {gain:+.2f}%",
                    detail=detail,
                    prompt=None if kind == "analysis" else f"Analyze {symbol}",
                ),
            )
        )
    ranked.sort(key=lambda r: r[0], reverse=kind != "short")
    if kind == "analysis":
        if not ranked:
            return "Not enough recent price history to calculate this trend.", []
        note = "Positive" if ranked[0][0] > 0 else "Flat or negative"
        explanation = f"{note} momentum over the last 20 sessions. Price history alone cannot establish fair value."
    elif kind == "short":
        explanation = "Weakest 20-session returns with a negative last session and close below the 20-session average. Borrow availability still needs checking."
    elif kind == "long":
        explanation = "Highest positive 252-session returns above the 200-session average. This is a momentum screen. Check fundamentals and valuation before considering a long-term holding."
    else:
        explanation = "Highest positive 20-session returns above the 20-session average."
    text = f"Alpaca daily closes through {as_of} · {explanation}"
    if kind != "analysis":
        text += " Only pending proposals can be approved here. No order was submitted."
    if not ranked:
        text += " No eligible watchlist matches."
    return text, pending + [card for _, card in ranked[:3]]
