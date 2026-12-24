"""/api/v1/broker — Alpaca OAuth + connection management.

Phase 3 continued. PLAN.md §3 calls for per-user broker OAuth with
encrypted token storage. Routes:

  POST   /api/v1/broker/connect/alpaca/start
         Generate PKCE authorize URL. Server stashes (state, user_id,
         code_verifier) in the pending-OAuth cache; mobile opens the URL
         in the system browser.

  POST   /api/v1/broker/connect/alpaca/callback
         Body { code, state }. Verifies state, exchanges code, encrypts
         tokens, upserts broker_connections row.

  GET    /api/v1/broker/connections
         List the caller's connections (encrypted tokens NOT included).

  DELETE /api/v1/broker/connections/{id}
         Revoke. Nulls encrypted tokens + flips status='revoked'.

All routes are gated by ``get_current_user`` (no bypass — broker
connections are inherently per-user).
"""

from __future__ import annotations

import html
import logging
import os
from datetime import UTC, datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import HTMLResponse

from app.middleware.auth import AuthedUser, get_current_user, require_real_auth
from app.schemas.broker import (
    BrokerCatalogItem,
    BrokerConnectionResponse,
    BrokerCredentialField,
    CallbackRequest,
    CredentialsConnectRequest,
    CallbackResponse,
    SetAutoApproveConsentRequest,
    SetConsentRequest,
    StartOAuthRequest,
    StartOAuthResponse,
    StartZerodhaResponse,
    VerifyConnectionResponse,
    ZerodhaCallbackRequest,
)

# Module import (not from-import) so tests can monkeypatch
# ``alpaca_oauth.exchange_code_for_tokens`` and have the router see it.
from app.services.broker import alpaca_oauth, broker_use, india_connect, zerodha_connect
from app.services.broker.alpaca_oauth import TokenExchangeError
from app.services.broker.broker_store import (
    BrokerConnectionRecord,
    BrokerStore,
    PendingOAuth,
    PendingOAuthCache,
    get_broker_store,
    get_pending_oauth_cache,
)
from app.services.broker.catalog import build_catalog, market_for
from app.services.broker.crypto import (
    CryptoUnavailableError,
    encrypt_for_storage,
    is_dev_key_in_use,
)
from app.services.broker.crypto import (
    is_available as crypto_available,
)
from app.services.broker.env_bootstrap import connection_source as _connection_source, env_paper_allowed
from broker.nse_paper import ACCOUNT_NUMBER as NSE_PAPER_ACCOUNT

logger = logging.getLogger("api.router.broker")

router = APIRouter(prefix="/broker", tags=["broker"])


def _needs_reconnect(rec: BrokerConnectionRecord, *, source: str) -> bool:
    if rec.status != "active":
        return False
    if source == "environment" and not env_paper_allowed(str(rec.user_id), is_paper=rec.is_paper):
        return True
    if rec.access_token_expires_at is None:
        return False
    expires = rec.access_token_expires_at
    if expires.tzinfo is None:  # naive == UTC, as broker_use._check_not_expired
        expires = expires.replace(tzinfo=UTC)
    return expires <= datetime.now(UTC)


def _to_response(rec: BrokerConnectionRecord) -> BrokerConnectionResponse:
    market, currency = market_for(rec.broker)
    source = _connection_source(rec)
    return BrokerConnectionResponse(
        token_expires_at=rec.access_token_expires_at,
        needs_reconnect=_needs_reconnect(rec, source=source),
        market=market,
        currency=currency,
        id=rec.id,
        broker=rec.broker,
        is_paper=rec.is_paper,
        account_number=rec.account_number,
        status=rec.status,
        live_trading_consent=rec.live_trading_consent,
        auto_approve_consent=rec.auto_approve_consent,
        connection_source=source,
        created_at=rec.created_at,
        last_used_at=rec.last_used_at,
    )


