"""Alpaca paper equity entry guard. Covers long and short entries, never exits."""
from dataclasses import dataclass
from datetime import datetime

from engine.risk.assets import cluster_for

# Treat leveraged/inverse products on the same underlying as one risk.
_UNDERLYING = {
    "GOOG": "GOOGL", "NVD": "NVDA", "NVDL": "NVDA", "NVDS": "NVDA",
    "TSLL": "TSLA", "TSLS": "TSLA", "TQQQ": "QQQ", "SQQQ": "QQQ",
    "UPRO": "SPY", "SPXU": "SPY", "VOO": "SPY", "IVV": "SPY",
}


class OverlapError(Exception):
    def __init__(self, rule: str, reason: str):
        self.rule = rule
        super().__init__(reason)


@dataclass(frozen=True)
class Exposure:
    started: datetime
    symbols: frozenset[str]
    cap: int

    def check(self, symbol: str, pending=()) -> None:
        def root(name: str) -> str:
            return _UNDERLYING.get(name.upper(), name.upper())

        target = root(symbol)
        cluster = cluster_for(target)
        related = set()
        for name in sorted(self.symbols.union(pending)):
            if root(name) == target:
                raise OverlapError(
                    "duplicate_exposure",
                    f"{name} already held or in flight. Skipping overlapping {symbol} entry.",
                )
            if cluster and cluster_for(root(name)) == cluster:
                related.add(root(name))
        if len(related) >= self.cap and related:
            raise OverlapError(
                "correlation_cap",
                f"Exposure limit reached in {cluster}: {', '.join(sorted(related))} "
                f"(including pending orders, limit {self.cap}).",
            )

    async def reserve(self, session, uid, conn_id, symbol, client_id):
        """Serialize competing approvals up to commit of the pending intent."""
        from sqlalchemy import or_, select

        from app.services.orders.order_sync import OPEN_ORDER_STATUSES
        from engine.db.models import BrokerConnection, Order

        lock = select(BrokerConnection.id).where(
            BrokerConnection.id == conn_id, BrokerConnection.user_id == uid,
            BrokerConnection.is_paper.is_(True),
        ).with_for_update()
        (await session.execute(lock)).scalar_one()
        # Include fills racing the broker snapshot even if already terminal.
        orders = select(Order.symbol).where(
            Order.user_id == uid, Order.broker_connection_id == conn_id,
            Order.is_paper.is_(True), Order.is_option.is_(False),
            Order.client_order_id != client_id,
            or_(Order.status.in_(OPEN_ORDER_STATUSES),
                (Order.filled_qty > 0) & (Order.updated_at >= self.started)),
        )
        self.check(symbol, (await session.execute(orders)).scalars().all())
