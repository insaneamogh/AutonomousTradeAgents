from sqlalchemy import create_engine, select

from app.services.council.decisions_list import _ledger_action
from engine.db.models import AgentDecision


def test_named_risk_refusal_does_not_appear_in_hold_filter() -> None:
    engine = create_engine("sqlite://")
    with engine.connect() as conn:
        conn.exec_driver_sql(
            "CREATE TABLE agent_decisions (symbol TEXT, final_action TEXT,"
            " risk_approved BOOLEAN, risk_veto_rule TEXT)"
        )
        conn.exec_driver_sql(
            "INSERT INTO agent_decisions VALUES (?, ?, ?, ?)",
            [
                ("PREFLIGHT", "HOLD", False, "drawdown_halt_active"),
                ("LEGACY", "HOLD", None, "drawdown_halt_active"),
                ("HELD", "HOLD", False, None),
                ("NO_DATA", "HOLD", None, " "),
                ("BLOCKED", "VETOED", False, None),
                ("CLEARED", "BUY", True, "stale_rule"),
            ],
        )

        action = _ledger_action()
        rows = dict(conn.execute(select(AgentDecision.symbol, action)).tuples().all())
        held = conn.execute(select(AgentDecision.symbol).where(action == "HOLD")).scalars().all()

    assert rows == {
        "PREFLIGHT": "VETOED",
        "LEGACY": "VETOED",
        "HELD": "HOLD",
        "NO_DATA": "HOLD",
        "BLOCKED": "VETOED",
        "CLEARED": "BUY",
    }
    assert held == ["HELD", "NO_DATA"]