def _landing_page(
    title: str,
    prefix: str = "",
    bold: str = "",
    suffix: str = "",
    *,
    note: str = "",
    status_code: int = 200,
) -> HTMLResponse:
    """The ONE place browser landing pages are built. Every argument is
    plain text and is escaped here with ``html.escape``; callers never
    hand-escape or concatenate raw input (error query param, exc.detail,
    account numbers are all attacker- or upstream-influenced)."""
    esc = html.escape
    para = esc(prefix) + (f"<b>{esc(bold)}</b>" if bold else "") + esc(suffix)
    links: list[str] = []
    web = os.environ.get("APP_WEB_URL", "").strip()
    if web:
        links.append(f'<a href="{esc(web, quote=True)}">Return to the app</a>')
        links.append('<a href="autotrader://settings">Open the phone app</a>')
    else:
        links.append('<a href="/settings/brokers">Return to the app</a>')
        links.append('<a href="autotrader://settings">Open the phone app</a>')
    body = f"<h2>{esc(title)}</h2><p>{para}</p>"
    if note:
        body += f"<p><small>{esc(note)}</small></p>"
    body += "<p>" + " | ".join(links) + "</p>"
    return HTMLResponse(body, status_code=status_code, headers={"Referrer-Policy": "no-referrer", "Cache-Control": "no-store"})


def _require_crypto() -> None:
    """Refuse OAuth routes early when ``cryptography`` isn't installed.

    The encryption helper would raise ``CryptoUnavailableError`` on the
    first ``encrypt_for_storage`` call anyway, but failing here gives a
    clean 503 + a message that points the operator at ``uv sync``.
    """
    if not crypto_available():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=(
                "Broker OAuth requires the 'cryptography' Python package. "
                "Run `uv sync` to install it."
            ),
        )




# ─────────────────────────────────────────────────────────────────────
# Start OAuth
# ─────────────────────────────────────────────────────────────────────


@router.post(
    "/connect/alpaca/start",
    response_model=StartOAuthResponse,
    response_model_by_alias=True,
)
async def start_alpaca_oauth(
    body: StartOAuthRequest,
    user: AuthedUser = Depends(require_real_auth),
    pending: PendingOAuthCache = Depends(get_pending_oauth_cache),
) -> StartOAuthResponse:
    _require_crypto()

    # Only ever choose between two FIXED, server-known redirect URIs based
    # on the platform hint — never a caller-supplied string (that would be
    # an open-redirect / auth-code-hijack risk). "web" is the desktop
    # browser flow (alpaca_browser_redirect below); anything else —
    # including unset, which is what the native app sends — resolves to
    # ``None`` here, and ``build_authorize_url`` falls back to today's
    # native deep-link default, completely unchanged.
    redirect_uri = alpaca_oauth.default_web_redirect_uri() if body.platform == "web" else None

    if not body.is_paper:
        raise HTTPException(400, "Connect an Alpaca paper account only.")
    built = alpaca_oauth.build_authorize_url(redirect_uri=redirect_uri)
    pending.put(
        PendingOAuth(
            state=built.state,
            user_id=user.id,
            code_verifier=built.code_verifier,
            is_paper=body.is_paper,
            # Stashed so the callback's token exchange can name the SAME
            # redirect_uri used here — most OAuth2 providers require the two
            # to match exactly. "" (the native/default case) round-trips to
            # ``None`` in ``_complete_alpaca_connect``, i.e. no behavior
            # change from before this field was populated.
            redirect_uri=redirect_uri or "",
        )
    )

    # Two independent, unrelated things this warns about — join whichever
    # apply. A dev-fallback client id is the more user-visible one: it
    # guarantees the upcoming redirect fails on ALPACA's own page with a
    # generic "unknown client" error that gives no hint the problem is
    # server-side config, so callers should check for this and avoid
    # navigating at all rather than let the user hit that dead end.
    warnings = []
    if not alpaca_oauth.is_configured():
        warnings.append(
            "Alpaca OAuth is not configured on this server (ALPACA_OAUTH_CLIENT_ID/"
            "_SECRET) — continuing will fail on Alpaca's own page. If you're using "
            "the shared-paper-account model (ALPACA_API_KEY/ALPACA_SECRET_KEY "
            "instead), you don't need to Connect at all — it's linked automatically."
        )
    if is_dev_key_in_use():
        warnings.append(
            "BROKER_TOKEN_ENCRYPTION_KEY is the dev fallback. Set a real key via Doppler before prod."
        )

    expires_at = datetime.now(timezone.utc) + timedelta(minutes=15)
    return StartOAuthResponse(
        authorize_url=built.authorize_url,
        state=built.state,
        expires_at=expires_at,
        dev_warning=" ".join(warnings) or None,
        oauth_not_configured=not alpaca_oauth.is_configured(),
    )


