"""Resolve the broker and feature provider for a single council account."""

from __future__ import annotations

from contextlib import asynccontextmanager
from math import isfinite
from os import environ

from app.services.broker.broker_use import (
    BrokerUnavailableError,
    get_active_broker_connection,
    resolve_broker,
    with_broker_client,
)
from app.services.platform.trading_mode import trading_mode
from trading_agents.features import resolve_feature_provider
from trading_agents.jobs.daily_cron import _kite_client_factory


@asynccontextmanager
async def council_account(
    user_id: str,
    *,
    broker: str,
    expected_connection_id: str | None = None,
):
    """Use one connection for equity, broker identity, and OAuth market data."""
    # "zerodha" from broker_for_symbol means whichever Indian broker is connected.
    broker = await resolve_broker(user_id, broker)
    is_paper = trading_mode() == "paper" if broker == "alpaca" else None
    conn = await get_active_broker_connection(user_id, broker=broker, is_paper=is_paper)
    if conn is None:
        if expected_connection_id is not None:
            raise BrokerUnavailableError("The scheduled council connection is no longer active.")
        yield resolve_feature_provider(kite_client_factory=_kite_client_factory(user_id)), None
        return

    async with with_broker_client(user_id, broker=broker, is_paper=is_paper) as (client, current):
        if (
            current.id != conn.id
            or current.broker != broker
            or (is_paper is not None and current.is_paper is not is_paper)
            or (expected_connection_id is not None and current.id != expected_connection_id)
        ):
            raise BrokerUnavailableError("The council account changed before the run.")
        try:
            equity = await client.get_account_equity()
            account_number = current.account_number
            account_number_reader = getattr(client, "get_account_number", None)
            verified_number = (
                await account_number_reader() if account_number_reader is not None else account_number
            )
        except Exception as exc:
            raise BrokerUnavailableError("The broker account could not be read.") from exc

        if not isfinite(equity):
            raise BrokerUnavailableError("The broker returned invalid account equity.")
        if expected_connection_id is not None and (equity <= 0 or not verified_number):
            raise BrokerUnavailableError("The scheduled account needs verified identity and positive equity.")
        if account_number and verified_number != account_number:
            raise BrokerUnavailableError("The connected broker account identifier changed.")
        execution_account = {
            "connection_id": str(current.id),
            "broker": current.broker,
            "is_paper": current.is_paper,
            "account_number": verified_number,
        }

        async def resolve_equity(source: str) -> float | None:
            return equity if source == broker else None

        use_shared_data = environ.get("ALPACA_API_KEY", "").strip() and environ.get(
            "ALPACA_SECRET_KEY", ""
        ).strip()
        data_client = None if use_shared_data else getattr(client, "stock_data_client", None)
        provider = resolve_feature_provider(
            equity_resolver=resolve_equity,
            kite_client_factory=_kite_client_factory(user_id),
            alpaca_data_client=data_client,
            execution_account=execution_account,
        )
        if broker == "alpaca" and hasattr(provider, "bind_alpaca_account"):
            provider.bind_alpaca_account(client, shared_data=bool(use_shared_data))
        from engine.env import env_flag
        if (current.is_paper and broker == "alpaca" and env_flag("USE_POSTGRES")
                and env_flag("MORROW_STRATEGY_PAUSES")):
            from app.services.council.research import paper_pauses
            provider.strategy_pauses = await paper_pauses(user_id, execution_account)
        yield provider, data_client
