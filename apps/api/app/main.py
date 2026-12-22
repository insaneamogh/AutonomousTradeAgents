"""FastAPI gateway entry point.

Phase 0/1 surface:
    GET  /health
    GET  /api/v1/account
    GET  /api/v1/activity
    GET  /api/v1/approvals/pending
    POST /api/v1/approvals/{proposal_id}/decision
    POST /api/v1/agent/run            ← runs the council

Also serves the Expo web export of ``apps/mobile``. The shared Daybook
routes adapt to viewport width in ``src/components/AppShell.tsx``.
Mounted at the very
bottom of this file, after every API route, and entirely absent unless the
Docker build actually produced ``apps/mobile/dist`` — a local
``uvicorn --reload`` run without that build step still just serves the
API, same as always.

Lifespan: when ``USE_POSTGRES=1`` (and the reconciler is enabled), a
background ``Reconciler`` task starts on app startup and runs until shutdown.
It writes ``positions_snapshot`` rows + flips ``circuit_breaker_state``
when the drawdown threshold is breached. See AGENTV1's "Next session"
playbook for the design rationale.
"""

from __future__ import annotations

import asyncio
import logging
import os
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware

from app.core.config import get_settings
from app.routers import (
    account,
    activity,
    admin,
    agent,
    approvals,
    auth,
    broker,
    chat,
    circuit_breaker,
    decisions,
    insights,
    notifications,
    orders,
    portfolio,
    positions,
    review,
    scanner,
    symbols,
)
from app.routers import (
    health as health_router,
)
from app.routers import (
    strategies as strategies_router,
)
from app.routers import (
    watchlist as watchlist_router,
)
from app.services.notifications import iphone
from engine.env import env_flag

settings = get_settings()
logging.basicConfig(level=settings.log_level)
# httpx logs whole request URLs at INFO, and FRED takes its key in the URL.
logging.getLogger("httpx").setLevel(logging.WARNING)
logger = logging.getLogger("api.main")


def _init_sentry() -> None:
    """Wire Sentry when SENTRY_DSN is set; hard no-op otherwise. Exceptions
    surfacing in the API + reconciler fleet are otherwise invisible in prod."""
    dsn = os.environ.get("SENTRY_DSN", "").strip()
    if not dsn:
        logger.info("Sentry disabled (no SENTRY_DSN)")
        return
    try:
        import sentry_sdk

        sentry_sdk.init(
            dsn=dsn,
            environment=settings.env,
            # Conservative defaults; tune per traffic. Errors always sent.
            traces_sample_rate=float(os.environ.get("SENTRY_TRACES_SAMPLE_RATE", "0.0")),
        )
        logger.info("Sentry initialized (env=%s)", settings.env)
    except Exception:
        logger.exception("Sentry init failed — continuing without it")


_init_sentry()