# ─────────────────────────────────────────────────────────────────────
# Callback
# ─────────────────────────────────────────────────────────────────────


async def _complete_alpaca_connect(
    *,
    code: str,
    state: str,
    store: BrokerStore,
    pending: PendingOAuthCache,
    expected_user_id: str | None,
) -> BrokerConnectionRecord:
    """Shared tail of the POST /callback and GET /redirect paths — same
    shared-helper-with-optional-identity-enforcement shape as
    ``_complete_zerodha_connect`` below.

    ``expected_user_id`` is enforced when the caller is authenticated
    (native mobile POST). The browser GET path (desktop web) has no
    bearer — there the single-use, 15-minute, high-entropy ``state`` IS
    the proof of initiation.
    """
    # State must exist + match the caller (otherwise we'd let Alice complete
    # Bob's OAuth dance, attaching Bob's broker tokens to Alice).
    stash = pending.consume(state)
    if stash is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="unknown or expired state - start the OAuth flow again",
        )
    if expected_user_id is not None and stash.user_id != expected_user_id:
        # Don't tell the attacker WHY (no "wrong user" leak) — just refuse.
        logger.warning(
            "broker callback: state belonged to user=%s but caller=%s — refusing",
            stash.user_id, expected_user_id,
        )
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="state mismatch",
        )

    if not stash.is_paper:
        raise HTTPException(400, "Restart with a paper account.")
    try:
        tokens = await alpaca_oauth.exchange_code_for_tokens(
            code=code,
            code_verifier=stash.code_verifier,
            # Must name the SAME redirect_uri used to build the authorize
            # URL (RFC 6749 §4.1.3) — "" (native/default) round-trips to
            # None, i.e. today's default_redirect_uri(), unchanged.
            redirect_uri=stash.redirect_uri or None,
        )
    except TokenExchangeError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"broker token exchange failed: {exc}",
        ) from exc

    if not tokens.access_token:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="broker returned no access token",
        )

    try:
        enc_access = encrypt_for_storage(tokens.access_token)
        enc_refresh = (
            encrypt_for_storage(tokens.refresh_token) if tokens.refresh_token else None
        )
    except CryptoUnavailableError as exc:  # pragma: no cover — _require_crypto already gates
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc),
        ) from exc

    expires_at = (
        datetime.now(timezone.utc) + timedelta(seconds=tokens.expires_in_seconds)
        if tokens.expires_in_seconds > 0
        else None
    )

    rec = await store.upsert_connection(
        user_id=stash.user_id,
        broker="alpaca",
        is_paper=stash.is_paper,
        account_number=tokens.account_number,
        encrypted_access_token=enc_access,
        encrypted_refresh_token=enc_refresh,
        access_token_expires_at=expires_at,
    )
    logger.info(
        "broker: connected alpaca (%s) for user=%s — account=%s",
        "paper" if stash.is_paper else "live",
        stash.user_id, tokens.account_number,
    )
    return rec


@router.post(
    "/connect/alpaca/callback",
    response_model=CallbackResponse,
    response_model_by_alias=True,
)
async def alpaca_callback(
    body: CallbackRequest,
    user: AuthedUser = Depends(require_real_auth),
    store: BrokerStore = Depends(get_broker_store),
    pending: PendingOAuthCache = Depends(get_pending_oauth_cache),
) -> CallbackResponse:
    """Authenticated completion path (native app forwards the redirect
    params from the system browser via a deep link)."""
    _require_crypto()
    rec = await _complete_alpaca_connect(
        code=body.code,
        state=body.state,
        store=store,
        pending=pending,
        expected_user_id=user.id,
    )
    return CallbackResponse(connection=_to_response(rec))


