"""Alpaca OAuth — PKCE authorize URL + token exchange.

PLAN.md §3 wants per-user OAuth so each broker connection holds its own
credentials (and so revoking a user invalidates their broker access). The
env-driven ``ALPACA_API_KEY`` path stays for the paper smoke / dev runs but
real users go through here.

OAuth flow (PKCE, RFC 7636):
    1. /broker/connect/alpaca/start
       Server picks ``state`` (CSRF guard) + ``code_verifier`` (PKCE).
       Stashes (user_id, state, code_verifier) in pending-OAuth cache.
       Returns ``authorize_url`` (with ``code_challenge`` derived from
       the verifier) + the ``state`` token for the mobile to round-trip.

    2. User opens ``authorize_url`` in the system browser → grants access
       → Alpaca redirects to ``redirect_uri?code=...&state=...``.

    3. /broker/connect/alpaca/callback
       Server verifies ``state`` matches the stash, exchanges ``code`` for
       tokens (POSTs to ``/oauth/token`` with the original ``code_verifier``),
       encrypts the returned tokens, upserts the ``broker_connections`` row.

Endpoints (configurable):
    Authorize: https://app.alpaca.markets/oauth/authorize
    Token:     https://api.alpaca.markets/oauth/token

The token endpoint base is configurable so tests can stub it with a mock
URL and so paper vs live can use different bases when Alpaca splits them.
"""

from __future__ import annotations

import base64
import hashlib
import logging
import os
import secrets
from dataclasses import dataclass
from urllib.parse import urlencode

import httpx

logger = logging.getLogger("api.alpaca_oauth")


# Alpaca's published OAuth endpoints. Override via env for tests / staging.
DEFAULT_AUTHORIZE_URL = "https://app.alpaca.markets/oauth/authorize"
DEFAULT_TOKEN_URL = "https://api.alpaca.markets/oauth/token"

# Deliberately unusable placeholders — real values must be set via env.
# ``is_configured()``/``require_configured()`` exist specifically so a
# missing config fails cleanly on OUR side (503, before ever redirecting
# to Alpaca) instead of these placeholders silently reaching Alpaca's own
# authorize page, which rejects them with a generic, confusing
# "Client authentication failed due to unknown client" error that gives
# the user no indication the problem is server-side configuration.
_DEV_CLIENT_ID = "DEV-ALPACA-CLIENT-ID"
_DEV_CLIENT_SECRET = "DEV-ALPACA-CLIENT-SECRET"


def _env(name: str, default: str) -> str:
    return os.environ.get(name, default).strip() or default


def authorize_endpoint() -> str:
    return _env("ALPACA_AUTHORIZE_URL", DEFAULT_AUTHORIZE_URL)


def token_endpoint() -> str:
    return _env("ALPACA_TOKEN_URL", DEFAULT_TOKEN_URL)


def client_id() -> str:
    """OAuth client id. The user is expected to set ``ALPACA_OAUTH_CLIENT_ID``
    via Doppler in prod. Local dev uses a clearly-fake value — callers that
    actually start the OAuth flow must check ``is_configured()``/
    ``require_configured()`` first, since this placeholder will always be
    rejected by Alpaca itself.
    """
    return _env("ALPACA_OAUTH_CLIENT_ID", _DEV_CLIENT_ID)


def client_secret() -> str:
    return _env("ALPACA_OAUTH_CLIENT_SECRET", _DEV_CLIENT_SECRET)


def is_configured() -> bool:
    """True only when a REAL client id/secret pair is set — not the dev
    placeholders `client_id()`/`client_secret()` fall back to.

    Deliberately NOT a hard gate on ``/connect/alpaca/start`` — the
    existing test suite exercises the OAuth *mechanics* (state, PKCE,
    token exchange against a mocked endpoint) against the dev
    placeholder on purpose, since none of that needs a real Alpaca app.
    Only an actual browser redirect to Alpaca's real servers cares
    whether the client id is real, so this feeds ``dev_warning`` instead
    (see ``start_alpaca_oauth``) — the caller decides whether to still
    navigate.
    """
    return client_id() != _DEV_CLIENT_ID and client_secret() != _DEV_CLIENT_SECRET


def default_redirect_uri() -> str:
    """The deep-link the mobile app registers. Hardcoded since the scheme
    is part of ``app.json`` and won't vary across environments.
    """
    return _env("ALPACA_OAUTH_REDIRECT_URI", "autotrader://broker/callback")


def default_web_redirect_uri() -> str:
    """The desktop/web browser-redirect landing page — this API's own
    ``GET /connect/alpaca/redirect`` — the "web" sibling of
    ``default_redirect_uri()``'s native deep link.

    The native scheme can't be opened by a plain browser ``window.location``
    navigation (see ``Settings.tsx`` desktop connect flow), so the desktop
    build needs a second, real HTTPS redirect_uri. Alpaca's OAuth app must
    register THIS exact URL as a second allowed redirect URI alongside the
    native one — an operational step in Alpaca's own developer console,
    outside this repo's reach.

    Deliberately a fixed, server-known value (env-overridable, same as
    ``default_redirect_uri()``) rather than anything derived from a
    request — accepting a caller-supplied redirect_uri would be an
    open-redirect / auth-code-hijack risk.
    """
    return _env(
        "ALPACA_OAUTH_WEB_REDIRECT_URI",
        "http://localhost:8000/api/v1/broker/connect/alpaca/redirect",
    )