# Fixture user id — matches PostgresStore.DEFAULT_USER_ID. Phase 3 derives
# this from real auth claims and the reconciler runs per-user.
_DEFAULT_USER_ID = uuid.UUID("00000000-0000-0000-0000-000000000001")


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    # Fail fast in production if critical secrets are missing/default. No-op
    # outside production. This is the last gate before we accept traffic.
    from app.core.config import require_production_readiness

    require_production_readiness()

    reconciler = None
    leadership = None
    symbol_cache_warm_task: asyncio.Task[None] | None = None
    use_pg = env_flag("USE_POSTGRES")
    enable_reconciler = env_flag("RECONCILER_ENABLED", default=use_pg)

    # Optional owner-only Alpaca paper connection. Hosted deployments default to OAuth.
    from app.services.broker.env_bootstrap import bootstrap_env_broker_connections

    created, considered = await bootstrap_env_broker_connections(use_pg=use_pg)
    if considered:
        logger.info(
            "env broker bootstrap: %d/%d users linked to Alpaca paper",
            created, considered,
        )

    if use_pg and enable_reconciler:
        # Import lazily so MockStore code paths never pull these in.
        from app.services.broker.broker_store import get_broker_store
        from app.services.orders.reconciler_fleet import FleetConfig, ReconcilerFleet
        from engine.db.session import async_session_factory

        interval = float(os.environ.get("RECONCILER_INTERVAL_SECONDS", "30"))
        threshold = float(os.environ.get("DRAWDOWN_HALT_THRESHOLD_PCT", "-3.0"))

        session_factory = async_session_factory()

        # Seed the fixture user before the first reconciler tick — the
        # store's lazy ensure_seed() only fires on an API request, and a
        # cold-boot reconciler tick would otherwise hit the FK on
        # positions_snapshot.user_id.
        from sqlalchemy.dialects.postgresql import insert as pg_insert

        from engine.db.models import User

        async with session_factory() as session:
            await session.execute(
                pg_insert(User)
                .values(
                    id=_DEFAULT_USER_ID,
                    email="demo@local.dev",
                    display_name="Demo (Phase 0)",
                )
                .on_conflict_do_nothing(index_elements=["id"])
            )
            await session.commit()

        # Warm the ticker universe so the first typeahead keystroke isn't
        # a 6s wait. Best-effort: search degrades to empty, never 500s.
        #
        # Fire-and-forget rather than awaited. lifespan startup gates EVERY
        # request -- health checks included -- until it returns, so this used
        # to make a fresh container's first request wait on one full
        # tradable-assets fetch (~6s per the comment above) before the app
        # would answer anything, /health included. warm_symbol_cache's own
        # contract is already best-effort (degrades to an empty cache, never
        # raises), so finishing before the first request was never a
        # correctness requirement -- only a nice-to-have for typeahead
        # latency. Kept as a local variable so the task isn't garbage
        # collected mid-run (asyncio only holds a weak reference otherwise).
        from app.services.broker.symbol_search import warm_symbol_cache

        async def _warm_symbol_cache() -> None:
            try:
                n = await warm_symbol_cache()
                if n:
                    logger.info("symbol search ready: %d tradable tickers", n)
            except Exception:
                logger.exception("symbol cache warm failed — search will lazy-load")

        symbol_cache_warm_task = asyncio.create_task(_warm_symbol_cache())

        # Per-user reconciliation against the REAL broker. The mock-poller
        # fallback only exists off-production so a local box with no broker
        # connection still produces snapshots for demos.
        reconciler = ReconcilerFleet(
            session_factory=session_factory,
            broker_store=get_broker_store(),
            config=FleetConfig(
                interval_seconds=interval,
                halt_threshold_pct=threshold,
                allow_mock_fallback=not settings.is_production,
            ),
        )
        # Scheduled council scans. Everything for an autonomous pass
        # already existed (daily_cron walks the watchlist, notifies on
        # each proposal) but nothing invoked it, so picks only appeared
        # on a manual tap. Opt-in via COUNCIL_SCHEDULER_ENABLED — it
        # spends LLM budget, so it must never arm itself by accident.
        from app.services.council.scheduler import (
            start_council_scheduler,
            stop_council_scheduler,
        )

        fleet = reconciler

        async def _start_loops() -> None:
            fleet.start()
            logger.info(
                "reconciler fleet started (interval=%ss, threshold=%s%%, mock_fallback=%s)",
                interval, threshold, not settings.is_production,
            )
            start_council_scheduler()

        async def _stop_loops() -> None:
            await stop_council_scheduler()
            await fleet.stop()

        # One process runs the loops (app/services/platform/leader.py).
        # Without this, UVICORN_WORKERS>1 or a Railway deploy overlap runs
        # two exit ladders and two council sweeps at once.
        if env_flag("LEADER_ELECTION_ENABLED", default=True):
            from app.services.platform.leader import (
                AdvisoryLease,
                Leadership,
                set_current_leadership,
            )
            from engine.db.session import get_engine

            leadership = Leadership(
                AdvisoryLease(get_engine()), on_elected=_start_loops, on_deposed=_stop_loops
            )
            set_current_leadership(leadership)
            # A lone instance leads before the first request, as before;
            # the background task keeps a follower trying.
            await leadership.tick()
            leadership.start()
        else:
            await _start_loops()
    elif use_pg:
        logger.info("PostgresStore active but reconciler disabled (RECONCILER_ENABLED=0)")
    else:
        logger.info("MockStore active — no reconciler")

    try:
        yield
    finally:
        if leadership is not None:
            from app.services.platform.leader import set_current_leadership

            logger.info("stopping background loops and releasing the leader lease…")
            await leadership.stop()
            set_current_leadership(None)
        else:
            from app.services.council.scheduler import stop_council_scheduler

            await stop_council_scheduler()
            if reconciler is not None:
                logger.info("stopping reconciler…")
                await reconciler.stop()
        if symbol_cache_warm_task is not None and not symbol_cache_warm_task.done():
            symbol_cache_warm_task.cancel()