@router.get("/connect/alpaca/redirect", response_class=HTMLResponse)
async def alpaca_browser_redirect(
    code: str = "",
    state: str = "",
    error: str = "",
    store: BrokerStore = Depends(get_broker_store),
    pending: PendingOAuthCache = Depends(get_pending_oauth_cache),
) -> HTMLResponse:
    """Browser landing for the desktop/web Alpaca OAuth redirect — register
    THIS URL (``alpaca_oauth.default_web_redirect_uri()``) as a second
    allowed redirect URI on the Alpaca OAuth app, alongside the native deep
    link. No bearer (it's a top-level browser navigation, same shape as
    ``zerodha_browser_redirect``): the single-use state stashed by the
    authed /start call identifies the user.

    Handles Alpaca's OAuth2-standard denial shape explicitly: the user
    declining consent redirects back as ``?error=...&state=...`` with NO
    ``code`` — Zerodha's request-token flow has no equivalent "user clicked
    deny" shape, so this is new rather than inherited from
    ``_complete_zerodha_connect``.
    """
    _require_crypto()
    if error:
        logger.info("alpaca browser redirect: not completed (error=%s)", error)
        return _landing_page(
            "Alpaca connection was not completed",
            "Alpaca reported: ",
            error,
            ". You can close this tab and try connecting again from the app.",
        )
    if not code or not state:
        return _landing_page(
            "Alpaca connect failed",
            "Missing code or state on the redirect. Start the connect flow "
            "again from the app.",
            status_code=400,
        )
    try:
        rec = await _complete_alpaca_connect(
            code=code,
            state=state,
            store=store,
            pending=pending,
            expected_user_id=None,
        )
    except HTTPException as exc:
        return _landing_page(
            "Alpaca connect failed", str(exc.detail), status_code=exc.status_code
        )
    kind = "paper" if rec.is_paper else "live"
    return _landing_page(
        f"Alpaca {kind} account connected ✓",
        "Account ",
        rec.account_number or "unknown",
        " is linked. Return to Morrow to choose whether to allow automatic paper trades.",
    )


# ─────────────────────────────────────────────────────────────────────
# Zerodha (Kite Connect) — request-token flow
# ─────────────────────────────────────────────────────────────────────


def _require_zerodha_configured() -> None:
    try:
        zerodha_connect.require_configured()
    except zerodha_connect.ZerodhaNotConfiguredError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc),
        ) from exc


@router.post(
    "/connect/zerodha/start",
    response_model=StartZerodhaResponse,
    response_model_by_alias=True,
)
async def start_zerodha_connect(
    user: AuthedUser = Depends(require_real_auth),
    pending: PendingOAuthCache = Depends(get_pending_oauth_cache),
    store: BrokerStore = Depends(get_broker_store),
) -> StartZerodhaResponse:
    """Return the Kite login URL. The user logs in at kite.zerodha.com;
    Zerodha redirects to the app's REGISTERED redirect URL (set it to this
    API's /connect/zerodha/redirect in the Kite developer console) with
    ``request_token`` + our ``state`` echoed via redirect_params.
    """
    _require_crypto()
    _require_zerodha_configured()
    await _refuse_second_india_broker(store, user.id, "zerodha")

    built = zerodha_connect.build_login_url()
    pending.put(
        PendingOAuth(
            state=built.state,
            user_id=user.id,
            code_verifier="",  # Kite has no PKCE — field unused for zerodha
            is_paper=False,  # Kite has no paper environment
            redirect_uri="",
        )
    )
    expires_at = datetime.now(timezone.utc) + timedelta(minutes=15)
    return StartZerodhaResponse(
        login_url=built.login_url,
        state=built.state,
        expires_at=expires_at,
        dev_warning=(
            "BROKER_TOKEN_ENCRYPTION_KEY is the dev fallback. Set a real key via Doppler before prod."
            if is_dev_key_in_use()
            else None
        ),
    )


