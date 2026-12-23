"""Scheduled council runs — the thing that makes picks appear on their own.

Everything needed for an autonomous scan already existed: ``daily_cron``
walks a watchlist, runs the council per symbol, writes the decision row,
and pushes a "new proposal" notification. Nothing ever *invoked* it —
there was no Railway cron service and no GitHub Action — so picks only
appeared when a human tapped Run on one ticker at a time.

This runs that same pass on a schedule inside the API process, next to
the reconciler, which is already an in-process background task. One
deploy, no second service to keep in sync, and it inherits the API's
env and DB pool.

Single-instance assumption: two API replicas would each fire the pass.
The idempotency guard in ``daily_cron`` (one decision per user+symbol+UTC
day) makes a double-fire harmless rather than a double-trade, but the
scheduler should move to a dedicated Railway cron service before the
API is ever scaled out. ``UVICORN_WORKERS`` is pinned to 1 today, which
is what keeps this correct.

Two loops, deliberately different in cost:

  * **Baseline sweep** — the full watchlist at fixed UTC times. Every
    symbol gets a council pass whether or not anything moved. This is
    the daily "what do we think about the book" opinion.

  * **Trigger loop** — a cheap deterministic scan every few minutes
    (``engine.scanner``, zero LLM), which wakes the council ONLY for
    symbols where a named rule fired. This is what "scans throughout the
    day" means without paying for an LLM pass per symbol per interval:
    the council costs ~$0.066/symbol, so a 15-symbol sweep every 15
    minutes would be ~$538/month re-deriving mostly-unchanged daily bars.
    Triggered runs cost the same per pass but happen only when the
    market actually did something.

Config:
  COUNCIL_SCHEDULER_ENABLED   1 to turn it on (default off — an explicit
                              opt-in, because it spends LLM budget).
  COUNCIL_SCAN_TIMES_UTC      Comma-separated HH:MM, default "14:00"
                              (10:00 ET — half an hour after the open, so
                              the opening auction has settled).
  COUNCIL_BASELINE_ENABLED    1 (default) to keep the fixed-time sweep.
  SCANNER_ENABLED             1 to arm the trigger loop (default off).
  SCANNER_INTERVAL_MINUTES    Trigger-loop cadence, default 5.
  SCANNER_MAX_COUNCIL_RUNS    Per-scan ceiling on triggered council runs,
                              default 3. A budget stop: a violent market
                              open can trip many rules at once, and this
                              caps the spend rather than trusting the
                              thresholds to stay conservative forever.
  AGENT_CRON_USER_ID          User for legacy standalone jobs. Postgres US
                              sweeps use each active Alpaca account's own
                              watchlist.
  UNIVERSE_REFRESH_ENABLED    1 to arm a third, much cheaper daily loop
                              (default off — explicit opt-in, same as the
                              other two): once/day, screens Alpaca's real
                              tradable universe (no LLM calls at all — see
                              trading_agents.jobs.universe_refresh) and
                              writes the survivors into user_watchlist's
                              auto-discovered tier, which the baseline/
                              trigger loops above then sweep like any
                              other watchlist row. Zero LLM cost of its
                              own; it only widens what the other two loops
                              already do.
  UNIVERSE_REFRESH_HOUR_UTC   Hour (0-23) the daily refresh fires, default
                              12 — before the first scan time and before
                              the 13:30 UTC US market open, so freshly
                              auto-discovered symbols are in the watchlist
                              before anything sweeps it that day.
  IV_SNAPSHOT_ENABLED         1 (DEFAULT ON) for the daily IV-history
                              recorder: one chain snapshot per options
                              underlying, written to iv_history. Default
                              on, unlike the loops above, because it
                              spends no LLM budget, only reads the broker,
                              and every day it does not run is a day of
                              history that can never be recovered (IV rank
                              needs 60+ days of it).
  IV_SNAPSHOT_HOUR_UTC        Hour (0-23), default 20, fired at :15, i.e.
                              after the 16:00 ET close in daylight time
                              (an hour before it in standard time: still
                              a closing-hour snapshot).
  EOD_REPORT_ENABLED          1 (DEFAULT ON) for the end-of-day job:
                              ghost P&L marking, then the daily report
                              (log + OPS_ALERT_WEBHOOK_URL + a counts-only
                              push). No LLM spend. Runs whether or not the
                              council can, which is the point: ghost
                              marking used to run only inside the council
                              cron, and stopped when the LLM key did.
  EOD_REPORT_HOUR_UTC         Hour (0-23), default 21, fired at :15, i.e.
                              after the 16:00 ET close in both daylight
                              and standard time.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import os
from datetime import UTC, datetime, timedelta
from functools import partial
from types import SimpleNamespace
from typing import TYPE_CHECKING, Literal

from app.services.broker.broker_store import get_broker_store
from app.services.council.account import council_account
from app.services.platform.trading_mode import trading_mode

if TYPE_CHECKING:
    from engine.scanner import ScanResult
    from trading_agents.jobs.daily_cron import SweepTally

logger = logging.getLogger("api.services.council.scheduler")

DEFAULT_SCAN_TIMES = "14:00"
_FIXTURE_USER = "00000000-0000-0000-0000-000000000001"


def _flag(name: str, *, default: bool = False) -> bool:
    v = os.environ.get(name, "").strip().lower()
    if not v:
        return default
    return v in ("1", "true", "yes", "on")


def _enabled() -> bool:
    return _flag("COUNCIL_SCHEDULER_ENABLED")


def _universe_refresh_enabled() -> bool:
    return _flag("UNIVERSE_REFRESH_ENABLED")


def _utc_hour(name: str, default: int) -> int:
    try:
        hour = int(os.environ.get(name, "").strip() or default)
    except ValueError:
        logger.warning("ignoring malformed %s — using %d", name, default)
        return default
    return hour if 0 <= hour <= 23 else default


def _universe_refresh_hour() -> int:
    return _utc_hour("UNIVERSE_REFRESH_HOUR_UTC", 12)


def _iv_snapshot_hour() -> int:
    return _utc_hour("IV_SNAPSHOT_HOUR_UTC", 20)


def _eod_report_hour() -> int:
    return _utc_hour("EOD_REPORT_HOUR_UTC", 21)


def _int_env(name: str, default: int) -> int:
    try:
        return max(1, int(os.environ.get(name, "").strip() or default))
    except ValueError:
        logger.warning("ignoring malformed %s — using %d", name, default)
        return default


def _env_watchlist() -> list[str]:
    """Configured watchlist from env, falling back to the cron's defaults."""
    from trading_agents.jobs.daily_cron import DEFAULT_WATCHLIST

    raw = os.environ.get("AGENT_CRON_WATCHLIST", "").strip()
    return [s.strip().upper() for s in raw.split(",") if s.strip()] or list(
        DEFAULT_WATCHLIST
    )


