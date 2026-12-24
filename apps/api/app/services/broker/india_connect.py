"""Connecting Groww and INDmoney, and the one-Indian-broker rule.

Zerodha redirects to a login page (``zerodha_connect``). These two have no
redirect: the owner pastes credentials from the broker's own site. Only the
day's access token is stored (encrypted, like every other connection); an API
secret or TOTP code is used once and dropped, and no MPIN or password is ever
asked for. Tokens die daily, so the owner repeats this each trading day, as
with Kite.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import UTC, datetime, time, timedelta

import httpx

from app.services.broker.broker_store import BrokerConnectionRecord, BrokerStore
from broker.groww import GrowwBroker, request_access_token
from broker.india import IndiaBrokerError
from broker.indmoney import IndmoneyBroker
from broker.zerodha import IST, next_token_expiry
from engine.risk.markets import INDIA_BROKERS

logger = logging.getLogger("api.india_connect")

LABELS = {"zerodha": "Zerodha", "groww": "Groww", "indmoney": "INDmoney", "nse_paper": "NSE paper"}

_transport: httpx.AsyncBaseTransport | None = None
"""Tests set this to an ``httpx.MockTransport``."""


@dataclass(frozen=True)
class CredentialField:
    name: str
    label: str
    secret: bool
    required: bool
    help_url: str


_GROWW_KEYS = "https://groww.in/trade-api/api-keys"
_INDMONEY_TOKENS = "https://www.indstocks.com/app/api-trading/access-tokens"

CREDENTIAL_FIELDS: dict[str, tuple[CredentialField, ...]] = {
    "groww": (
        CredentialField("api_key", "API key (or TOTP token)", True, True, _GROWW_KEYS),
        CredentialField("api_secret", "API secret (approve the key today)", True, False, _GROWW_KEYS),
        CredentialField("totp", "TOTP code (if using a TOTP token)", True, False, _GROWW_KEYS),
    ),
    "indmoney": (
        CredentialField("access_token", "Access token (from today)", True, True, _INDMONEY_TOKENS),
    ),
}


class ConnectError(Exception):
    def __init__(self, message: str, status_code: int) -> None:
        super().__init__(message)
        self.status_code = status_code


@dataclass(frozen=True)
class IndiaSession:
    access_token: str
    account_number: str
    expires_at: datetime


async def other_india_connection(
    store: BrokerStore, user_id: str, broker: str
) -> BrokerConnectionRecord | None:
    """The user's active connection to a DIFFERENT Indian broker, if any."""
    return next(
        (
            row for row in await store.list_connections(user_id)
            if row.status == "active" and row.broker in INDIA_BROKERS and row.broker != broker
        ),
        None,
    )


def second_broker_message(existing: str, wanted: str) -> str:
    return (
        f"{LABELS[existing]} is already connected, and only one Indian broker can be "
        f"connected at a time. Disconnect {LABELS[existing]} (Settings, Brokers), then "
        f"connect {LABELS[wanted]}."
    )


def _next_indmoney_expiry(now: datetime) -> datetime:
    """The next 07:00 IST, when INDstocks tokens expire."""
    local = now.astimezone(IST)
    cut = datetime.combine(local.date(), time(7, 0), tzinfo=IST)
    if local >= cut:
        cut += timedelta(days=1)
    return cut.astimezone(UTC)


def _groww_expiry(value: object) -> datetime:
    """The earlier of the token's own ``expiry`` (read as IST when it carries
    no offset) and the daily 06:00 IST cut-off."""
    daily = next_token_expiry()
    try:
        own = datetime.fromisoformat(str(value))
    except ValueError:
        return daily
    own = own if own.tzinfo else own.replace(tzinfo=IST)
    return min(own.astimezone(UTC), daily)


def _clean(broker: str, credentials: dict[str, str]) -> dict[str, str]:
    values = {
        f.name: str(credentials.get(f.name) or "").strip() for f in CREDENTIAL_FIELDS[broker]
    }
    missing = [f.label for f in CREDENTIAL_FIELDS[broker] if f.required and not values[f.name]]
    if broker == "groww" and bool(values["api_secret"]) == bool(values["totp"]):
        missing.append("either the API secret or a TOTP code (not both)")
    if missing:
        raise ConnectError(f"Enter: {', '.join(missing)}.", 400)
    return values


async def open_session(broker: str, credentials: dict[str, str]) -> IndiaSession:
    """Turn the pasted credentials into a day's token and prove it works with
    read-only calls (profile and funds). Never places or cancels anything."""
    if broker not in CREDENTIAL_FIELDS:
        raise ConnectError(f"{broker} is not connected this way.", 404)
    values = _clean(broker, credentials)
    try:
        if broker == "groww":
            body = await request_access_token(
                api_key=values["api_key"], api_secret=values["api_secret"] or None,
                totp=values["totp"] or None, transport=_transport,
            )
            token, expires = str(body["token"]), _groww_expiry(body.get("expiry"))
            client = GrowwBroker(token, transport=_transport)
        else:
            token, expires = values["access_token"], _next_indmoney_expiry(datetime.now(UTC))
            client = IndmoneyBroker(token, transport=_transport)
        account_number = await client.get_account_number()
        await client.get_buying_power()
    except (IndiaBrokerError, KeyError, ValueError, TypeError) as exc:
        detail = str(exc) if isinstance(exc, IndiaBrokerError) else type(exc).__name__
        for secret in values.values():
            if secret:
                detail = detail.replace(secret, "***")
        logger.warning("%s connect check failed: %s", broker, type(exc).__name__)
        raise ConnectError(f"{LABELS[broker]} account check failed: {detail[:200]}", 502) from None
    if not account_number:
        raise ConnectError(f"{LABELS[broker]} returned no account number.", 502)
    return IndiaSession(token, account_number, expires)