async def _complete_zerodha_connect(
    *,
    state: str,
    request_token: str,
    store: BrokerStore,
    pending: PendingOAuthCache,
    expected_user_id: str | None,
) -> BrokerConnectionRecord:
    """Shared tail of the POST /callback and GET /redirect paths.

    ``expected_user_id`` is enforced when the caller is authenticated
    (mobile POST). The browser GET path has no bearer — there the
    single-use, 15-minute, high-entropy state IS the proof of initiation.
    """
    stash = pending.consume(state)
    if stash is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="unknown or expired state - start the Zerodha connect flow again",
        )
    if expected_user_id is not None and stash.user_id != expected_user_id:
        logger.warning(
            "zerodha callback: state belonged to user=%s but caller=%s — refusing",
            stash.user_id, expected_user_id,
        )
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="state mismatch",
        )

    await _refuse_second_india_broker(store, stash.user_id, "zerodha")

    try:
        session = await zerodha_connect.exchange_request_token(
            request_token=request_token,
        )
    except zerodha_connect.RequestTokenExchangeError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"zerodha token exchange failed: {exc}",
        ) from exc

    try:
        enc_access = encrypt_for_storage(session.access_token)
    except CryptoUnavailableError as exc:  # pragma: no cover — gated earlier
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc),
        ) from exc

    rec = await store.upsert_connection(
        user_id=stash.user_id,
        broker="zerodha",
        is_paper=False,
        account_number=session.user_id or None,
        encrypted_access_token=enc_access,
        encrypted_refresh_token=None,  # Kite has no refresh tokens
        access_token_expires_at=session.expires_at,
    )
    logger.info(
        "broker: connected zerodha for user=%s — kite_user=%s (token expires %s)",
        stash.user_id, session.user_id, session.expires_at,
    )
    return rec


@router.post(
    "/connect/zerodha/callback",
    response_model=CallbackResponse,
    response_model_by_alias=True,
)
async def zerodha_callback(
    body: ZerodhaCallbackRequest,
    user: AuthedUser = Depends(require_real_auth),
    store: BrokerStore = Depends(get_broker_store),
    pending: PendingOAuthCache = Depends(get_pending_oauth_cache),
) -> CallbackResponse:
    """Authenticated completion path (mobile forwards the redirect params)."""
    _require_crypto()
    _require_zerodha_configured()
    rec = await _complete_zerodha_connect(
        state=body.state,
        request_token=body.request_token,
        store=store,
        pending=pending,
        expected_user_id=user.id,
    )
    return CallbackResponse(connection=_to_response(rec))


@router.get("/connect/zerodha/redirect", response_class=HTMLResponse)
async def zerodha_browser_redirect(
    request_token: str = "",
    state: str = "",
    store: BrokerStore = Depends(get_broker_store),
    pending: PendingOAuthCache = Depends(get_pending_oauth_cache),
) -> HTMLResponse:
    """Browser landing for the Kite redirect — register THIS URL in the
    Kite developer console. No bearer (it's a top-level browser
    navigation); the single-use state stashed by the authed /start call
    identifies the user. Renders a tiny human-readable result page.
    """
    _require_crypto()
    _require_zerodha_configured()
    if not request_token or not state:
        return _landing_page(
            "Zerodha connect failed",
            "Missing request_token or state on the redirect. Start the "
            "connect flow again from the app.",
            status_code=400,
        )
    try:
        rec = await _complete_zerodha_connect(
            state=state,
            request_token=request_token,
            store=store,
            pending=pending,
            expected_user_id=None,
        )
    except HTTPException as exc:
        return _landing_page(
            "Zerodha connect failed", str(exc.detail), status_code=exc.status_code
        )
    return _landing_page(
        "Zerodha connected ✓",
        "Kite account ",
        rec.account_number or "unknown",
        " is now linked. You can close this tab and return to the app.",
        note="Kite access tokens expire daily around 06:00 IST — "
        "you'll repeat this login each trading day.",
    )


# ─────────────────────────────────────────────────────────────────────
# Groww / INDmoney: pasted credentials
# ─────────────────────────────────────────────────────────────────────


async def _refuse_second_india_broker(store: BrokerStore, user_id: str, broker: str) -> None:
    other = await india_connect.other_india_connection(store, user_id, broker)
    if other is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=india_connect.second_broker_message(other.broker, broker),
        )


