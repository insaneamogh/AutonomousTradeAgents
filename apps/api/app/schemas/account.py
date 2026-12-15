"""Account schemas — broker connection status + cash / equity / P&L snapshot."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from app.schemas.base import CamelCaseModel

AccountStatus = Literal["connected", "disconnected", "expiring"]


class AccountResponse(CamelCaseModel):
    equity: float
    cash: float
    buying_power: float
    today_pnl: float
    today_pnl_pct: float
    open_positions: int
    status: AccountStatus
    broker_name: str
    is_paper: bool
    snapshot_pending: bool = False
    captured_at: datetime | None = None
    connection_id: str | None = None
    currency: Literal["USD", "INR"] = "USD"
    """The account's own currency: an Alpaca book is USD, a Zerodha book
    INR. Every amount above is in it; nothing converts between them."""


class AccountHistoryPoint(CamelCaseModel):
    captured_at: datetime
    equity: float


class AccountHistoryResponse(CamelCaseModel):
    points: list[AccountHistoryPoint]