async def _watchlist_with_instruments() -> tuple[list[str], dict[str, str]]:
    """Prefer stored symbols and asset classes. Env watchlists default to equity."""
    from trading_agents.jobs.daily_cron import _load_user_watchlist

    if not _flag("USE_POSTGRES"):
        return _env_watchlist(), {}
    try:
        curated = await _load_user_watchlist(_cron_user())
    except Exception:
        logger.exception("user watchlist unavailable, skipping scan")
        return [], {}
    if curated is None:
        return _env_watchlist(), {}
    return [sym for sym, _ in curated], {sym: ac for sym, ac in curated}


def _scheduled_candidates(symbols: list[str] | tuple[str, ...], instruments: dict[str, str]) -> list[str]:
    """Only the demo supports option proposals in scheduled runs.

    Keep every underlying in the scanner. Never turn an option preference
    into a share order or spend an equity review slot on an unsupported run.
    """
    from trading_agents.mode import council_mode

    equities = [s for s in symbols if instruments.get(s) != "option"]
    if council_mode() == "demo":
        return [s for s in symbols if instruments.get(s) == "option"] + equities
    return equities


async def _account_watchlist(user_id: str) -> tuple[list[str], dict[str, str]]:
    from trading_agents.jobs.daily_cron import _load_user_watchlist

    rows = await _load_user_watchlist(user_id) or []
    return [symbol for symbol, _ in rows], dict(rows)


async def configured_watchlist(user_id: str | None = None) -> list[str]:
    if user_id is not None and _flag("USE_POSTGRES"):
        symbols, _ = await _account_watchlist(user_id)
    else:
        symbols, _ = await _watchlist_with_instruments()
    return symbols


async def _eligible_alpaca_accounts():
    """Active Alpaca accounts in the configured trading environment."""
    from trading_agents.mode import council_mode

    if council_mode() == "demo":
        return []
    now = datetime.now(UTC)
    is_paper = trading_mode() == "paper"
    rows = await get_broker_store().list_active_connections_by_broker("alpaca")
    return [
        row for row in rows
        if row.is_paper == is_paper
        and (
            row.access_token_expires_at is None
            or row.access_token_expires_at.astimezone(UTC) > now
        )
    ]


def scanner_enabled() -> bool:
    """Public wrapper — is ``SCANNER_ENABLED`` set, regardless of whether
    the trigger loop actually managed to arm (see ``trigger_loop_armed``)."""
    return _flag("SCANNER_ENABLED")


def _cron_user() -> str:
    return os.environ.get("AGENT_CRON_USER_ID", "").strip() or _FIXTURE_USER


def _scan_times(
    env: str = "COUNCIL_SCAN_TIMES_UTC", default: str = DEFAULT_SCAN_TIMES
) -> list[tuple[int, int]]:
    """Parse a scan-times env var into sorted (hour, minute) pairs."""
    raw = os.environ.get(env, "").strip() or default
    out: list[tuple[int, int]] = []
    for chunk in raw.split(","):
        chunk = chunk.strip()
        if not chunk:
            continue
        try:
            hh, mm = chunk.split(":")
            h, m = int(hh), int(mm)
        except ValueError:
            logger.warning("ignoring malformed %s entry %r", env, chunk)
            continue
        if 0 <= h <= 23 and 0 <= m <= 59:
            out.append((h, m))
        else:
            logger.warning("ignoring out-of-range scan time %r", chunk)
    if out:
        return sorted(set(out))
    h, m = default.split(",")[0].split(":")
    return [(int(h), int(m))]


IN_DEFAULT_SCAN_TIMES = "04:30"
"""10:00 IST: after the 09:15 open and its first-quarter-hour noise, with
the whole session left for the entry to fill (Kite orders are DAY)."""


ZERODHA_RECONNECT_TIME = "03:00"
"""08:30 IST: 45 minutes before the NSE open, after Kite's ~06:00 flush."""

IN_EOD_REPORT_TIME = "10:30"
"""16:00 IST: the NSE report, after the close and the NSE IV snapshot."""

IN_IV_SNAPSHOT_TIME = "10:15"
"""15:45 IST, after the 15:30 NSE close."""

IN_IV_DEFAULT_UNDERLYINGS = "NSE:NIFTY 50,NSE:NIFTY BANK"
"""Recorded whether or not they are on the watchlist: index options are
what the India desk trades, and a day not recorded cannot be recovered.
Override with IN_IV_UNDERLYINGS."""