@router.post(
    "/connect/{broker_id}/credentials",
    response_model=CallbackResponse,
    response_model_by_alias=True,
)
async def connect_with_credentials(
    broker_id: str,
    body: CredentialsConnectRequest,
    user: AuthedUser = Depends(require_real_auth),
    store: BrokerStore = Depends(get_broker_store),
) -> CallbackResponse:
    """Connect Groww or INDmoney. The credentials are checked with read-only
    calls; only the day's access token is kept, encrypted. The connection is
    live (neither broker has a sandbox) with live-trading consent off."""
    _require_crypto()
    if broker_id not in india_connect.CREDENTIAL_FIELDS:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="unknown broker")
    await _refuse_second_india_broker(store, user.id, broker_id)
    try:
        session = await india_connect.open_session(
            broker_id, {k: v.get_secret_value() for k, v in body.credentials.items()}
        )
    except india_connect.ConnectError as exc:
        raise HTTPException(exc.status_code, detail=str(exc)) from None
    rec = await store.upsert_connection(
        user_id=user.id,
        broker=broker_id,
        is_paper=False,
        account_number=session.account_number,
        encrypted_access_token=encrypt_for_storage(session.access_token),
        encrypted_refresh_token=None,
        access_token_expires_at=session.expires_at,
    )
    logger.info("broker: connected %s for user=%s", broker_id, user.id)
    return CallbackResponse(connection=_to_response(rec))


@router.post(
    "/connect/nse-paper", response_model=CallbackResponse, response_model_by_alias=True)
async def connect_nse_paper(
    user: AuthedUser = Depends(require_real_auth),
    store: BrokerStore = Depends(get_broker_store),
) -> CallbackResponse:
    """Open Morrow's own Indian paper account. It holds no credentials and has
    no way to send an order; the stored token is a placeholder."""
    _require_crypto()
    await _refuse_second_india_broker(store, user.id, "nse_paper")
    rec = await store.upsert_connection(
        user_id=user.id, broker="nse_paper", is_paper=True, account_number=NSE_PAPER_ACCOUNT,
        encrypted_access_token=encrypt_for_storage("no-credentials"),
        encrypted_refresh_token=None, access_token_expires_at=None,
    )
    logger.info("broker: opened the NSE paper account for user=%s", user.id)
    return CallbackResponse(connection=_to_response(rec))


# ─────────────────────────────────────────────────────────────────────
# List / Revoke
# ─────────────────────────────────────────────────────────────────────


@router.get(
    "/connections",
    response_model=list[BrokerConnectionResponse],
    response_model_by_alias=True,
)
async def list_connections(
    user: AuthedUser = Depends(require_real_auth),
    store: BrokerStore = Depends(get_broker_store),
) -> list[BrokerConnectionResponse]:
    rows = await store.list_connections(user.id)
    return [_to_response(r) for r in rows]


@router.delete(
    "/connections/{connection_id}",
    response_model=BrokerConnectionResponse,
    response_model_by_alias=True,
)
async def revoke_connection(
    connection_id: str,
    user: AuthedUser = Depends(require_real_auth),
    store: BrokerStore = Depends(get_broker_store),
) -> BrokerConnectionResponse:
    rec = await store.get_connection(connection_id)
    if rec is None or rec.user_id != user.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="connection not found",
        )

    revoked = await store.revoke_connection(connection_id)
    if not revoked:
        # Already revoked. We could 200-idempotent or 410-gone; pick 200 +
        # let the client see status='revoked' on the body.
        pass
    fresh = await store.get_connection(connection_id)
    assert fresh is not None
    return _to_response(fresh)


@router.post(
    "/connections/{connection_id}/consent",
    response_model=BrokerConnectionResponse,
    response_model_by_alias=True,
)
async def set_live_consent(
    connection_id: str,
    body: SetConsentRequest,
    user: AuthedUser = Depends(require_real_auth),
    store: BrokerStore = Depends(get_broker_store),
) -> BrokerConnectionResponse:
    """Grant/revoke this connection's real-money consent. A live order also
    requires the operator's global LIVE_TRADING_ENABLED — this is the
    per-user half of the two-key gate. Ownership-checked."""
    rec = await store.get_connection(connection_id)
    if rec is None or rec.user_id != user.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="connection not found"
        )
    await store.set_live_consent(connection_id, enabled=body.enabled)
    fresh = await store.get_connection(connection_id)
    assert fresh is not None
    logger.info(
        "broker: live_trading_consent=%s set for conn=%s user=%s",
        body.enabled, connection_id, user.id,
    )
    return _to_response(fresh)


