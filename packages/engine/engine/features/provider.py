"""RealFeatureProvider — assembles the council's feature dict from live data.

Same shape as ``trading_agents.features.synthetic_features`` so the agents
and prompts don't change:

    {symbol, horizon, universe, last_price, portfolio_equity,
     technicals{...}, macro{...}, fundamentals{...}?}

Sources:
  - technicals + last_price : Alpaca split-adjusted daily bars → ``compute_technicals``
  - quant                   : the same bars + SPY → ``compute_quant``
                              (realized/Parkinson/Garman-Klass vol, Sharpe,
                              Sortino, max drawdown, beta + correlation to
                              SPY, skew/kurtosis, standardized price z-score)
  - news                    : OPTIONAL Alpaca /v1beta1/news → deterministic
                              coverage stats + sanitized headlines.
  - liquidity               : OPTIONAL Alpaca snapshot → bid/ask spread,
                              gated hard (see ``microstructure``) so an
                              after-hours IEX quote never becomes a number
  - events                  : OPTIONAL Alpaca corporate actions → ex-div /
                              split inside the holding horizon
  - asset                   : OPTIONAL broker asset record → shortable +
                              easy_to_borrow. REQUIRED for any short: the
                              ``shortable_check`` risk rule vetoes when it
                              is missing.
  - options_context         : OPTIONAL (Phase A). ``iv_rank``/``atm_iv``/
                              ``term_structure_slope``/``days_to_earnings``
                              (all ``None`` until a real options-analytics
                              source is wired — see
                              ``MinimalOptionsContextProvider``), plus
                              ALWAYS-populated ``data_delay_minutes``/
                              ``feed_type`` for the UI's "delayed data"
                              badge.
  - macro                   : FRED (VIX / 10y / dollar) + SPY relative strength
  - portfolio_equity        : injected ``equity_resolver`` (latest reconciler
                              snapshot in production); falls back to the
                              100k fixture with a loud log
  - fundamentals            : OPTIONAL ``FundamentalsProvider``. When absent
                              the key is OMITTED ENTIRELY — never synthetic
                              numbers — and the Router drops the Fundamental
                              Analyst for the run (it has nothing real to
                              read).

``feature_provider_from_env()`` is the factory the cron/API use: real
provider when Alpaca data keys exist, else None (caller falls back to
synthetic for dev, or hard-fails under AGENTS_REQUIRE_REAL_DATA).
"""

from __future__ import annotations

import asyncio
import logging
import os
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from functools import lru_cache
from typing import Any, Protocol, runtime_checkable

from engine.features.bars import DEFAULT_LOOKBACK_DAYS, AlpacaDailyBarsProvider, BarsProvider
from engine.features.corporate_actions import (
    AlpacaCorporateActionsProvider,
    CorporateActionsProvider,
    compute_corporate_actions,
    corporate_actions_provider_from_env,
)
from engine.features.earnings import (
    EarningsCalendar,
    FinnhubEarningsCalendar,
    earnings_calendar_from_env,
)
from engine.features.fundamentals import EdgarFundamentals, fundamentals_from_env
from engine.features.macro import compute_macro
from engine.features.microstructure import (
    AlpacaSnapshotProvider,
    QuoteProvider,
    snapshot_provider_from_env,
)
from engine.features.news import FETCH_LIMIT as NEWS_FETCH_LIMIT
from engine.features.news import (
    AlpacaNewsProvider,
    NewsProvider,
    compute_news,
    news_provider_from_env,
)
from engine.features.patterns import PatternBlock, detect_patterns
from engine.features.quant import QuantFeatures, compute_quant
from engine.features.technicals import DailyBar, InsufficientBarsError, compute_technicals
from engine.risk.markets import BROKER_FOR_MARKET, market_for_broker, market_of

logger = logging.getLogger("engine.features.provider")

DEFAULT_EQUITY_FALLBACK = 100_000.0

# Benchmark history pulled for the quant block's beta/correlation. The same
# window as the symbol's own bars, so the prefetch cache serves both.
SPY_LOOKBACK_DAYS = DEFAULT_LOOKBACK_DAYS

# Time stop per horizon — mirrors the Drafter's map. The corporate-action
# block asks "does anything land while we would still be holding", so the
# horizon has to be the same number the exit plan promises.
HOLD_DAYS_BY_HORIZON: dict[str, int] = {
    "intraday": 1,
    "short": 5,
    "mid": 10,
    "long": 20,
}