# ─────────────────────────────────────────────────────────────────────
# PKCE primitives
# ─────────────────────────────────────────────────────────────────────


def new_state() -> str:
    """CSRF token. High-entropy URL-safe. Matched in the callback."""
    return secrets.token_urlsafe(24)


def new_code_verifier() -> str:
    """RFC 7636 §4.1 — 43..128 chars URL-safe-alphabet. token_urlsafe(64)
    gives ~86 chars which is comfortably inside the range.
    """
    return secrets.token_urlsafe(64)


def code_challenge_from_verifier(verifier: str) -> str:
    """RFC 7636 §4.2 — base64url(sha256(verifier)) with no padding."""
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")


# ─────────────────────────────────────────────────────────────────────
# Authorize URL
# ─────────────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class AuthorizeBuild:
    authorize_url: str
    state: str
    code_verifier: str
    """The plain verifier — server stashes this; mobile NEVER sees it."""


def build_authorize_url(
    *,
    scopes: tuple[str, ...] = ("trading",),
    redirect_uri: str | None = None,
) -> AuthorizeBuild:
    """Construct an /oauth/authorize URL with PKCE.

    The caller (start route) is responsible for stashing ``state`` +
    ``code_verifier`` in the pending-OAuth cache before returning the URL
    to the client. Mobile only ever sees ``authorize_url`` + ``state``.
    """
    state = new_state()
    verifier = new_code_verifier()
    challenge = code_challenge_from_verifier(verifier)

    params = {
        "env": "paper",
        "response_type": "code",
        "client_id": client_id(),
        "redirect_uri": redirect_uri or default_redirect_uri(),
        "scope": " ".join(scopes),
        "state": state,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
    }
    return AuthorizeBuild(
        authorize_url=f"{authorize_endpoint()}?{urlencode(params)}",
        state=state,
        code_verifier=verifier,
    )


# ─────────────────────────────────────────────────────────────────────
# Token exchange
# ─────────────────────────────────────────────────────────────────────


class TokenExchangeError(Exception):
    """Network / OAuth failure on the token endpoint. Routers translate to 502."""


@dataclass(frozen=True)
class IssuedBrokerTokens:
    access_token: str
    refresh_token: str
    """May be empty if Alpaca returns no refresh — e.g. very short scopes."""
    expires_in_seconds: int
    token_type: str
    scope: str
    account_number: str | None
    raw: dict[str, object]
    """Full JSON for audit / unknown-field discovery."""


async def exchange_code_for_tokens(
    *,
    code: str,
    code_verifier: str,
    redirect_uri: str | None = None,
    client: httpx.AsyncClient | None = None,
) -> IssuedBrokerTokens:
    """Exchange the auth code for an access + refresh pair.

    ``client`` is injectable so tests can pass a transport-mocked
    ``httpx.AsyncClient``. Production uses a fresh client per call —
    OAuth exchange isn't latency-critical + a long-lived pool would
    outlive the request that owns it.
    """
    body = {
        "grant_type": "authorization_code",
        "code": code,
        "redirect_uri": redirect_uri or default_redirect_uri(),
        "client_id": client_id(),
        "client_secret": client_secret(),
        "code_verifier": code_verifier,
    }
    headers = {
        "content-type": "application/x-www-form-urlencoded",
        "accept": "application/json",
    }

    owned = False
    if client is None:
        client = httpx.AsyncClient(timeout=10.0)
        owned = True

    try:
        resp = await client.post(token_endpoint(), data=body, headers=headers)
    except httpx.HTTPError as exc:
        raise TokenExchangeError(f"network error reaching Alpaca: {exc}") from exc
    finally:
        if owned:
            await client.aclose()

    if resp.status_code >= 400:
        # Don't log the body — it may include client_secret echo / sensitive
        # error context. Status + truncated message is enough for triage.
        logger.warning("alpaca token exchange failed: %s", resp.status_code)
        raise TokenExchangeError(f"token endpoint returned {resp.status_code}")

    data = resp.json()
    # Standard Alpaca grants may contain just a bearer token, without a number.
    if data.get("access_token") and not data.get("account_number"):
        try:
            async with httpx.AsyncClient(timeout=10.0) as paper:
                account = await paper.get(
                    "https://paper-api.alpaca.markets/v2/account",
                    headers={"Authorization": "Bearer " + data["access_token"]},
                )
                account.raise_for_status()
                data["account_number"] = account.json()["account_number"]
        except (httpx.HTTPError, KeyError, ValueError, TypeError) as exc:
            raise TokenExchangeError("Unable to verify the Alpaca paper account") from exc
    return IssuedBrokerTokens(
        access_token=str(data.get("access_token", "")),
        refresh_token=str(data.get("refresh_token", "")),
        expires_in_seconds=int(data.get("expires_in", 0) or 0),
        token_type=str(data.get("token_type", "Bearer")),
        scope=str(data.get("scope", "")),
        account_number=(
            str(data["account_number"]) if data.get("account_number") else None
        ),
        raw=data if isinstance(data, dict) else {},
    )
