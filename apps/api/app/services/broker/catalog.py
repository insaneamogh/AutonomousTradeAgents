"""Static description of the brokers the app knows about.

Display/discovery only. ``broker_use.SUPPORTED_BROKERS`` stays the
authoritative list of brokers the backend can actually trade through.
``missing_config`` carries env var NAMES only, never values.
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from typing import Literal

from app.services.broker import alpaca_oauth, zerodha_connect
from app.services.broker.india_connect import CREDENTIAL_FIELDS, CredentialField
from broker.india import india_paper_enabled

AuthKind = Literal["oauth", "request_token", "api_key", "none"]
CatalogStatus = Literal["available", "needs_server_config", "planned"]


@dataclass(frozen=True)
class BrokerCatalogEntry:
    id: str
    name: str
    market: Literal["US", "IN"]
    currency: Literal["USD", "INR"]
    auth: AuthKind
    status: CatalogStatus
    supports_paper: bool
    supports_options: bool
    note: str
    missing_config: tuple[str, ...] = ()
    connect_path: str | None = None
    fields: tuple[CredentialField, ...] = ()


# broker id -> (market, currency); used by the connection response too.
BROKER_MARKETS: dict[str, tuple[str, str]] = {
    "alpaca": ("US", "USD"),
    "zerodha": ("IN", "INR"),
    "groww": ("IN", "INR"),
    "indmoney": ("IN", "INR"),
    "nse_paper": ("IN", "INR"),
}


def market_for(broker: str) -> tuple[str, str]:
    return BROKER_MARKETS.get(broker.lower(), ("US", "USD"))


def _unset(*names: str) -> tuple[str, ...]:
    return tuple(n for n in names if not os.environ.get(n, "").strip())


def build_catalog() -> list[BrokerCatalogEntry]:
    alpaca_ok = alpaca_oauth.is_configured()
    alpaca_missing = (
        () if alpaca_ok
        else ("ALPACA_OAUTH_CLIENT_ID", "ALPACA_OAUTH_CLIENT_SECRET")
    )
    zerodha_ok = zerodha_connect.is_configured()
    zerodha_missing = () if zerodha_ok else _unset("KITE_API_KEY", "KITE_API_SECRET")
    india_paper = india_paper_enabled()
    return [
        BrokerCatalogEntry(
            id="alpaca", name="Alpaca", market="US", currency="USD",
            auth="oauth",
            status="available" if alpaca_ok else "needs_server_config",
            supports_paper=True, supports_options=True,
            note="Connect your own Alpaca paper account. Live trading is disabled.",
            missing_config=alpaca_missing,
            connect_path="/api/v1/broker/connect/alpaca/start",
        ),
        BrokerCatalogEntry(
            id="nse_paper", name="NSE paper", market="IN", currency="INR",
            auth="none", status="available",
            supports_paper=True, supports_options=False,
            note=(
                "Practice with Indian stocks at live NSE prices. No broker, login or real "
                "money. Prices come from a free public feed. You approve every trade"
            ),
            connect_path="/api/v1/broker/connect/nse-paper",
        ),
        BrokerCatalogEntry(
            id="zerodha", name="Zerodha (Kite)", market="IN", currency="INR",
            auth="request_token",
            status="available" if zerodha_ok else "needs_server_config",
            supports_paper=india_paper, supports_options=True,
            note=(
                "Kite session expires daily around 06:00 IST; "
                "API orders need a registered static IP"
            ),
            missing_config=zerodha_missing,
            connect_path="/api/v1/broker/connect/zerodha/start",
        ),
        BrokerCatalogEntry(
            id="groww", name="Groww", market="IN", currency="INR",
            auth="api_key", status="available",
            supports_paper=india_paper, supports_options=False,
            note=(
                "Cash equity only. Needs a Groww Trading API subscription; the "
                "session expires daily around 06:00 IST; API orders need a "
                "registered static IP"
            ),
            connect_path="/api/v1/broker/connect/groww/credentials",
            fields=CREDENTIAL_FIELDS["groww"],
        ),
        BrokerCatalogEntry(
            id="indmoney", name="INDmoney", market="IN", currency="INR",
            auth="api_key", status="available",
            supports_paper=india_paper, supports_options=False,
            note=(
                "Cash equity only. The access token expires daily at 07:00 IST; "
                "API orders need a registered static IP"
            ),
            connect_path="/api/v1/broker/connect/indmoney/credentials",
            fields=CREDENTIAL_FIELDS["indmoney"],
        ),
    ]