@runtime_checkable
class FundamentalsProvider(Protocol):
    """Real financial statements, or None when the symbol is not covered."""

    name: str

    async def fetch(self, symbol: str) -> dict[str, Any] | None: ...


@runtime_checkable
class AssetInfoProvider(Protocol):
    """Seam for the broker's asset record (shortable / easy-to-borrow).

    Separated from the bars provider because it is a TRADING-API question,
    not a market-data one, and because the risk engine's short rules treat
    a missing answer as a veto — that has to be an explicit dependency, not
    an incidental one.
    """

    name: str

    async def fetch(self, symbol: str) -> dict[str, Any] | None: ...


@runtime_checkable
class OptionsContextProvider(Protocol):
    """Seam for a real options-market data source (IV rank, term structure,
    days-to-earnings vs. the underlying's own history).

    Same optional/failure-tolerant contract as ``FundamentalsProvider``/
    ``AssetInfoProvider`` above: returns the ``options_context`` block or
    None. No real market-data-backed implementation ships yet — see
    ``MinimalOptionsContextProvider`` below — because no real IV-rank/term-
    structure source is wired anywhere in this repo as of Phase A. Building
    one is a follow-up; this seam exists so it can slot in without another
    ``_optional_blocks`` change.
    """

    name: str

    async def fetch(self, symbol: str) -> dict[str, Any] | None: ...


# Always-populated regardless of what the rest of the block knows. These
# describe the DATA FEED itself, not a per-symbol fact that could be
# legitimately unknown, and the UI's "delayed data" badge reads them.
# Resolved from the SAME env var the broker uses to pick the feed
# (`broker.alpaca._default_options_feed`), so the badge cannot claim
# "15 min delayed" once the account is on real-time OPRA, or the reverse.
def _options_feed_quality() -> tuple[int, str]:
    if os.environ.get("ALPACA_OPTIONS_FEED", "").strip().lower() == "opra":
        return 0, "opra_realtime"
    return 15, "indicative_delayed"


class MinimalOptionsContextProvider:
    """The always-populated feed-quality fields, ``days_to_earnings`` when
    an earnings calendar is configured (``FINNHUB_API_KEY``), and ``None``
    for what still needs an IV-history source (``iv_rank``, ``atm_iv``,
    ``term_structure_slope``). Deliberately not synthetic: a fabricated IV
    rank would be worse than an absent one, since nothing downstream could
    tell a real number from a guess.
    """

    name = "options-context-minimal"

    def __init__(self, earnings: EarningsCalendar | None = None) -> None:
        self._earnings = earnings

    async def fetch(self, symbol: str) -> dict[str, Any]:
        delay, feed = _options_feed_quality()
        details: dict[str, Any] = {"days_to_earnings": None}
        if self._earnings is not None:
            today = datetime.now(UTC).date()
            if isinstance(self._earnings, FinnhubEarningsCalendar):
                details.update(await self._earnings.details(symbol, today))
            else:
                nxt = await self._earnings.next_earnings(symbol, today)
                if nxt is not None:
                    details["days_to_earnings"] = (nxt - today).days
        return {
            "iv_rank": None,
            "atm_iv": None,
            "term_structure_slope": None,
            **details,
            "data_delay_minutes": delay,
            "feed_type": feed,
        }


class AlpacaAssetInfoProvider:
    """``broker.alpaca.lookup_asset`` → the ``asset`` feature block.

    Cached per symbol for the process lifetime: listing status and borrow
    eligibility change on the order of days, and the daily cron is a fresh
    process per run.
    """

    name = "alpaca-asset"

    def __init__(
        self, api_key: str = "", secret_key: str = "", *,
        lookup: Callable[[str], Awaitable[Any]] | None = None,
    ) -> None:
        self._lookup = lookup
        self._api_key = api_key
        self._secret_key = secret_key
        self._cache: dict[str, dict[str, Any] | None] = {}

    async def fetch(self, symbol: str) -> dict[str, Any] | None:
        sym = symbol.upper()
        if sym in self._cache:
            return self._cache[sym]

        from broker.alpaca import lookup_asset

        info = (
            await self._lookup(sym) if self._lookup is not None
            else await lookup_asset(sym, api_key=self._api_key, secret_key=self._secret_key)
        )
        block: dict[str, Any] | None = None
        if info is not None:
            block = {
                "tradable": info.tradable,
                "fractionable": info.fractionable,
                "shortable": info.shortable,
                "easy_to_borrow": info.easy_to_borrow,
                "name": info.name,
            }
        self._cache[sym] = block
        return block