def _kite_session(user_id: str):
    """Opens ``user_id``'s Kite client the way every other caller does
    (broker_use: decrypts the daily token, fails fast when it expired)."""
    from contextlib import asynccontextmanager

    from app.services.broker.broker_use import with_broker_client

    @asynccontextmanager
    async def _open():
        async with with_broker_client(user_id, broker="zerodha") as (client, _conn):
            yield client

    return _open


def _for_market(symbols: list[str], market: str) -> list[str]:
    from engine.risk.markets import market_of

    return [s for s in symbols if market_of(s) == market]


def _seconds_until_next(now: datetime, times: list[tuple[int, int]]) -> float:
    """Seconds from ``now`` to the next scheduled scan (today or tomorrow)."""
    candidates = [
        now.replace(hour=h, minute=m, second=0, microsecond=0) for h, m in times
    ]
    future = [c for c in candidates if c > now]
    nxt = future[0] if future else candidates[0] + timedelta(days=1)
    return max(1.0, (nxt - now).total_seconds())


def _missed_a_scan_this_session(now: datetime, times: list[tuple[int, int]]) -> bool:
    """True when a scan time already passed TODAY and the market is open
    right now, i.e. a restart landed after today's sweep and there is still
    a session to trade in. Outside market hours there is nothing to catch
    up: the next scheduled time will do."""
    from engine.features import is_us_market_open

    passed = any(now.replace(hour=h, minute=m, second=0, microsecond=0) <= now for h, m in times)
    if not passed:
        return False
    try:
        return bool(is_us_market_open(now))
    except Exception:
        return False


