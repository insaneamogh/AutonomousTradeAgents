"""What the Indian cash-equity adapters share (Groww, INDmoney).

Both trade NSE/BSE delivery (CNC) only: no F&O, no brackets, no GTC. Symbols
are ``EXCHANGE:TRADINGSYMBOL`` as in ``broker.zerodha``; prices are rupees.
Neither broker has a sandbox, so ``refuse_if_paper`` is the one place that
keeps paper mode from reaching a real order: every adapter (Zerodha too)
calls it before any request that places, changes or cancels an order.
"""

from __future__ import annotations

import hashlib
import os
from collections.abc import Awaitable, Callable, Iterable
from datetime import datetime, timedelta
from typing import Any

import httpx

from broker.base import BrokerInterface
from broker.types import (
    OccSymbol,
    Order,
    OrderRequest,
    OrderStatus,
    OrderType,
    Position,
    Side,
    TimeInForce,
)
from broker.zerodha import split_symbol

_TRUE = ("1", "true", "yes", "on")
_CASH_EXCHANGES = ("NSE", "BSE")


def india_paper_enabled() -> bool:
    """INDIA_PAPER=1 (or its older name ZERODHA_PAPER=1): every Indian
    broker connection trades the paper book. Either one being on wins."""
    return any(
        os.environ.get(name, "").strip().lower() in _TRUE
        for name in ("INDIA_PAPER", "ZERODHA_PAPER")
    )


class PaperModeOrderRefused(RuntimeError):
    """A real order request was attempted while India paper mode is on."""


def refuse_if_paper(broker: str) -> None:
    if india_paper_enabled():
        raise PaperModeOrderRefused(
            f"India paper mode is on: no order request is ever sent to {broker}"
        )


class IndiaBrokerError(Exception):
    """The broker returned an error or a payload we cannot read."""


class IndiaNetworkError(IndiaBrokerError):
    """The request may or may not have reached the broker."""


class UnsupportedOrder(IndiaBrokerError, ValueError):
    """An order shape these adapters do not send (F&O, bracket, GTC, ...)."""


def reference_id(client_order_id: str) -> str:
    """A deterministic 20-character alphanumeric id for ``client_order_id``.
    Groww's order_reference_id must be 8-20 alphanumerics; a hash keeps the
    whole id's entropy, whatever its shape."""
    return "a" + hashlib.sha256(client_order_id.encode()).hexdigest()[:19]


def cash_symbol(request: OrderRequest, *, broker: str) -> tuple[str, str]:
    """(exchange, tradingsymbol) of a delivery-equity order, or refuse."""
    if request.side not in (Side.BUY, Side.SELL):
        raise UnsupportedOrder(f"{broker}: options are not supported, cash equity only")
    if OccSymbol.try_parse(request.symbol) is not None:
        raise UnsupportedOrder(f"{broker}: {request.symbol} is an option, cash equity only")
    exchange, tradingsymbol = split_symbol(request.symbol)
    if exchange not in _CASH_EXCHANGES:
        raise UnsupportedOrder(f"{broker}: {exchange} (F&O/commodity) is not supported, "
                               "NSE/BSE cash equity only")
    if request.take_profit_price is not None or request.stop_loss_price is not None:
        # Never silently drop the protective legs the user approved.
        raise UnsupportedOrder(f"{broker}: bracket exit legs are not supported")
    if request.time_in_force is not TimeInForce.DAY:
        raise UnsupportedOrder(f"{broker}: DAY orders only, got {request.time_in_force.value}")
    if request.qty <= 0:
        raise UnsupportedOrder(f"{broker}: quantity must be positive")
    if request.order_type in (OrderType.LIMIT, OrderType.STOP_LIMIT) and request.limit_price is None:
        raise UnsupportedOrder(f"{request.order_type.value} order requires limit_price")
    if request.order_type in (OrderType.STOP, OrderType.STOP_LIMIT) and request.stop_price is None:
        raise UnsupportedOrder(f"{request.order_type.value} order requires stop_price")
    return exchange, tradingsymbol


def cash_exchange(exchange: str, *, broker: str) -> str:
    exchange = exchange.upper()
    if exchange not in _CASH_EXCHANGES:
        raise UnsupportedOrder(f"{broker}: no {exchange} data, NSE/BSE cash equity only")
    return exchange


def day_windows(start: datetime, end: datetime, days: int) -> Iterable[tuple[datetime, datetime]]:
    """[start, end] cut into pieces no longer than ``days``, oldest first."""
    step = timedelta(days=days)
    while start < end:
        yield start, min(start + step, end)
        start += step


