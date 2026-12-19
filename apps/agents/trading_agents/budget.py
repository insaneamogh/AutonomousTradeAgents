"""Reserve estimated spend before transport. A timeout retains the reservation."""

from __future__ import annotations

import json
import os
import uuid
from collections.abc import Awaitable, Callable
from contextvars import ContextVar
from datetime import UTC, datetime
from decimal import Decimal, InvalidOperation
from functools import wraps
from typing import Any, cast

from engine.env import env_flag
from trading_agents.cost_ledger import compute_cost_usd, infer_role_from_system_prompt
from trading_agents.mode import council_mode, daily_call_cap, daily_limit

_current: ContextVar[dict[str, Any] | None] = ContextVar("model_call", default=None)


class BudgetBlocked(RuntimeError):
    pass


def metered[Call: Callable[..., Awaitable[Any]]](fn: Call) -> Call:
    @wraps(fn)
    async def call(self: Any, *args: Any, **kwargs: Any) -> Any:
        mode = council_mode()
        if mode == "quant" or not daily_limit():
            raise BudgetBlocked("Model requests disabled")
        if mode == "demo":
            return await fn(self, *args, **kwargs)
        if self.mock or not env_flag("USE_POSTGRES"):
            raise BudgetBlocked("A real provider and persistent budget ledger are required")
        token = _current.set(
            {
                "role": infer_role_from_system_prompt(kwargs["system"]),
                "user_id": kwargs.get("user_id"),
                "council_run_id": kwargs.get("council_run_id"),
            }
        )
        try:
            return await fn(self, *args, **kwargs)
        finally:
            _current.reset(token)

    return cast(Call, call)


async def reserve(model: str, payload: Any, max_tokens: int) -> None:
    ctx = _current.get()
    if ctx is None:
        return
    from sqlalchemy import func, select, text

    from engine.db import async_session_factory
    from engine.db.models import LlmCall
    from trading_agents.memory.cost_ledger_postgres import _maybe_uuid

    size = len(json.dumps(payload, default=str).encode()) + 512
    estimate = Decimal(
        str(
            compute_cost_usd(
                model=model,
                input_tokens=size,
                output_tokens=max_tokens,
                cache_creation_tokens=size,
            )
        )
    )
    if not estimate.is_finite() or estimate <= 0:
        raise BudgetBlocked("Cannot estimate model cost")
    async with async_session_factory()() as session:
        # Serialize admission across all workers without holding a lock during network I/O.
        await session.execute(text("SELECT pg_advisory_xact_lock(746291032)"))
        now = datetime.now(UTC)
        today = now.replace(hour=0, minute=0, second=0, microsecond=0)
        # Same lock as daily admission, including reservations by other users/workers.
        try:
            monthly = Decimal(os.getenv("MAX_MONTHLY_LLM_SPEND_USD", "20"))
        except InvalidOperation as exc:
            raise BudgetBlocked("Invalid monthly budget") from exc
        if not monthly.is_finite() or monthly <= 0:
            raise BudgetBlocked("Monthly model budget disabled")
        month_cost = await session.scalar(
            select(func.coalesce(func.sum(LlmCall.cost_usd), 0)).where(
                LlmCall.called_at >= today.replace(day=1), LlmCall.is_mock.is_(False)
            )
        )
        if month_cost is None or month_cost + estimate > min(monthly, Decimal(20)):
            raise BudgetBlocked("Monthly model budget reached")
        cap = daily_call_cap(council_mode())
        if cap is not None:
            calls = await session.scalar(
                select(func.count()).select_from(LlmCall).where(
                    LlmCall.called_at >= today,
                    LlmCall.is_mock.is_(False),
                    func.coalesce(LlmCall.role, "") != "rejected",
                )
            )
            if calls is None or calls >= cap:
                raise BudgetBlocked(f"Daily model call cap of {cap} reached")
        spent = await session.scalar(
            select(func.coalesce(func.sum(LlmCall.cost_usd), 0)).where(
                LlmCall.called_at >= today,
                LlmCall.is_mock.is_(False),
            )
        )
        if spent is None or spent + estimate > daily_limit():
            raise BudgetBlocked("Insufficient remaining model budget")
        user = _maybe_uuid(ctx["user_id"])
        allowance = os.getenv("MORROW_USER_DAILY_USD")
        if allowance is not None:
            try:
                limit = Decimal(allowance)
            except InvalidOperation as exc:
                raise BudgetBlocked("Invalid user allowance") from exc
            if not user or not limit.is_finite() or limit <= 0:
                raise BudgetBlocked("No user allowance")
            used = await session.scalar(
                select(func.coalesce(func.sum(LlmCall.cost_usd), 0)).where(
                    LlmCall.user_id == user,
                    LlmCall.is_mock.is_(False),
                    LlmCall.called_at >= today,
                )
            )
            if used is None or used + estimate > limit:
                raise BudgetBlocked("User allowance exhausted")
        key = uuid.uuid4()
        session.add(
            LlmCall(
                id=key,
                model=model,
                cost_usd=estimate,
                called_at=now,
                role=("reserved:" + ctx["role"])[:32],
                user_id=user,
                council_run_id=_maybe_uuid(ctx["council_run_id"]),
            )
        )
        await session.commit()
        ctx["id"] = key


async def send(client: Any, **payload: Any) -> Any:
    await reserve(payload["model"], payload, payload["max_tokens"])
    if _current.get() is not None:
        client = client.with_options(max_retries=0)
    return await client.messages.create(**payload)


async def settle(resp: Any, cost: float) -> bool:
    ctx = _current.get()
    if ctx is None:
        return False
    if cost <= 0:
        return True  # no provider usage reported; retain estimate
    from sqlalchemy import update

    from engine.db import async_session_factory
    from engine.db.models import LlmCall

    async with async_session_factory()() as session:
        await session.execute(
            update(LlmCall)
            .where(LlmCall.id == ctx["id"])
            .values(
                role=ctx["role"],
                input_tokens=resp.input_tokens,
                output_tokens=resp.output_tokens,
                cache_read_tokens=resp.cache_read_tokens,
                cache_creation_tokens=resp.cache_creation_tokens,
                cost_usd=Decimal(str(cost)),
            )
        )
        await session.commit()
    return True


async def rejected() -> None:
    """An explicit pre-generation rejection consumed no tokens."""
    ctx = _current.get()
    if not ctx or "id" not in ctx:
        return
    from sqlalchemy import update

    from engine.db import async_session_factory
    from engine.db.models import LlmCall

    async with async_session_factory()() as session:
        await session.execute(
            update(LlmCall)
            .where(LlmCall.id == ctx["id"])
            .values(
                role="rejected",
                cost_usd=Decimal(0),
            )
        )
        await session.commit()
