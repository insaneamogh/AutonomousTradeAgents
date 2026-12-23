"""Remembers what the desk's model was shown and keeps its scorecard up to date.

Reads and writes the database only: no order, no model. A failure here is logged by the
desk and never stops a trade or an exit.
"""

from __future__ import annotations

import json
import uuid
from collections.abc import Mapping, Sequence
from datetime import date, datetime
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from app.services.platform.trading_mode import get_setting_store
from engine.db.models import DeskSetup
from trading_agents.desk import data, scorecard
from trading_agents.desk.opportunities import KINDS, Opportunity

_NY = ZoneInfo("America/New_York")


def score_key(user_id: str) -> str:
    return f"desk.score.{user_id}"


async def saved(user_id: str) -> dict[str, Any] | None:
    row = await get_setting_store().get(score_key(user_id))
    return json.loads(row.value) if row else None


async def remember(
    session_factory: Any, user_id: str, *, shown: Sequence[Opportunity], picked: set[str],
    bars: Mapping[str, Sequence[Any]], prices: Mapping[str, float], now: datetime,
) -> None:
    """One row a setup a day. Taking it later the same day turns the row into a pick at
    that later price."""
    today = now.astimezone(_NY).date()

    def finished(symbol: str) -> Any:
        return next((b for b in reversed(bars.get(symbol) or []) if b.day < today), None)

    spy = finished("SPY")
    rows = []
    for o in shown:
        ref = finished(o.symbol)
        if spy is None or ref is None or ref.day != spy.day:
            continue
        rows.append({
            "id": uuid.uuid4(), "user_id": uuid.UUID(user_id), "day": today, "setup_id": o.id,
            "kind": o.kind, "symbol": o.symbol, "picked": o.id in picked,
            "price": prices.get(o.symbol) or ref.close, "spy_price": prices.get("SPY") or spy.close,
            "ref_day": ref.day, "ref_close": ref.close, "spy_ref_close": spy.close, "asked_at": now,
        })
    async with session_factory() as session:
        for row in rows:
            add = insert(DeskSetup).values(**row)
            if row["picked"]:
                add = add.on_conflict_do_update(
                    constraint="uq_desk_setups_user_day_setup", where=DeskSetup.picked.is_(False),
                    set_={k: row[k] for k in ("picked", "price", "spy_price", "asked_at")})
            else:
                add = add.on_conflict_do_nothing(constraint="uq_desk_setups_user_day_setup")
            await session.execute(add)
        await session.commit()


def _real(
    decisions: Sequence[Any], positions: Mapping[str, Any], setups: Sequence[DeskSetup],
    spy: Sequence[Any], spy_now: float,
) -> list[scorecard.Money]:
    asked = {(s.symbol, s.day): s for s in setups if s.picked}
    closes = {b.day: b.close for b in spy}
    out = []
    for d in decisions:
        proposal = d.proposal or {}
        is_option = bool(proposal.get("isOption", proposal.get("is_option")))
        opened = d.triggered_at.astimezone(_NY).date()
        s = asked.get((d.symbol, opened))
        start = (scorecard.adjusted(s.spy_price, s.ref_day, s.spy_ref_close, spy) if s else None) or closes.get(opened)
        if d.closed_at is not None:
            pnl, end = d.realized_pnl, closes.get(d.closed_at.astimezone(_NY).date(), spy_now)
        else:
            held = positions.get(str((is_option and proposal.get("occSymbol")) or d.symbol).upper())
            pnl, end = held.unrealized_pl if held else None, spy_now
        if pnl is None or not start:
            continue
        rules = KINDS.get((d.selected_strategy or "").removeprefix("desk_"))
        multiplier = int(proposal.get("multiplier") or 1) if is_option else 1
        out.append(scorecard.Money(
            float(pnl), float(d.fill_avg_price) * d.fill_qty * multiplier,
            is_option or rules is None or rules.direction == "long", start, end))
    return out


async def update(
    session_factory: Any, user_id: str, *, decisions: Sequence[Any], positions: Mapping[str, Any],
    bars: Mapping[str, Sequence[Any]], spy_now: float, today: date, late: bool, now: datetime,
) -> dict[str, Any] | None:
    """Twice a session: on the first look, then again with the day's closing prices."""
    part = f"{today}:{'close' if late else 'open'}"
    before = await saved(user_id)
    if before and before.get("part") == part:
        return None
    async with session_factory() as session:
        rows = (await session.execute(select(DeskSetup).where(
            DeskSetup.user_id == uuid.UUID(user_id)).order_by(DeskSetup.asked_at))).scalars().all()
    if not rows:
        return None
    gone = sorted({r.symbol for r in rows} - bars.keys())
    if gone:  # left the list of most traded stocks since
        bars = {**await data.daily_bars(gone, today), **bars}
    setups = [scorecard.Setup(r.day, r.symbol, r.kind, r.picked, r.price, r.spy_price,
                              r.ref_day, r.ref_close, r.spy_ref_close) for r in rows]
    result = scorecard.score(setups, bars)
    body = {**result, "since": result["since"].isoformat(), "part": part, "at": now.isoformat(),
            "money": scorecard.money(_real(decisions, positions, rows, bars["SPY"], spy_now))}
    await get_setting_store().set(score_key(user_id), json.dumps(body), changed_by="desk")
    return body
