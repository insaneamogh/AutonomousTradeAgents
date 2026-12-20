"""/api/v1/strategies — per-strategy performance + priors view.

GET /api/v1/strategies/performance?windowDays=30
    → StrategiesPerformanceResponse.

Read-only. The mobile Strategies tab calls this. Phase 4 month-1 review
will lean on the same shape to hand-grade the agent's decisions.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query

from app.middleware.auth import AuthedUser, get_current_user, require_real_auth
from app.schemas.strategies import StrategiesPerformanceResponse
from app.services.council.strategies_perf import build_strategies_performance

_authenticated = Depends(get_current_user)
_real_user = Depends(require_real_auth)

router = APIRouter(prefix="/strategies", tags=["strategies"])


@router.get(
    "/performance",
    response_model=StrategiesPerformanceResponse,
    response_model_by_alias=True,
)
async def performance(
    window_days: int = Query(default=30, ge=1, le=365, alias="windowDays"),
    user: AuthedUser = _authenticated,
) -> StrategiesPerformanceResponse:
    return await build_strategies_performance(
        user_id=user.id, window_days=window_days,
    )


async def _research_ticker(query: str) -> str:
    """Resolve a company for read-only studies. Never guess between share classes."""
    import re

    from fastapi import HTTPException

    from app.services.broker.symbol_search import search_symbols

    value = query.strip().upper()
    if not re.fullmatch(r"[A-Z0-9 .&'-]{1,40}", value):
        raise HTTPException(422, "Expected a US ticker or company name")
    ticker = r"[A-Z]{1,6}(?:[.-][A-Z])?"
    hits = await search_symbols(value, limit=25)
    if any(hit.symbol == value for hit in hits) and re.fullmatch(ticker, value):
        return value
    matches = {
        hit.symbol for hit in hits
        if re.fullmatch(ticker, hit.symbol)
        and re.match(re.escape(value) + r"\b", hit.name.upper())
    }
    if len(matches) == 1:
        return matches.pop()
    if matches or not re.fullmatch(ticker, value):
        raise HTTPException(422, "Choose a specific US ticker")
    return value


@router.get("/research/{symbol}")
async def research(
    symbol: str,
    user: AuthedUser = _real_user,
    fee_bps: float = Query(default=1.0, alias="feeBps", ge=0, le=100),
    slippage_bps: float = Query(default=5.0, alias="slippageBps", ge=0, le=100),
):
    """Read-only Alpaca paper study using completed daily bars."""
    import asyncio

    from fastapi import HTTPException

    from app.services.broker.broker_use import BrokerUnavailableError
    from app.services.council.account import council_account
    from app.services.council.research import reviewed_signals, study
    from trading_agents.features import FeatureDataUnavailableError

    symbol = await _research_ticker(symbol)
    try:
        async with council_account(user.id, broker="alpaca") as (provider, _):
            account = getattr(provider, "execution_account", None)
            if not account or not account.get("is_paper") or not account.get("account_number"):
                raise HTTPException(409, "A verified Alpaca paper account is required")
            pauses = getattr(provider, "strategy_pauses", None)
            history = await provider.bars.daily_bars(symbol, lookback_days=1095)
            benchmark = history
            if history and symbol != "SPY":
                try:
                    benchmark = await provider.bars.daily_bars("SPY", lookback_days=1095)
                except Exception:
                    # Keep historical baselines available on a partial feed outage.
                    benchmark = []
    except (BrokerUnavailableError, FeatureDataUnavailableError) as exc:
        raise HTTPException(503, "Alpaca data unavailable") from exc
    if not history:
        raise HTTPException(404, "No daily history available")
    decisions = await reviewed_signals(user.id, account, symbol, min(r.day for r in history))
    try:
        result = await asyncio.to_thread(
            study, symbol, history, decisions, account, benchmark,
            fee_bps=fee_bps, slippage_bps=slippage_bps,
        )
    except ValueError as exc:
        raise HTTPException(502, "Invalid historical data") from exc
    return {**result, "strategyPauses": pauses}
