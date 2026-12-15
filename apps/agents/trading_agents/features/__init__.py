"""Feature providers.

Per PLAN.md §5.3: agents do NOT fetch raw data. They consume a pre-computed
feature dict. Real computation lives engine-side (``engine.features``);
this module only resolves WHICH provider a run uses:

  - Alpaca data keys present → ``RealFeatureProvider`` (IEX bars → real
    technicals, FRED macro, fundamentals only when a real source is wired).
  - No keys → synthetic (dev/CI), unless ``AGENTS_REQUIRE_REAL_DATA=1``
    turns that fallback into a hard failure — production must never
    silently trade on hash-generated features again.
"""

from __future__ import annotations

import logging
from collections.abc import Awaitable, Callable
from typing import Any

from engine.env import env_flag
from trading_agents.features.synthetic import synthetic_features
from trading_agents.mode import council_mode, hosted

logger = logging.getLogger("agents.features")

FeatureProvider = Callable[..., Any]


class FeatureDataUnavailableError(RuntimeError):
    """A run requires broker market data, and no provider could be configured."""


def resolve_feature_provider(
    *,
    equity_resolver: Callable[..., Awaitable[float | None]] | None = None,
    kite_client_factory: Any = None,
    alpaca_data_client: Any = None,
    execution_account: dict[str, Any] | None = None,
) -> FeatureProvider:
    """The provider production entry points (daily cron, /agent/run) use.
    ``kite_client_factory`` lets NSE/NFO symbols read Kite bars."""
    from engine.features import feature_provider_from_env

    provider = feature_provider_from_env(
        equity_resolver=equity_resolver,
        kite_client_factory=kite_client_factory,
        alpaca_data_client=alpaca_data_client,
        execution_account=execution_account,
    )
    if provider is not None:
        logger.info("features: REAL provider active (Alpaca bars%s)",
                    " + FRED" if provider.fred_api_key else ", no FRED key")
        return provider

    if (
        execution_account is not None
        or env_flag("AGENTS_REQUIRE_REAL_DATA")
        or hosted()
        or council_mode() != "demo"
    ):
        raise FeatureDataUnavailableError(
            "Alpaca market data is unavailable. Connect an eligible Alpaca account "
            "or configure the shared Alpaca market-data credentials."
        )
    logger.warning(
        "features: SYNTHETIC provider active (no Alpaca data keys). "
        "Dev/CI only — decisions mean nothing against real markets."
    )
    return synthetic_features


__all__ = ["FeatureProvider", "resolve_feature_provider", "synthetic_features"]