def map_status(
    table: dict[str, OrderStatus], raw: Any, *, filled: int, broker: str
) -> OrderStatus:
    """The broker's status as ours. A status not in ``table`` raises: it is
    never guessed, and never read as filled."""
    status = table.get(str(raw or "").strip().upper())
    if status is None:
        raise IndiaBrokerError(f"{broker}: unknown order status {str(raw)[:40]!r}")
    if status is OrderStatus.FILLED and filled <= 0:
        raise IndiaBrokerError(f"{broker}: status {raw!r} with no filled quantity")
    if status in (OrderStatus.ACCEPTED, OrderStatus.SUBMITTED) and filled > 0:
        return OrderStatus.PARTIALLY_FILLED
    return status


def merge_positions(rows: Iterable[tuple[str, int, float, float]]) -> list[Position]:
    """(symbol, signed qty, average price, last price) rows, holdings first,
    merged per symbol. A negative row (sold today out of holdings) reduces the
    quantity and leaves the average cost alone."""
    merged: dict[str, tuple[int, float, float]] = {}
    for symbol, qty, avg, last in rows:
        if qty == 0:
            continue
        held, cost, _ = merged.get(symbol, (0, 0.0, 0.0))
        total = held + qty
        if total == 0:
            merged.pop(symbol, None)
            continue
        if held > 0 and qty < 0:
            avg = cost
        elif held:
            avg = (cost * held + avg * qty) / total
        merged[symbol] = (total, avg, last)
    out = []
    for symbol, (qty, avg, last) in merged.items():
        pnl = (last - avg) * qty
        cost = avg * qty
        out.append(Position(
            symbol=symbol, qty=qty, avg_entry_price=avg, market_value=last * qty,
            unrealized_pl=pnl, unrealized_pl_pct=(pnl / abs(cost) * 100) if cost else 0.0,
        ))
    return out


class IndiaCashBroker(BrokerInterface):
    """HTTP plumbing and the parts of ``BrokerInterface`` both share."""

    name = ""
    label = ""
    is_paper = False
    supports_brackets = False
    base_url = ""
    error_class: type[IndiaBrokerError] = IndiaBrokerError

    def __init__(
        self,
        access_token: str,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
        timeout: float = 10.0,
        order_gate: Callable[[], Awaitable[None]] | None = None,
    ) -> None:
        if not access_token:
            raise ValueError(f"{type(self).__name__}: access_token is required")
        self._access_token = access_token
        self._transport = transport
        self._timeout = timeout
        self._order_gate = order_gate
        """Raises when a real order may not be placed (the live-trading
        keys). Consulted by ``place_order`` before anything is sent."""
        # SEBI: API orders leave from the static IP registered with the
        # broker. Order requests go through this proxy; reads stay direct.
        self._order_proxy = os.environ.get("INDIA_ORDER_PROXY_URL", "").strip() or None

    def _scrub(self, text: Any) -> str:
        return str(text).replace(self._access_token, "***")[:300]

    def _headers(self) -> dict[str, str]:
        raise NotImplementedError

    async def _send(
        self, method: str, path: str, *, order: bool = False, **kwargs: Any
    ) -> httpx.Response:
        """One HTTP call. ``order=True`` marks a request that places or
        cancels an order: refused in paper mode, sent through the proxy."""
        if order:
            refuse_if_paper(self.label)
        proxy = self._order_proxy if order and self._transport is None else None
        async with httpx.AsyncClient(
            base_url=self.base_url, transport=self._transport,
            timeout=self._timeout, proxy=proxy,
        ) as client:
            try:
                return await client.request(method, path, headers=self._headers(), **kwargs)
            except httpx.HTTPError as exc:
                raise IndiaNetworkError(
                    f"network error reaching {self.label}: {type(exc).__name__}"
                ) from None

    def _json(self, resp: httpx.Response) -> Any:
        try:
            return resp.json()
        except ValueError:
            raise self.error_class(
                f"{self.label} returned non-JSON (HTTP {resp.status_code})"
            ) from None

    async def _check_order_gate(self) -> None:
        refuse_if_paper(self.label)
        if self._order_gate is not None:
            await self._order_gate()

    async def get_position(self, symbol: str) -> Position | None:
        exchange, tradingsymbol = split_symbol(symbol)
        target = f"{exchange}:{tradingsymbol}"
        return next((p for p in await self.list_positions() if p.symbol == target), None)

    async def get_options_trading_level(self) -> int | None:
        return None

    async def cancel_order(self, broker_order_id: str) -> Order:
        raise NotImplementedError