app = FastAPI(
    title="Autonomous Trader API",
    version="0.0.1",
    description=(
        "Gateway between the mobile app and the agent council / deterministic engine. "
        "Phase 0/1: in-memory or Postgres store; reconciler when on Postgres."
    ),
    lifespan=lifespan,
)

_effective_cors_origins = settings.effective_cors_origins
if settings.is_production and not _effective_cors_origins:
    # ``effective_cors_origins`` returns [] in production when CORS_ORIGINS
    # is the ``*`` default. Without an allow-list, EVERY cross-origin
    # request is denied — the mobile app can't reach the API at all. Log
    # loud so this gets caught at deploy time instead of via a "why is
    # everything CORS-blocked?" support thread an hour later.
    logger.warning(
        "CORS LOCKOUT — ENV=%s but CORS_ORIGINS is unset or wildcard. "
        "Every cross-origin request will be denied. Set CORS_ORIGINS to "
        "a comma-separated list of allowed origins (e.g. for Expo Go: "
        "'exp://exp.host,https://exp.host').",
        settings.env,
    )

app.add_middleware(
    CORSMiddleware,
    allow_origins=_effective_cors_origins,
    # Auth is Bearer-only (Authorization header) — no cookies, no browser
    # credentials. Keeping this False means a hostile page can never ride an
    # ambient session, and it stops a future wildcard origin from silently
    # becoming credentialed.
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "Accept"],
)

# Host allow-list. Set ALLOWED_HOSTS (comma-separated) on deployed boxes —
# it closes Host-header poisoning + DNS-rebinding against the API. Unset
# falls back to "*" with a production warning rather than hard-failing a
# deploy that predates this env var.
_allowed_hosts = [
    h.strip() for h in os.environ.get("ALLOWED_HOSTS", "").split(",") if h.strip()
] or ["*"]
if settings.is_production and _allowed_hosts == ["*"]:
    logger.warning(
        "ALLOWED_HOSTS is unset in production — the API accepts any Host "
        "header. Set it to your API hostname(s), e.g. "
        "'api.example.com,healthcheck.railway.app'."
    )
app.add_middleware(TrustedHostMiddleware, allowed_hosts=_allowed_hosts)


# Paths whose responses carry bearer tokens or broker-account detail. Marked
# no-store so no proxy, CDN, or browser cache retains them.
_NO_STORE_PREFIXES = ("/api/v1/auth", "/api/v1/broker")

# The JSON API + a couple of plain-HTML OAuth landing pages: no scripts, no
# styles, no images, never framed. Two carve-outs get their own, looser
# policy: the docs UI (loads Swagger from a CDN) and the web app (the
# Expo export mounted at the bottom of this file — a real script+style
# bundle that fetches the API from the same origin).
_CSP_API = (
    "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
)
_CSP_DOCS = (
    "default-src 'none'; script-src 'self' https://cdn.jsdelivr.net 'unsafe-inline'; "
    "style-src 'self' https://cdn.jsdelivr.net 'unsafe-inline'; "
    "img-src 'self' https://fastapi.tiangolo.com data:; "
    "connect-src 'self'; frame-ancestors 'none'; base-uri 'none'"
)
# react-native-web injects its CSS-in-JS as inline <style> tags at runtime,
# hence 'unsafe-inline' on style-src — there's no build-time hash to pin.
# Daybook bundles its fonts with the app.
_CSP_WEB = (
    "default-src 'self'; script-src 'self'; "
    "style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data:; font-src 'self' data:; "
    "connect-src 'self'; frame-ancestors 'none'; base-uri 'none'"
)
_CSP_GOOGLE = (
    "default-src 'self'; script-src 'self' https://accounts.google.com/gsi/client; "
    "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style; "
    "img-src 'self' data:; font-src 'self' data:; "
    "frame-src 'self' https://accounts.google.com/gsi/; "
    "connect-src 'self' https://accounts.google.com/gsi/; frame-ancestors 'none'; base-uri 'none'"
)


