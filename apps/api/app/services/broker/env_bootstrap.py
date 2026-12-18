"""Local owner-only paper bootstrap. Hosted deployments require explicit opt-in."""

from __future__ import annotations

import logging
import os
from typing import Literal

from app.services.broker.broker_store import BrokerConnectionRecord, BrokerStore, get_broker_store
from app.services.broker.crypto import decrypt_from_storage, encrypt_for_storage

logger = logging.getLogger("api.services.broker.env_bootstrap")

ALPACA_ENV_SENTINEL = "env:alpaca"
"""Stored in place of an OAuth token. ``broker_use`` reads it as
'authenticate with the process environment's API key + secret'."""


def env_keys_present() -> bool:
    """True when both Alpaca API credentials are configured."""
    return bool(
        os.environ.get("ALPACA_API_KEY", "").strip()
        and os.environ.get("ALPACA_SECRET_KEY", "").strip()
    )


def _env_connection_allowlist() -> set[str]:
    """Never infer account ownership from a scheduler identity in production."""
    from trading_agents.mode import hosted

    raw = os.environ.get("ALPACA_ENV_CONNECTION_USER_IDS", "").strip()
    if hosted():
        owners = {uid.strip() for uid in raw.split(",") if uid.strip()}
        if os.getenv("ALPACA_ENV_PAPER_ENABLED") != "1" or len(owners) != 1:
            return set()
        return owners
    if raw:
        return {uid.strip() for uid in raw.split(",") if uid.strip()}
    fallback = os.environ.get("AGENT_CRON_USER_ID", "").strip()
    return {fallback} if fallback else set()


def _is_paper_env() -> bool:
    """Paper unless ALPACA_BASE_URL explicitly names a live endpoint.

    Defaults to paper: an ambiguous or unset base URL must never resolve
    to real money.
    """
    base = os.environ.get("ALPACA_BASE_URL", "").strip().lower()
    return "paper" in base if base else True


def connection_source(rec: BrokerConnectionRecord) -> Literal["environment", "oauth"]:
    """Identify only confirmed environment keys. Broker access still checks authorization."""
    if rec.broker == "alpaca" and getattr(rec, "encrypted_access_token", None):
        try:
            if decrypt_from_storage(rec.encrypted_access_token) == ALPACA_ENV_SENTINEL:
                return "environment"
        except Exception:
            pass  # Let normal broker validation report unreadable credentials.
    return "oauth"


def env_paper_allowed(user_id: str, *, is_paper: bool) -> bool:
    """Check existing rows on every use. Hosted authorization can be revoked after linking."""
    return is_paper and _is_paper_env() and user_id in _env_connection_allowlist()


async def ensure_env_broker_connection(
    user_id: str,
    *,
    store: BrokerStore | None = None,
) -> bool:
    """Create the env-key Alpaca paper connection for ``user_id`` if absent.

    Idempotent: returns False when the keys aren't set, when the
    environment is live rather than paper, when ``user_id`` is not on the
    owner allowlist (see the module docstring — this is the multi-tenant
    fix), or when an active Alpaca connection already exists. Never raises
    into the caller — a failure here must not stop the API from booting.
    """
    if not env_keys_present():
        return False

    if not _is_paper_env():
        # Live keys are never auto-connected. Connecting real money is an
        # explicit, human, per-connection decision.
        logger.warning(
            "ALPACA_BASE_URL points at a live endpoint — refusing to "
            "auto-create a broker connection. Connect live accounts "
            "explicitly via OAuth."
        )
        return False

    if user_id not in _env_connection_allowlist():
        # NOT a live-mode-style warning: this is the normal, expected
        # outcome for every real signup/judge login, so it stays at info
        # level rather than paging anyone.
        logger.info(
            "env broker bootstrap: user=%s is not on ALPACA_ENV_CONNECTION_USER_IDS "
            "(or the AGENT_CRON_USER_ID fallback) — refusing to auto-attach the "
            "operator's own Alpaca connection. They can connect their own via OAuth.",
            user_id,
        )
        return False

    st = store or get_broker_store()
    try:
        existing = await st.list_connections(user_id)
        if any(c.broker == "alpaca" and c.status == "active" for c in existing):
            return False

        await st.upsert_connection(
            user_id=user_id,
            broker="alpaca",
            is_paper=True,
            account_number=None,
            encrypted_access_token=encrypt_for_storage(ALPACA_ENV_SENTINEL),
            encrypted_refresh_token=None,
            # API keys don't expire the way OAuth tokens do, so there is
            # nothing for the expiry check to enforce.
            access_token_expires_at=None,
        )
    except Exception:  # noqa: BLE001 — bootstrap is best-effort, never fatal
        logger.exception("env broker bootstrap failed — continuing without it")
        return False

    logger.info("Alpaca PAPER connection bootstrapped from environment API keys")
    return True


async def bootstrap_env_broker_connections(
    *,
    use_pg: bool,
    store: BrokerStore | None = None,
) -> tuple[int, int]:
    """Create only allowlisted owner links. Return created and considered counts."""
    if not env_keys_present():
        return (0, 0)

    if not _env_connection_allowlist():
        return (0, 0)

    if use_pg:
        # Import lazily so MockStore code paths never pull Postgres in.
        from sqlalchemy import select

        from engine.db.models import User
        from engine.db.session import async_session_factory

        try:
            session_factory = async_session_factory()
            async with session_factory() as session:
                rows = (await session.execute(select(User.id))).scalars().all()
        except Exception:  # noqa: BLE001 — best-effort; a DB hiccup here must
            # not fail the whole app boot over a feature that's allowed to
            # catch up on the next restart.
            logger.exception("env broker bootstrap: could not enumerate users — skipping")
            return (0, 0)
        user_ids = [str(uid) for uid in rows]
    else:
        from app.services.auth.auth_store import FIXTURE_USER_ID

        user_ids = [FIXTURE_USER_ID]

    created = 0
    for uid in user_ids:
        if await ensure_env_broker_connection(uid, store=store):
            created += 1
    return created, len(user_ids)