# Inputs are immutable OHLCV snapshots. Computation can be reused across
# accounts only after each provider has independently obtained the same data.
# No identity, positions, risk settings or mutable feature blocks are cached.
@lru_cache(maxsize=128)
def _indicators(
    snapshot: tuple[DailyBar, ...],
) -> tuple[tuple[tuple[str, Any], ...], PatternBlock]:
    bars = list(snapshot)
    technicals = compute_technicals(bars)
    patterns = detect_patterns(
        bars,
        atr=float(technicals["atr_14"]),
        trend_regime=str(technicals["trend_regime"]),
    )
    return tuple(technicals.items()), patterns


@lru_cache(maxsize=128)
def _relative_statistics(
    snapshot: tuple[DailyBar, ...], benchmark: tuple[DailyBar, ...],
) -> QuantFeatures:
    return compute_quant(list(snapshot), benchmark_bars=list(benchmark))


@dataclass
class RealFeatureProvider:
    bars: BarsProvider
    fred_api_key: str | None = None
    fundamentals: FundamentalsProvider | None = None
    equity_resolver: Callable[..., Awaitable[float | None]] | None = None
    execution_account: dict[str, Any] | None = None
    universe: str = "US"
    news: NewsProvider | None = None
    quotes: QuoteProvider | None = None
    corporate_actions: CorporateActionsProvider | None = None
    asset_info: AssetInfoProvider | None = None
    options_context: OptionsContextProvider | None = None

    strategy_pauses: dict[str, str] | None = None

    def bind_alpaca_account(self, client: Any, *, shared_data: bool) -> None:
        """Bind optional reads to this verified account for the current run only.

        An operator may supply shared market data, but borrow eligibility must
        always come from the trading account. Never retry on another account.
        """
        lookup = getattr(client, "get_asset_info", None)
        self.asset_info = AlpacaAssetInfoProvider(lookup=lookup) if lookup else None
        if shared_data:
            return
        stock = getattr(client, "stock_data_client", None)
        news = getattr(client, "news_client", None)
        auth = getattr(client, "corporate_actions_auth", None)
        connection_id = (self.execution_account or {}).get("connection_id")
        self.quotes = AlpacaSnapshotProvider("", "", client=stock) if stock else None
        self.news = AlpacaNewsProvider("", "", client=news) if news else None
        self.corporate_actions = (
            AlpacaCorporateActionsProvider(auth=auth, connection_id=connection_id)
            if auth and connection_id else None
        )

    async def __call__(self, symbol: str, horizon: str = "short") -> dict[str, Any]:
        sym = symbol.upper()
        market = market_of(sym)
        bars = await self.bars.daily_bars(sym)
        if not bars:
            raise InsufficientBarsError(f"no daily bars available for {sym}")
        snapshot = tuple(bars)
        technicals, patterns = _indicators(snapshot)
        # A full year+ of bars, not 60: the quant block regresses
        # this symbol against its market's benchmark over a 63-day window
        # and z-scores ATR against a year of its own history. A 60-day pull
        # would leave beta/correlation permanently None. Provider-cached, so
        # the longer window costs one request per process, not one per
        # symbol. An NSE symbol regresses against NIFTY 50, not SPY.
        spy_bars = await self.bars.daily_bars(
            BENCHMARK_BY_MARKET[market], lookback_days=SPY_LOOKBACK_DAYS
        )

        quant = _relative_statistics(snapshot, tuple(spy_bars))
        if market == "US":
            macro = await compute_macro(
                fred_api_key=self.fred_api_key, symbol_bars=bars, spy_bars=spy_bars
            )
        else:
            # FRED's VIX / US 10y / dollar index describe the US market.
            # Feeding them to an NSE thesis would be wrong, not just weak.
            macro = {"market": market, "available": False,
                     "reason": "US macro (FRED) does not apply; India macro is not wired"}

        equity: float | None = None
        if self.equity_resolver is not None:
            try:
                # The connected account's own broker when it trades this
                # market (groww and indmoney book under their own names).
                book = (self.execution_account or {}).get("broker")
                if not book or market_for_broker(book) != market:
                    book = BROKER_FOR_MARKET[market]
                equity = await _resolve_equity(self.equity_resolver, book)
            except Exception:
                logger.exception("features: equity resolver failed — using fallback")
        equity_source = "fixture" if equity is None else "account"
        if equity is None:
            logger.warning(
                "features: no real portfolio equity available — sizing will use "
                "the %.0f fixture. Wire an equity_resolver before real trading.",
                DEFAULT_EQUITY_FALLBACK,
            )
            equity = DEFAULT_EQUITY_FALLBACK

        # News, quote liquidity, corporate actions, the asset/borrow record
        # and the options context are all Alpaca reads: US only.
        extras = await self._optional_blocks(sym, horizon, bars[-1].close) if market == "US" else {}

        features: dict[str, Any] = {
            "symbol": sym,
            "horizon": horizon,
            "universe": market,
            "last_price": bars[-1].close,
            "price_day": bars[-1].day.isoformat(),
            "strategy_pauses": self.strategy_pauses or {},
            "portfolio_equity": equity,
            "portfolio_equity_source": equity_source,
            "technicals": dict(technicals),
            "quant": quant.as_dict(),
            "patterns": patterns.as_dict(),
            "macro": macro,
            # An NSE decision names the broker whose candles it read.
            "feature_source": "alpaca" if market == "US" else getattr(
                self.bars, "source_for", lambda _symbol: "kite")(sym),
            **extras,
        }

        if market == "US":
            feed = getattr(getattr(self.bars, "us", self.bars), "feed", None)
            if feed:
                features["stock_feed"] = feed
        if self.execution_account is not None:
            features["execution_account"] = dict(self.execution_account)

        if self.fundamentals is not None and market == "US":
            try:
                if isinstance(self.fundamentals, EdgarFundamentals):
                    fund = await self.fundamentals.fetch_as_of(sym, bars[-1].day + timedelta(days=1))
                else:
                    fund = await self.fundamentals.fetch(sym)
            except Exception:
                logger.exception("features: fundamentals fetch failed for %s", sym)
                fund = None
            if fund:
                features["fundamentals"] = fund
        # NOTE: no fundamentals key at all when there's no real source.
        # The Router post-filter drops the Fundamental Analyst for this run.

        return features


    async def _optional_blocks(
        self, symbol: str, horizon: str, last_price: float
    ) -> dict[str, Any]:
        """News / liquidity / corporate-action / asset blocks, gathered concurrently.

        Every one of these is OPTIONAL and independently failure-tolerant.
        A provider that raises contributes no key at all rather than a
        half-filled one — the same rule the fundamentals block follows, and
        for the same reason: a downstream reader must be able to treat
        "key absent" as "we do not know", never as "we know it is zero".

        The four are gathered rather than awaited in sequence: they are
        four independent HTTP round-trips against the same host, and doing
        them serially would add most of a second to every symbol.
        """
        jobs: list[tuple[str, Any]] = []
        if self.news is not None:
            jobs.append(("news", self.news.fetch(symbol)))
        if self.quotes is not None:
            jobs.append(("liquidity", self.quotes.liquidity(symbol)))
        if self.corporate_actions is not None:
            jobs.append(("events", self.corporate_actions.fetch(symbol)))
        if self.asset_info is not None:
            jobs.append(("asset", self.asset_info.fetch(symbol)))
        if self.options_context is not None:
            jobs.append(("options_context", self.options_context.fetch(symbol)))
        if not jobs:
            return {}

        results = await asyncio.gather(
            *(job for _, job in jobs), return_exceptions=True
        )
        out: dict[str, Any] = {}
        for (key, _), result in zip(jobs, results, strict=True):
            if key == "news" and (isinstance(result, BaseException) or result is None):
                # Failed, as opposed to "no headlines": the key stays absent
                # elsewhere, so say so explicitly for the hybrid event veto.
                out["news_unavailable"] = True
            if isinstance(result, BaseException):
                logger.warning(
                    "features: %s block unavailable for %s (%s) — omitting the key",
                    key, symbol, type(result).__name__,
                )
                continue
            if key == "news" and result is not None:
                out["news"] = compute_news(
                    result, truncated=len(result) >= NEWS_FETCH_LIMIT
                ).as_dict()
            elif key == "liquidity":
                out["liquidity"] = result.as_dict()
            elif key == "events" and result is not None:
                out["events"] = compute_corporate_actions(
                    result,
                    horizon_days=HOLD_DAYS_BY_HORIZON.get(horizon, 5),
                    last_price=last_price,
                ).as_dict()
            elif key == "asset" and result is not None:
                out["asset"] = result
            elif key == "options_context" and result is not None:
                out["options_context"] = result
        options = out.get("options_context", {})
        if options.get("next_earnings_date") or options.get("last_earnings_date"):
            events = out.setdefault("events", {})
            for field in ("next_earnings_date", "days_to_earnings", "earnings_hour",
                          "last_earnings_date", "eps_actual", "eps_estimate", "eps_surprise_pct"):
                if options.get(field) is not None:
                    events[field] = options[field]
            if options.get("days_to_earnings") is not None:
                events["earnings_date_known"] = True
                events["earnings_in_horizon"] = options["days_to_earnings"] <= HOLD_DAYS_BY_HORIZON.get(horizon, 5)
        return out