def _inline_script_hashes(html: str) -> str:
    """CSP sources for the page's own inline scripts. Without them the browser
    blocks the one that restores the theme and fits an installed iPhone."""
    import base64
    import hashlib
    import re

    bodies = re.findall(r"<script>(.*?)</script>", html, flags=re.S)
    return " ".join(
        f"'sha256-{base64.b64encode(hashlib.sha256(b.encode()).digest()).decode()}'" for b in bodies
    )


_DOCS_PATHS = ("/docs", "/redoc", "/openapi.json")
_API_PATH_PREFIX = "/api/"
_web_script_hashes = ""


@app.middleware("http")
async def _security_headers(request, call_next):
    """Baseline hardening headers on every response. Cheap; matters most for
    the broker-OAuth HTML pages and the web app (clickjacking / MIME-sniff)
    and HTTPS pinning behind the TLS-terminating proxy (Railway/Fly)."""
    response = await call_next(request)
    path = request.url.path
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    if path.startswith(_DOCS_PATHS):
        csp = _CSP_DOCS
    elif path.startswith(_API_PATH_PREFIX) or path == "/health":
        csp = _CSP_API
    else:
        from app.services.auth.google_oauth import public_web_id

        csp = _CSP_GOOGLE if public_web_id() else _CSP_WEB
    if csp in (_CSP_WEB, _CSP_GOOGLE):
        policy = csp.replace("script-src 'self'", f"script-src 'self' {_web_script_hashes}", 1)
    else:
        policy = csp
    response.headers.setdefault("Content-Security-Policy", policy)
    # The web app has no use for any of these either — deny every powerful
    # feature regardless of which policy branch served the response.
    response.headers.setdefault(
        "Permissions-Policy",
        "accelerometer=(), camera=(), geolocation=(), gyroscope=(), "
        "magnetometer=(), microphone=(), payment=(), usb=()",
    )
    response.headers.setdefault(
        "Cross-Origin-Opener-Policy",
        "same-origin-allow-popups" if csp == _CSP_GOOGLE else "same-origin",
    )
    if path.startswith(_NO_STORE_PREFIXES):
        # Access/refresh tokens and broker-account payloads must never be
        # held by an intermediary cache. setdefault would let a route's own
        # weaker value win, so this one is unconditional.
        response.headers["Cache-Control"] = "no-store"
        response.headers["Pragma"] = "no-cache"
    if settings.is_production:
        response.headers.setdefault(
            "Strict-Transport-Security", "max-age=31536000; includeSubDomains"
        )
    return response


@app.get("/health")
async def health() -> dict[str, str]:
    """Liveness probe. Used by Railway / Fly health checks + manual ops.

    Returns ``status: ok`` once the FastAPI app has booted. The
    ``/api/v1/health/full`` endpoint provides per-component depth + is
    Bearer-gated.
    """
    from app.services.platform.leader import current_leadership

    leadership = current_leadership()
    return {
        "status": "ok",
        "env": settings.env,
        "version": app.version,
        # Which instance runs the reconciler and scheduler. A follower is
        # healthy; it serves HTTP and takes over if the leader goes away.
        "loops": (
            "unmanaged" if leadership is None
            else "leader" if leadership.is_leader else "follower"
        ),
    }