class CouncilScheduler:
    """Fires the daily council pass at configured UTC times."""

    def __init__(self) -> None:
        self._tasks: list[asyncio.Task[None]] = []
        self.account_status: dict[str, SimpleNamespace] = {}
        self._sweep_lock = asyncio.Lock()
        self._scanner_cooldowns: dict[str, object] = {}
        self._unavailable: set[str] = set()
        self.last_run_at: datetime | None = None
        self.last_result: dict[str, int] | str | None = None
        # Trigger-loop observability, surfaced on /health/full and, in
        # full detail, on /api/v1/scanner/status.
        self.last_scan_at: datetime | None = None
        self.last_scan_signals: int = 0
        self.last_triggered: tuple[str, ...] = ()
        self.last_scan_result: ScanResult | None = None
        """The full ``ScanResult`` from the last trigger-loop pass — signals,
        suppressed count, market_open — not just the summary counters above.
        ``scanner_status.py`` reads this rather than duplicating a second
        set of fields."""
        self.last_council_run_symbols: tuple[str, ...] = ()
        """Symbols passed to the last triggered council run specifically
        (as opposed to ``last_result``, which both loops update)."""
        self.trigger_loop_armed: bool = False
        """Whether the trigger loop is running and resolves scanners."""
        self.scanner_interval_minutes: int | None = None
        self.scanner_max_council_runs: int | None = None
        self.last_universe_refresh_at: datetime | None = None
        self.last_universe_refresh_result: dict[str, int] | str | None = None
        self.last_iv_snapshot_at: datetime | None = None
        self.last_iv_snapshot_result: dict[str, int] | str | None = None
        self.last_in_iv_snapshot_at: datetime | None = None
        self.last_in_iv_snapshot_result: dict[str, int] | str | None = None
        self.last_eod_at: datetime | None = None
        self.last_eod_result: str | None = None
        self.last_in_eod_result: str | None = None
        self.last_reconnect_result: str | None = None
        # Tier 1/2 of the Insights "symbol scan funnel" — fed by
        # daily_cron.main's optional on_sweep_scored recorder, one slot
        # shared by both loops rather than two separate ones. A triggered
        # sweep's watchlist is tiny (1-3 symbols, only what a technical
        # rule flagged) — showing it next to a ~100-symbol baseline sweep
        # with no context would read as a broken funnel, so `kind` lets
        # the frontend caption the difference honestly instead of this
        # scheduler silently preferring one loop's data over the other's.
        self.last_sweep_tally: SweepTally | None = None
        self.last_sweep_kind: Literal["baseline", "triggered"] | None = None
        self.last_sweep_tally_at: datetime | None = None

    def _record_sweep_tally(
        self, tally: SweepTally, *, kind: Literal["baseline", "triggered"],
        user_id: str | None = None
    ) -> None:
        self.last_sweep_tally = tally
        self.last_sweep_kind = kind
        self.last_sweep_tally_at = tally.generated_at
        if user_id is not None:
            status = self.account_status.setdefault(user_id, SimpleNamespace())
            status.last_sweep_tally = tally
            status.last_sweep_kind = kind
            status.last_sweep_tally_at = tally.generated_at

    def start(self) -> None:
        if self._tasks:
            return
        if _flag("USE_POSTGRES") and _flag("PAPER_EXIT_WATCH_ENABLED"):
            from app.services.notifications.exit_watch import watch

            self._tasks.append(asyncio.create_task(watch()))
        if _flag("COUNCIL_BASELINE_ENABLED", default=True):
            self._tasks.append(asyncio.create_task(self._baseline_loop()))
        else:
            logger.info("baseline sweep disabled (COUNCIL_BASELINE_ENABLED=0)")
        if _flag("SCANNER_ENABLED"):
            self._tasks.append(asyncio.create_task(self._trigger_loop()))
        else:
            logger.info("trigger loop disabled (set SCANNER_ENABLED=1 to arm it)")
        if _universe_refresh_enabled():
            self._tasks.append(asyncio.create_task(self._universe_refresh_loop()))
        else:
            logger.info("universe refresh disabled (set UNIVERSE_REFRESH_ENABLED=1 to arm it)")
        self._tasks.append(asyncio.create_task(self._desk_loop()))
        if _flag("IV_SNAPSHOT_ENABLED", default=True):
            self._tasks.append(asyncio.create_task(self._iv_snapshot_loop()))
        else:
            logger.info("IV snapshot disabled (IV_SNAPSHOT_ENABLED=0)")
        if _flag("IN_IV_SNAPSHOT_ENABLED", default=True):
            self._tasks.append(asyncio.create_task(self._in_iv_snapshot_loop()))
        else:
            logger.info("NSE IV snapshot disabled (IN_IV_SNAPSHOT_ENABLED=0)")
        if _flag("ZERODHA_RECONNECT_REMINDER_ENABLED", default=True):
            self._tasks.append(asyncio.create_task(self._zerodha_reconnect_loop()))
        else:
            logger.info("Zerodha reconnect reminder disabled")
        if _flag("IN_SWEEP_ENABLED"):
            self._tasks.append(asyncio.create_task(self._india_loop()))
        else:
            logger.info("NSE sweep disabled (IN_SWEEP_ENABLED=0; Zerodha trades real money)")
        if _flag("EOD_REPORT_ENABLED", default=True):
            self._tasks.append(asyncio.create_task(self._eod_loop()))
            self._tasks.append(asyncio.create_task(self._in_eod_loop()))
        else:
            logger.info("EOD report disabled (EOD_REPORT_ENABLED=0)")

    async def stop(self) -> None:
        for t in self._tasks:
            t.cancel()
        for t in self._tasks:
            with contextlib.suppress(asyncio.CancelledError):
                await t
        self._tasks = []

    async def _baseline_loop(self) -> None:
        times = _scan_times()
        logger.info(
            "council scheduler armed — scan times (UTC): %s",
            ", ".join(f"{h:02d}:{m:02d}" for h, m in times),
        )
        if _missed_a_scan_this_session(datetime.now(UTC), times):
            # A deploy or crash-restart after today's scan time used to
            # skip the day's sweep entirely: the loop only ever schedules
            # FUTURE times. Catch up once, now. Idempotent by construction:
            # daily_cron's dedup skips symbols already decided today (or
            # still inside the options cooldown), and the per-day/hour LLM
            # caps still bound spend.
            logger.info("council scheduler: missed today's scan while down — catching up now")
            try:
                await self._run_once()
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.exception("catch-up council scan failed — waiting for the next window")
                self.last_result = "failed"
                from app.services.notifications.ops_alerts import raise_ops_alert

                raise_ops_alert(
                    "sweep_failed",
                    user_id=None if _flag("USE_POSTGRES") else _cron_user(),
                    title="Catch-up sweep failed",
                    body=f"The restart catch-up sweep raised {type(exc).__name__}. "
                    "It will retry at the next scan time.",
                )
        while True:
            delay = _seconds_until_next(datetime.now(UTC), times)
            logger.info("next council scan in %.0f min", delay / 60)
            try:
                await asyncio.sleep(delay)
            except asyncio.CancelledError:
                raise
            try:
                await self._run_once()
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.exception("scheduled council scan failed — will retry next window")
                self.last_result = "failed"
                from app.services.notifications.ops_alerts import raise_ops_alert

                raise_ops_alert(
                    "sweep_failed",
                    user_id=None if _flag("USE_POSTGRES") else _cron_user(),
                    title="Scheduled sweep failed",
                    body=f"The baseline council sweep raised {type(exc).__name__}. "
                    "It will retry at the next scan time.",
                )
            # Guard against a scan finishing inside the same minute it
            # started, which would otherwise re-fire immediately.
            await asyncio.sleep(61)

    async def _desk_loop(self) -> None:
        """The autonomous desk, through the US session. See council.desk."""
        from app.services.council import desk

        while True:
            wait = 60
            try:
                if await desk.desk_enabled() and desk.minutes_left(datetime.now(UTC)) is not None:
                    wait = desk.interval_minutes() * 60
                    await self._run_desk_accounts()
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("desk loop failed; it will try again")
            await asyncio.sleep(wait)

    async def _run_desk_accounts(self) -> None:
        from app.services.council import desk
        from app.services.notifications.ops_alerts import raise_ops_alert
        from engine.db.session import async_session_factory

        async with self._sweep_lock:
            # The desk trades unattended, so it is only for accounts that agreed to that.
            for conn in [c for c in await _eligible_alpaca_accounts() if c.auto_approve_consent]:
                try:
                    async with council_account(
                        conn.user_id, broker="alpaca", expected_connection_id=conn.id
                    ) as (provider, _):
                        await desk.run_desk(
                            conn, provider, session_factory=async_session_factory(),
                            on_tally=partial(
                                self._record_sweep_tally, kind="baseline", user_id=conn.user_id),
                        )
                    self.last_run_at = datetime.now(UTC)
                except asyncio.CancelledError:
                    raise
                except Exception as exc:
                    logger.exception("desk run failed (user=%s)", conn.user_id)
                    raise_ops_alert(
                        "desk_failed", user_id=conn.user_id, title="Desk run failed",
                        body=f"The trading desk raised {type(exc).__name__}. "
                             "It will try again at the next run.")

    async def _india_loop(self) -> None:
        """The NSE sweep: IN_SCAN_TIMES_UTC (default 04:30 = 10:00 IST),
        NSE symbols only, gated on the NSE calendar inside the cron."""
        times = _scan_times("IN_SCAN_TIMES_UTC", IN_DEFAULT_SCAN_TIMES)
        logger.info("NSE sweep armed — scan times (UTC): %s",
                    ", ".join(f"{h:02d}:{m:02d}" for h, m in times))
        while True:
            try:
                await asyncio.sleep(_seconds_until_next(datetime.now(UTC), times))
            except asyncio.CancelledError:
                raise
            try:
                await self._run_once(market="IN")
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.exception("NSE sweep failed — will retry next window")
                from app.services.notifications.ops_alerts import raise_ops_alert

                raise_ops_alert(
                    "sweep_failed", user_id=_cron_user(), key="IN",
                    title="NSE sweep failed",
                    body=f"The NSE council sweep raised {type(exc).__name__}. "
                    "It will retry at the next scan time.",
                )
            await asyncio.sleep(61)

    # ── Universe refresh loop ────────────────────────────────────────
    #
    # Zero LLM cost — a real broker screen (list_most_active_symbols +
    # list_tradable_assets), not a council pass. Once/day is enough: the
    # tradable/fractionable/has_options facts this screens on change on
    # the order of days, not minutes (see
    # trading_agents.jobs.universe_refresh's own module docstring).

    async def _universe_refresh_loop(self) -> None:
        hour = _universe_refresh_hour()
        logger.info("universe refresh armed — fires daily at %02d:00 UTC", hour)
        while True:
            delay = _seconds_until_next(datetime.now(UTC), [(hour, 0)])
            logger.info("next universe refresh in %.0f min", delay / 60)
            try:
                await asyncio.sleep(delay)
            except asyncio.CancelledError:
                raise
            try:
                await self._run_universe_refresh_once()
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("universe refresh failed — will retry next window")
                self.last_universe_refresh_result = "failed"
            # Same same-minute re-fire guard as the baseline loop.
            await asyncio.sleep(61)

    async def _run_universe_refresh_once(self) -> None:
        api_key = os.environ.get("ALPACA_API_KEY", "").strip()
        secret_key = os.environ.get("ALPACA_SECRET_KEY", "").strip()
        if not api_key or not secret_key:
            logger.warning("universe refresh skipped — Alpaca keys not set")
            self.last_universe_refresh_result = "skipped_no_keys"
            return

        from trading_agents.jobs.universe_refresh import refresh_watchlist

        per_account = _flag("USE_POSTGRES")
        users = (
            [row.user_id for row in await _eligible_alpaca_accounts()]
            if per_account else [_cron_user()]
        )
        for user_id in users:
            try:
                result = await refresh_watchlist(user_id, api_key=api_key, secret_key=secret_key)
            except Exception:
                logger.exception("universe refresh failed (user=%s)", user_id)
                if not per_account:
                    raise
                continue
            self.last_universe_refresh_at = datetime.now(UTC)
            self.last_universe_refresh_result = result
            if per_account:
                status = self.account_status.setdefault(user_id, SimpleNamespace())
                status.last_universe_refresh_at = self.last_universe_refresh_at
                status.last_universe_refresh_result = result
            logger.info("universe refresh done: %s", result)

    # ── IV history recorder ──────────────────────────────────────────
    #
    # Zero LLM cost, one chain request per options underlying, once a
    # trading day. See trading_agents.jobs.iv_snapshot.

    async def _iv_snapshot_loop(self) -> None:
        hour = _iv_snapshot_hour()
        logger.info("IV snapshot armed — fires daily at %02d:15 UTC", hour)
        while True:
            delay = _seconds_until_next(datetime.now(UTC), [(hour, 15)])
            try:
                await asyncio.sleep(delay)
            except asyncio.CancelledError:
                raise
            try:
                await self._run_iv_snapshot_once()
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("IV snapshot failed — will retry next window")
                self.last_iv_snapshot_result = "failed"
            await asyncio.sleep(61)

    async def _run_iv_snapshot_once(self) -> None:
        from engine.features import is_us_trading_day

        today = datetime.now(UTC).date()
        if not is_us_trading_day(today):
            self.last_iv_snapshot_result = "skipped_market_holiday"
            return
        if not _flag("USE_POSTGRES"):
            self.last_iv_snapshot_result = "skipped_no_postgres"
            return
        api_key = os.environ.get("ALPACA_API_KEY", "").strip()
        secret_key = os.environ.get("ALPACA_SECRET_KEY", "").strip()
        if not api_key or not secret_key:
            self.last_iv_snapshot_result = "skipped_no_keys"
            return

        symbols, instruments = await _watchlist_with_instruments()
        # US only: an NSE underlying's chain is Kite's (_run_in_iv_snapshot_once).
        underlyings = _for_market([s for s in symbols if instruments.get(s) == "option"], "US")
        if not underlyings:
            self.last_iv_snapshot_result = "skipped_no_option_underlyings"
            return

        from trading_agents.jobs.iv_snapshot import (
            alpaca_chain_fetcher,
            postgres_writer,
            snapshot,
        )

        feed = "opra" if os.environ.get("ALPACA_OPTIONS_FEED", "").strip().lower() == "opra" else "indicative"
        result = await snapshot(
            underlyings, today,
            fetch_chain=alpaca_chain_fetcher(api_key, secret_key),
            write_rows=postgres_writer,
            feed=feed,
        )
        self.last_iv_snapshot_at = datetime.now(UTC)
        self.last_iv_snapshot_result = result
        logger.info("IV snapshot done: %s", result)

    async def _in_iv_snapshot_loop(self) -> None:
        """The NSE IV recorder: after the 15:30 IST close (default 10:15 UTC,
        IN_IV_SNAPSHOT_TIME_UTC), on NSE trading days."""
        times = _scan_times("IN_IV_SNAPSHOT_TIME_UTC", IN_IV_SNAPSHOT_TIME)
        logger.info("NSE IV snapshot armed — fires daily at %02d:%02d UTC", *times[0])
        while True:
            try:
                await asyncio.sleep(_seconds_until_next(datetime.now(UTC), times))
            except asyncio.CancelledError:
                raise
            try:
                await self._run_in_iv_snapshot_once()
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("NSE IV snapshot failed — will retry next window")
                self.last_in_iv_snapshot_result = "failed"
            await asyncio.sleep(61)

    async def _run_in_iv_snapshot_once(self) -> None:
        """One iv_history row per NSE options underlying (feed 'kite') plus
        India VIX, read through the cron user's Kite session. Read-only,
        zero LLM. Without a live Kite session (no connection, or the daily
        token not refreshed) it is a recorded skip, not an error."""
        from zoneinfo import ZoneInfo

        from engine.features.market_calendar import is_in_trading_day

        today = datetime.now(ZoneInfo("Asia/Kolkata")).date()
        if not is_in_trading_day(today):
            self.last_in_iv_snapshot_result = "skipped_market_holiday"
            return
        if not _flag("USE_POSTGRES"):
            self.last_in_iv_snapshot_result = "skipped_no_postgres"
            return

        symbols, instruments = await _watchlist_with_instruments()
        defaults = [x.strip().upper() for x in os.environ.get(
            "IN_IV_UNDERLYINGS", IN_IV_DEFAULT_UNDERLYINGS).split(",") if x.strip()]
        underlyings = sorted(set(defaults) | set(
            _for_market([x for x in symbols if instruments.get(x) == "option"], "IN")))

        factory = _kite_session(_cron_user())
        try:
            async with factory() as client:
                # Option chains and India VIX: only Zerodha has them here.
                if getattr(client, "name", "zerodha") != "zerodha":
                    raise LookupError("the connected Indian broker has no option chains")
        except Exception as exc:
            logger.info("NSE IV snapshot skipped: no usable Kite session (%s)", type(exc).__name__)
            self.last_in_iv_snapshot_result = "skipped_no_kite_session"
            return

        from trading_agents.jobs.iv_snapshot import (
            india_vix_row,
            kite_chain_fetcher,
            postgres_writer,
            snapshot,
        )

        result = await snapshot(
            underlyings, today, fetch_chain=kite_chain_fetcher(factory),
            write_rows=postgres_writer, feed="kite",
        )
        try:
            vix = await india_vix_row(factory, today)
        except Exception:
            logger.warning("NSE IV snapshot: India VIX quote failed", exc_info=True)
            vix = None
        if vix is not None:
            await postgres_writer([vix])
        result = {**result, "india_vix": 1 if vix is not None else 0}
        self.last_in_iv_snapshot_at = datetime.now(UTC)
        self.last_in_iv_snapshot_result = result
        logger.info("NSE IV snapshot done: %s", result)

    async def _eod_loop(self) -> None:
        hour = _eod_report_hour()
        logger.info("EOD report armed — fires daily at %02d:15 UTC", hour)
        while True:
            delay = _seconds_until_next(datetime.now(UTC), [(hour, 15)])
            try:
                await asyncio.sleep(delay)
            except asyncio.CancelledError:
                raise
            try:
                await self._run_eod_once()
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("EOD report failed — will retry next window")
                self.last_eod_result = "failed"
            await asyncio.sleep(61)

    async def _run_eod_once(self) -> None:
        from engine.features import is_us_trading_day

        today = datetime.now(UTC).date()
        if not is_us_trading_day(today):
            self.last_eod_result = "skipped_market_holiday"
            return
        if not _flag("USE_POSTGRES"):
            self.last_eod_result = "skipped_no_postgres"
            return

        from app.services.council.eod_report import run_eod
        from engine.db import async_session_factory

        accounts = await _eligible_alpaca_accounts()
        if not accounts:
            self.last_eod_result = "skipped_no_accounts"
            return
        factory = async_session_factory()
        sent = failures = 0
        for conn in accounts:
            try:
                report = await run_eod(
                    user_id=conn.user_id, session_factory=factory, day=today, skip_if_empty=True
                )
            except Exception:
                logger.exception("EOD report failed (user=%s)", conn.user_id)
                failures += 1
                continue
            if report is None:
                failures += 1
            elif report.delivered:
                sent += 1
        self.last_eod_at = datetime.now(UTC)
        self.last_eod_result = (
            "report_failed" if failures else "sent" if sent else "skipped_no_activity"
        )

    async def _zerodha_reconnect_loop(self) -> None:
        """08:30 IST (03:00 UTC, ZERODHA_RECONNECT_TIME_UTC) on NSE trading
        days: remind every Zerodha user whose daily token has expired to
        log in before the 09:15 open. Kite flushes tokens around 06:00 IST
        and has no refresh token, so without the login the India desk does
        nothing that day and its open positions go unwatched."""
        times = _scan_times("ZERODHA_RECONNECT_TIME_UTC", ZERODHA_RECONNECT_TIME)
        logger.info("Zerodha reconnect reminder armed — fires at %02d:%02d UTC", *times[0])
        while True:
            try:
                await asyncio.sleep(_seconds_until_next(datetime.now(UTC), times))
            except asyncio.CancelledError:
                raise
            try:
                await self._run_zerodha_reconnect_once()
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("Zerodha reconnect reminder failed — will retry tomorrow")
                self.last_reconnect_result = "failed"
            await asyncio.sleep(61)

    async def _run_zerodha_reconnect_once(self) -> None:
        from app.services.council.eod_report import market_today
        from engine.features.market_calendar import is_in_trading_day

        if not is_in_trading_day(market_today("IN")):
            self.last_reconnect_result = "skipped_market_holiday"
            return
        if not _flag("USE_POSTGRES"):
            self.last_reconnect_result = "skipped_no_postgres"
            return
        from app.services.notifications.notifications import send_zerodha_reconnect_reminders

        sent = await send_zerodha_reconnect_reminders()
        self.last_reconnect_result = f"sent {sent}"

    async def _in_eod_loop(self) -> None:
        """The NSE daily report: after the 15:30 IST close (default 10:30
        UTC = 16:00 IST, IN_EOD_REPORT_TIME_UTC), in rupees."""
        times = _scan_times("IN_EOD_REPORT_TIME_UTC", IN_EOD_REPORT_TIME)
        logger.info("NSE EOD report armed — fires daily at %02d:%02d UTC", *times[0])
        while True:
            try:
                await asyncio.sleep(_seconds_until_next(datetime.now(UTC), times))
            except asyncio.CancelledError:
                raise
            try:
                await self._run_in_eod_once()
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("NSE EOD report failed — will retry next window")
                self.last_in_eod_result = "failed"
            await asyncio.sleep(61)

    async def _run_in_eod_once(self) -> None:
        from app.services.council.eod_report import market_today, run_eod
        from engine.features.market_calendar import is_in_trading_day

        today = market_today("IN")
        if not is_in_trading_day(today):
            self.last_in_eod_result = "skipped_market_holiday"
            return
        if not _flag("USE_POSTGRES"):
            self.last_in_eod_result = "skipped_no_postgres"
            return

        from engine.db import async_session_factory

        report = await run_eod(
            user_id=_cron_user(), session_factory=async_session_factory(), day=today,
            market="IN", skip_if_empty=True, kite_client_factory=_kite_session(_cron_user()),
        )
        if report is None:
            self.last_in_eod_result = "report_failed"
        else:
            self.last_in_eod_result = "sent" if report.delivered else "skipped_no_activity"

    # ── Trigger loop ─────────────────────────────────────────────────
    #
    # Cheap deterministic scan → council only on a named trigger. The
    # scanner does no LLM work, so this can run every few minutes; the
    # expensive part fires only when a rule actually trips.

    async def _trigger_loop(self) -> None:
        from engine.scanner import scanner_from_env

        per_account = _flag("USE_POSTGRES")
        scanner = None if per_account else scanner_from_env()
        if scanner is None and not per_account:
            logger.warning(
                "SCANNER_ENABLED=1 but Alpaca data keys are missing — "
                "trigger loop not started"
            )
            return

        interval_minutes = _int_env("SCANNER_INTERVAL_MINUTES", 5)
        max_runs = _int_env("SCANNER_MAX_COUNCIL_RUNS", 3)
        interval = interval_minutes * 60
        # Postgres resolves each scanner's market-data client when it
        # opens that account. The legacy scanner is available immediately.
        self.trigger_loop_armed = True
        self.scanner_interval_minutes = interval_minutes
        self.scanner_max_council_runs = max_runs
        logger.info(
            "trigger loop armed — scanning every %d min, max %d council runs per scan",
            interval // 60, max_runs,
        )

        while True:
            try:
                await asyncio.sleep(interval)
            except asyncio.CancelledError:
                raise
            try:
                if per_account:
                    await self._run_alpaca_accounts(max_runs=max_runs)
                else:
                    await self._scan_once(scanner, max_runs)
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("scan failed — retrying next interval")

    async def _scan_once(
        self, scanner: object, max_runs: int, *,
        user_id: str | None = None, watchlist: tuple[list[str], dict[str, str]] | None = None,
        feature_provider=None,
    ) -> None:
        """One deterministic scan; council runs only for triggered symbols."""
        from trading_agents.jobs.daily_cron import SymbolScanContext
        from trading_agents.jobs.daily_cron import main as cron_main

        symbols, instruments = watchlist if watchlist is not None else await _watchlist_with_instruments()
        result = await scanner.scan(symbols)  # type: ignore[attr-defined]

        self.last_scan_at = result.scanned_at
        self.last_scan_signals = len(result.signals)
        self.last_scan_result = result
        if user_id is not None:
            status = self.account_status.setdefault(user_id, SimpleNamespace())
            status.last_scan_result = result
            status.last_scan_at = result.scanned_at

        if not result.market_open:
            logger.debug("scan skipped — market closed")
            return

        triggered = result.triggered_symbols
        self.last_triggered = triggered
        if not triggered:
            logger.debug(
                "scan clean — %d symbols, no triggers (%d suppressed by cooldown)",
                len(result.symbols_scanned), len(result.suppressed),
            )
            return

        candidates = _scheduled_candidates(triggered, instruments)
        selected = candidates[:max_runs]
        if not selected:
            self.last_council_run_symbols = ()
            if user_id is not None:
                status.last_council_run_symbols = ()
            return
        if len(candidates) > max_runs:
            logger.warning(
                "%d eligible triggers, running %d (SCANNER_MAX_COUNCIL_RUNS): %s",
                len(candidates), len(selected), ", ".join(selected),
            )

        # Hand the council WHY it was woken, so the analysts see the named
        # rule rather than arriving with no more context than a sweep.
        scan_context = {
            sym: SymbolScanContext(
                signals=result.signals_for(sym),
                relative_strength_rank=result.relative_strength.get(sym),
            )
            for sym in selected
        }
        for sym in selected:
            rules = ", ".join(s.trigger_rule for s in result.signals_for(sym))
            logger.info("triggered council run: %s (%s)", sym, rules)

        self.last_council_run_symbols = tuple(selected)
        started = datetime.now(UTC)
        # force is the operator's "run it anyway" — it would skip BOTH the
        # calendar gate AND the once-per-(user, symbol, day) dedup check in
        # daily_cron, which would let a triggered run double-spend LLM cost
        # on a symbol the baseline sweep (or an earlier trigger) already
        # decided today. That's not what we want here.
        #
        # skip_calendar_gate skips ONLY the calendar check: ``result``
        # above already came from a market-hours-gated scan (market_open
        # was just checked), so that gate is redundant for this call — but
        # the dedup guard must still run, because it's what keeps the
        # once-per-symbol-per-day cap uniform whether a symbol was decided
        # by the baseline sweep or by an earlier trigger this same day.
        code = await cron_main(
            user_id or _cron_user(),
            selected,
            force=False,
            skip_calendar_gate=True,
            skip_ghost_eval=True,
            skip_reflect=True,
            scan_context=scan_context,
            instrument_by_symbol=instruments,
            on_sweep_scored=lambda t: self._record_sweep_tally(t, kind="triggered", user_id=user_id),
            **({"feature_provider": feature_provider} if feature_provider is not None else {}),
        )
        self.last_run_at = started
        self.last_result = {"exit_code": code, "symbols": len(selected), "triggered": 1}
        if user_id is not None:
            status.last_run_at = started
            status.last_council_run_symbols = tuple(selected)

    async def _run_alpaca_accounts(self, *, max_runs: int | None = None) -> None:
        """Run each opted-in account independently on its own active US watchlist."""
        from app.services.broker.broker_use import BrokerUnavailableError
        from app.services.council.desk import desk_enabled
        from engine.features import is_us_trading_day
        from engine.scanner import scanner_from_env
        from trading_agents.jobs.daily_cron import main as cron_main

        if not is_us_trading_day(datetime.now(UTC).date()):
            return
        async with self._sweep_lock:
            accounts = await _eligible_alpaca_accounts()
            if await desk_enabled():  # It replaces both passes for the accounts it trades.
                accounts = [c for c in accounts if not c.auto_approve_consent]
            for conn in accounts:
                try:
                    symbols, instruments = await _account_watchlist(conn.user_id)
                    symbols = _for_market(symbols, "US")
                    if max_runs is None:
                        symbols = _scheduled_candidates(symbols, instruments)
                    if not symbols:
                        continue
                    async with council_account(
                        conn.user_id, broker="alpaca", expected_connection_id=conn.id
                    ) as (provider, data_client):
                        if max_runs is not None:
                            scanner = scanner_from_env(
                                alpaca_data_client=data_client,
                                cooldown=self._scanner_cooldowns.get(conn.id),
                            )
                            if scanner is None:
                                continue
                            self._scanner_cooldowns[conn.id] = scanner.cooldown
                            await self._scan_once(
                                scanner,
                                max_runs,
                                user_id=conn.user_id,
                                watchlist=(symbols, instruments),
                                feature_provider=provider,
                            )
                            continue
                        from engine.prices.alpaca import AlpacaPriceProvider

                        equity_prices = (
                            AlpacaPriceProvider("", "", client=data_client)
                            if data_client is not None else None
                        )
                        self.last_run_at = datetime.now(UTC)
                        code = await cron_main(
                            conn.user_id,
                            symbols,
                            force=False,
                            instrument_by_symbol=instruments,
                            skip_reflect=True,
                            feature_provider=provider,
                            equity_prices=equity_prices,
                            on_sweep_scored=partial(
                                self._record_sweep_tally, kind="baseline", user_id=conn.user_id
                            ),
                        )
                        self.last_result = {"exit_code": code, "symbols": len(symbols)}
                except asyncio.CancelledError:
                    raise
                except BrokerUnavailableError as exc:
                    # Said once per connection. A traceback every five minutes for a
                    # disconnected account buried the errors that mattered.
                    if conn.id not in self._unavailable:
                        self._unavailable.add(conn.id)
                        logger.warning("council account skipped (user=%s): %s", conn.user_id, exc)
                except Exception:
                    logger.exception("council account sweep failed (user=%s)", conn.user_id)

    async def _run_once(self, market: str = "US") -> None:
        """One full watchlist pass over ``market``'s symbols. Delegates to the
        existing cron entry point.

        ``daily_cron.main`` owns the market-calendar gate, the per-symbol
        idempotency check, the push notification, and the ghost/reflection
        follow-ups — this only decides *when*.
        """
        if market == "US" and _flag("USE_POSTGRES"):
            await self._run_alpaca_accounts()
            return

        from trading_agents.jobs.daily_cron import main as cron_main

        user_id = _cron_user()
        watchlist, instruments = await _watchlist_with_instruments()
        # Each market is swept in its own session on its own calendar: an
        # NSE symbol swept at the US scan time (19:30 IST) would draft an
        # order NSE cannot fill until tomorrow, on today's stale close.
        watchlist = _for_market(watchlist, market)
        if not watchlist:
            logger.info("council scan (%s): no symbols for this market", market)
            return

        logger.info("council scan (%s) starting — %d symbols", market, len(watchlist))
        started = datetime.now(UTC)
        code = await cron_main(
            user_id, watchlist, force=False, instrument_by_symbol=instruments,
            on_sweep_scored=lambda t: self._record_sweep_tally(t, kind="baseline"),
            market=market,
        )
        self.last_run_at = started
        self.last_result = {"exit_code": code, "symbols": len(watchlist)}
        logger.info("council scan finished — exit=%s", code)


_scheduler: CouncilScheduler | None = None


def get_council_scheduler() -> CouncilScheduler | None:
    """The running scheduler, or None when it was never started."""
    return _scheduler


def start_council_scheduler() -> CouncilScheduler | None:
    """Start the scheduler when enabled. Returns it, or None when off."""
    global _scheduler
    if not _enabled():
        logger.info(
            "council scheduler disabled (set COUNCIL_SCHEDULER_ENABLED=1 to arm it)"
        )
        return None
    if _scheduler is None:
        _scheduler = CouncilScheduler()
        _scheduler.start()
    return _scheduler


async def stop_council_scheduler() -> None:
    global _scheduler
    if _scheduler is not None:
        await _scheduler.stop()
        _scheduler = None