@router.post(
    "/connections/{connection_id}/auto-approve-consent",
    response_model=BrokerConnectionResponse,
    response_model_by_alias=True,
)
async def set_auto_approve_consent(
    connection_id: str,
    body: SetAutoApproveConsentRequest,
    user: AuthedUser = Depends(require_real_auth),
    store: BrokerStore = Depends(get_broker_store),
) -> BrokerConnectionResponse:
    """Grant/revoke this connection's autonomous-entry consent. An
    auto-approved order also requires the operator's global
    AUTO_APPROVE_ENABLED — this is the per-user half of that two-key gate,
    mirroring ``set_live_consent`` exactly. Ownership-checked."""
    rec = await store.get_connection(connection_id)
    if rec is None or rec.user_id != user.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="connection not found"
        )
    await store.set_auto_approve_consent(connection_id, enabled=body.enabled)
    fresh = await store.get_connection(connection_id)
    assert fresh is not None
    logger.info(
        "broker: auto_approve_consent=%s set for conn=%s user=%s",
        body.enabled, connection_id, user.id,
    )
    return _to_response(fresh)


# ─────────────────────────────────────────────────────────────────────
# Verify (read-only) / catalog
# ─────────────────────────────────────────────────────────────────────


@router.post(
    "/connections/{connection_id}/verify",
    response_model=VerifyConnectionResponse,
    response_model_by_alias=True,
)
async def verify_connection(
    connection_id: str,
    user: AuthedUser = Depends(require_real_auth),
    store: BrokerStore = Depends(get_broker_store),
) -> VerifyConnectionResponse:
    """Read-only health probe: open the client and read equity + buying
    power. Never places, cancels or modifies anything. A broker failure is
    a 200 with ok=false and a short message (no token, no traceback)."""
    rec = await store.get_connection(connection_id)
    if rec is None or rec.user_id != user.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="connection not found"
        )
    _market, currency = market_for(rec.broker)
    checked_at = datetime.now(UTC)
    try:
        async with broker_use.with_broker_client(user.id, broker=rec.broker) as (
            client,
            conn,
        ):
            if conn.id != rec.id:
                # with_broker_client picks the user's ACTIVE connection for
                # this broker. A revoked row, or the other of a paper/live
                # pair, must not be reported healthy on its sibling's result.
                return VerifyConnectionResponse(
                    ok=False, broker=rec.broker, is_paper=rec.is_paper,
                    currency=currency, checked_at=checked_at,
                    error="This connection is not the one in use for this broker.",
                )
            equity = float(await client.get_account_equity())
            buying_power = float(await client.get_buying_power())
            is_paper = conn.is_paper
    except broker_use.BrokerUnavailableError as exc:
        return VerifyConnectionResponse(
            ok=False, broker=rec.broker, is_paper=rec.is_paper, currency=currency,
            checked_at=checked_at, error=str(exc)[:200],
        )
    except Exception as exc:
        logger.warning(
            "broker verify failed conn=%s broker=%s: %s",
            connection_id, rec.broker, type(exc).__name__,
        )
        return VerifyConnectionResponse(
            ok=False, broker=rec.broker, is_paper=rec.is_paper, currency=currency,
            checked_at=checked_at,
            error=f"{rec.broker} did not answer the account check ({type(exc).__name__}).",
        )
    return VerifyConnectionResponse(
        ok=True, broker=rec.broker, is_paper=is_paper, equity=equity,
        buying_power=buying_power, currency=currency, checked_at=checked_at,
    )


@router.get(
    "/catalog",
    response_model=list[BrokerCatalogItem],
    response_model_by_alias=True,
)
async def broker_catalog(
    user: AuthedUser = Depends(get_current_user),
) -> list[BrokerCatalogItem]:
    return [
        BrokerCatalogItem(
            id=e.id, name=e.name, market=e.market, currency=e.currency,
            auth=e.auth, status=e.status, supports_paper=e.supports_paper,
            supports_options=e.supports_options, note=e.note,
            missing_config=list(e.missing_config),
            connect_path=e.connect_path,
            fields=[BrokerCredentialField.model_validate(f) for f in e.fields],
        )
        for e in build_catalog()
    ]