# v1 routers
app.include_router(auth.router, prefix="/api/v1")
app.include_router(admin.router, prefix="/api/v1")
app.include_router(broker.router, prefix="/api/v1")
app.include_router(iphone.router, prefix="/api/v1")
app.include_router(notifications.router, prefix="/api/v1")
app.include_router(account.router, prefix="/api/v1")
app.include_router(activity.router, prefix="/api/v1")
app.include_router(approvals.router, prefix="/api/v1")
app.include_router(agent.router, prefix="/api/v1")
app.include_router(chat.router, prefix="/api/v1")
app.include_router(orders.router, prefix="/api/v1")
app.include_router(portfolio.router, prefix="/api/v1")
app.include_router(positions.router, prefix="/api/v1")
app.include_router(circuit_breaker.router, prefix="/api/v1")
app.include_router(health_router.router, prefix="/api/v1")
app.include_router(scanner.router, prefix="/api/v1")
app.include_router(strategies_router.router, prefix="/api/v1")
app.include_router(review.router, prefix="/api/v1")
app.include_router(symbols.router, prefix="/api/v1")
app.include_router(decisions.router, prefix="/api/v1")
app.include_router(insights.router, prefix="/api/v1")
app.include_router(watchlist_router.router, prefix="/api/v1")


# ─────────────────────────────────────────────────────────────────────
# Web UI — shared Daybook routes. Built by the Docker web-builder stage into
# apps/mobile/dist, which lands at this exact relative position in both
# the container (WORKDIR /app, source copied to /app/apps/...) and a
# local checkout — so no env var is needed to find it. Registered dead
# last: every route above still wins its exact/prefix match first, so
# this can only ever catch what nothing else claimed.
# ─────────────────────────────────────────────────────────────────────
_web_dist = Path(__file__).resolve().parents[2] / "mobile" / "dist"

if _web_dist.is_dir():
    app.mount("/_expo", StaticFiles(directory=_web_dist / "_expo"), name="web-expo-static")
    if (_web_dist / "assets").is_dir():
        app.mount("/assets", StaticFiles(directory=_web_dist / "assets"), name="web-assets")

    _web_index = _web_dist / "index.html"
    _web_script_hashes = _inline_script_hashes(_web_index.read_text())
    _public_files = {
        "push-worker.js",
        "manifest.webmanifest",
        "morrow-180.png",
        "morrow-192.png",
        "morrow-512.png",
    }

    # Older installs and Apple discovery requests must get image bytes, not the SPA.
    _icon_aliases = {
        "apple-touch-icon.png": "morrow-180.png",
        "apple-touch-icon-precomposed.png": "morrow-180.png",
        "apple-touch-icon-180x180.png": "morrow-180.png",
        "apple-touch-icon-180x180-precomposed.png": "morrow-180.png",
        "favicon.ico": "morrow-192.png",
        "icon.png": "morrow-512.png",
        "adaptive-icon.png": "morrow-512.png",
    }

    @app.get("/{full_path:path}", include_in_schema=False)
    async def serve_web_app(full_path: str) -> FileResponse:
        """SPA fallback for everything not matched above. Desktop vs. mobile
        is decided entirely client-side (AppShell.tsx reads viewport
        width), so every path — '/', '/positions', '/auth/verify', a deep
        link's landing route — gets the same index.html and expo-router
        renders the right screen from the URL once the bundle boots.

        ``/api/*`` is excluded so a bad/removed endpoint still 404s as JSON
        instead of silently returning the app shell.
        """
        full_path = _icon_aliases.get(full_path, full_path)
        if full_path in _public_files and (_web_dist / full_path).is_file():
            return FileResponse(_web_dist / full_path, headers={"Cache-Control": "no-cache"})
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="Not Found")
        # No-cache: index.html references content-hashed bundle filenames
        # (e.g. entry-<hash>.js) that change every deploy — a cached shell
        # pointing at a hash the server no longer has would 404 on load.
        return FileResponse(_web_index, headers={"Cache-Control": "no-cache"})

    logger.info("Web UI enabled — serving %s", _web_dist)
else:
    logger.info(
        "Web UI disabled — %s not found (run `pnpm --filter @app/mobile run build` "
        "to generate it locally; the Docker image builds it automatically)",
        _web_dist,
    )
