"""Verify the persisted decision and the account it was sized for."""

from __future__ import annotations

import logging
from dataclasses import dataclass

from app.schemas.orders import ExecuteResponse
from app.services.broker.broker_store import BrokerConnectionRecord

logger = logging.getLogger("api.executor")

# The data source a decision must name for each broker's account. An Indian
# account's analysis must come from that same broker's candles.
_FEATURE_BROKERS = {"alpaca": "alpaca", "zerodha": "kite", "groww": "groww", "indmoney": "indmoney",
                    "nse_paper": "nse_paper"}
INDIA_FEATURE_SOURCES = tuple(v for k, v in _FEATURE_BROKERS.items() if k != "alpaca")
_SOURCES_BY_MODE = {"quant": {"quant"}, "hybrid": {"quant", "model"}, "research": {"model"}}


@dataclass(frozen=True)
class ExecutionAccount:
    connection_id: str
    broker: str
    is_paper: bool
    account_number: str

    async def matches(self, conn: BrokerConnectionRecord, client: object) -> bool:
        if (
            self.connection_id != str(conn.id)
            or self.broker != conn.broker
            or self.is_paper is not conn.is_paper
            or (conn.account_number is not None and self.account_number != conn.account_number)
        ):
            return False
        get_number = getattr(client, "get_account_number", None)
        observed = await get_number() if get_number is not None else conn.account_number
        return observed == self.account_number


def execution_account(reasoning: dict, *, broker: str) -> ExecutionAccount | None:
    mode = reasoning.get("council_mode")
    source = reasoning.get("decision_source")
    if not isinstance(mode, str) or not isinstance(source, str):
        return None
    if source not in _SOURCES_BY_MODE.get(mode, ()):
        return None
    feature_broker = _FEATURE_BROKERS.get(broker)
    if feature_broker is None or reasoning.get("feature_source") != feature_broker:
        return None
    account = reasoning.get("execution_account")
    if not isinstance(account, dict) or account.get("broker") != broker:
        return None
    connection_id = account.get("connection_id")
    account_number = account.get("account_number")
    is_paper = account.get("is_paper")
    if (
        not isinstance(connection_id, str) or not connection_id
        or not isinstance(account_number, str) or not account_number
        or not isinstance(is_paper, bool)
    ):
        return None
    return ExecutionAccount(connection_id, broker, is_paper, account_number)


def refusal(proposal_id: str, rule: str, reason: str) -> ExecuteResponse:
    logger.warning("executor: blocked proposal=%s rule=%s", proposal_id, rule)
    return ExecuteResponse(
        order=None,
        risk_blocked=True,
        risk_reason=reason,
        risk_veto_rule=rule,
        informational_flags=[],
    )