BENCHMARK_BY_MARKET: dict[str, str] = {"US": "SPY", "IN": "NSE:NIFTY 50"}


async def _resolve_equity(resolver: Callable[..., Awaitable[float | None]], source: str):
    """The account equity for ``source``'s market. A resolver that takes
    ``source`` gets it: a user with Alpaca AND Zerodha has a USD and an INR
    account, and sizing an NSE trade off the USD figure would be wrong by
    the exchange rate. An older no-argument resolver still works."""
    import inspect

    if "source" in inspect.signature(resolver).parameters:
        return await resolver(source=source)
    return await resolver()


def feature_provider_from_env(
    *,
    equity_resolver: Callable[..., Awaitable[float | None]] | None = None,
    fundamentals: FundamentalsProvider | None = None,
    kite_client_factory: Any = None,
    alpaca_data_client: Any = None,
    execution_account: dict[str, Any] | None = None,
) -> RealFeatureProvider | None:
    """Real provider when Alpaca data keys are set; otherwise None.

    The same keys entitle every optional block, so they all come along —
    news, quote-derived liquidity, corporate actions, and the asset/borrow
    record. Nothing here costs extra; the reason they were not wired before
    is that nobody had written the deterministic reducers.
    """
    api_key = os.environ.get("ALPACA_API_KEY", "").strip()
    secret = os.environ.get("ALPACA_SECRET_KEY", "").strip()
    if alpaca_data_client is None and not (api_key and secret):
        return None
    fred_key = os.environ.get("FRED_API_KEY", "").strip() or None
    from engine.features.kite_bars import KiteDailyBarsProvider, MarketRoutedBarsProvider

    us_bars = AlpacaDailyBarsProvider(api_key, secret, client=alpaca_data_client)
    return RealFeatureProvider(
        # NSE/NFO symbols read Kite (docs/PLAN_ZERODHA.md Z2) when a Kite
        # client can be opened; every other symbol reads Alpaca as before.
        bars=MarketRoutedBarsProvider(
            us_bars,
            KiteDailyBarsProvider(kite_client_factory) if kite_client_factory else None,
        ),
        fred_api_key=fred_key,
        fundamentals=fundamentals if fundamentals is not None else fundamentals_from_env(),
        equity_resolver=equity_resolver,
        execution_account=execution_account,
        news=news_provider_from_env(),
        quotes=snapshot_provider_from_env(),
        corporate_actions=corporate_actions_provider_from_env(),
        asset_info=AlpacaAssetInfoProvider(api_key, secret) if api_key and secret else None,
        # Unconditional, like every sibling slot above — the block itself
        # is cheap (no real network call yet, see MinimalOptionsContextProvider)
        # and its always-populated feed-quality fields are meant to be
        # available whenever features are, not gated behind ALLOW_OPTIONS.
        # Whether a run actually ACTS on days_to_earnings is the Drafter's
        # ALLOW_OPTIONS + instrument_preference gate, not this provider's.
        options_context=MinimalOptionsContextProvider(earnings=earnings_calendar_from_env()),
    )
