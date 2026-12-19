"""Private review memory and paper-only, observational skip-rule experiments."""

from collections import Counter, defaultdict
from datetime import timedelta

from sqlalchemy import text

from app.core.time import utc_now
from engine.db.session import async_session_factory

# Use the actual entry timestamp to separate replay from subsequent trades.
CLOSED = text("""
SELECT d.id, d.symbol, d.selected_strategy AS strategy, d.regime,
       d.final_action AS side, d.closed_at, d.realized_pnl AS pnl,
       r.grade, r.notes, r.reviewed_at, min(o.filled_at) AS entered
FROM agent_decisions d JOIN orders o ON o.agent_decision_id=d.id AND o.user_id=d.user_id
JOIN broker_connections b ON b.id=o.broker_connection_id AND b.user_id=d.user_id
LEFT JOIN decision_review r ON r.decision_id=d.id AND r.operator_user_id=d.user_id
WHERE d.user_id=:uid AND d.realized_pnl IS NOT NULL AND d.closed_at<=now()
AND b.broker='alpaca' AND b.is_paper AND o.is_paper AND o.filled_qty>0
AND o.side=d.final_action AND o.filled_at IS NOT NULL
AND NOT EXISTS (SELECT 1 FROM orders x WHERE x.agent_decision_id=d.id AND NOT x.is_paper)
GROUP BY d.id,r.id ORDER BY d.closed_at DESC
""")
GHOST = """
FROM ghost_outcomes g JOIN agent_decisions d ON d.id=g.decision_id
WHERE d.user_id=:uid AND g.status='final' AND g.ghost_pnl IS NOT NULL
AND g.price_source <> 'synthetic' AND d.realized_pnl IS NULL
AND coalesce(d.fill_qty,0)=0
"""


def reflect(rows, now):
    week = [r for r in rows if r["closed_at"] >= now - timedelta(days=7)]
    tags = Counter()
    cohorts = defaultdict(list)
    for r in rows:
        if r["grade"] == "bad" and r["notes"] and r["notes"].startswith("["):
            tag = r["notes"].partition("]")[0][1:60]
            if tag:
                tags[tag] += 1
        if r["strategy"] and r["regime"]:
            cohorts[r["strategy"], r["side"], r["regime"]].append(r)
    experiments = []
    for (strategy, side, regime), trades in cohorts.items():
        flags = sorted(r["reviewed_at"] for r in trades if r["grade"] == "bad")
        if len(flags) < 2:
            continue
        start = flags[1]
        # Exclude positions already open at formation from both test groups.
        past = [r for r in trades if r["closed_at"] <= start]
        future = [r for r in trades if r["entered"] > start]

        def delta(group):
            return -sum(r["pnl"] for r in group)

        experiments.append(
            dict(
                strategy=strategy,
                side=side,
                regime=regime,
                start=start,
                past=len(past),
                replay=delta(past),
                future=len(future),
                forward=delta(future),
                recommend=len(future) >= 10 and delta(future) > 0 and delta(past) > 0,
            )
        )
    return dict(
        week=dict(
            closed=len(week),
            wins=sum(r["pnl"] > 0 for r in week),
            pnl=sum(r["pnl"] for r in week),
            bad=sum(r["grade"] == "bad" for r in week),
            good=sum(r["grade"] == "good" for r in week),
        ),
        patterns=[dict(tag=k, count=v) for k, v in tags.most_common() if v >= 2],
        experiments=experiments,
    )


async def learning_report(uid):
    async with async_session_factory()() as db:
        args = {"uid": uid}
        rows = (await db.execute(CLOSED, args)).mappings().all()
        rules = (
            (
                await db.execute(
                    text("""
            SELECT strategy,side,regime FROM paper_review_rules WHERE user_id=:uid
        """),
                    args,
                )
            )
            .mappings()
            .all()
        )
        ghosts = (
            (
                await db.execute(
                    text(
                        """
        SELECT d.id,d.symbol,d.selected_strategy AS strategy,g.reason,g.ghost_pnl AS pnl,
               d.risk_reason AS detail,g.side,d.triggered_at AS at
        """
                        + GHOST
                        + """
        AND NOT EXISTS (SELECT 1 FROM decision_review r WHERE r.decision_id=d.id AND r.operator_user_id=:uid)
        ORDER BY d.triggered_at DESC LIMIT 10"""
                    ),
                    args,
                )
            )
            .mappings()
            .all()
        )
        memory = (
            (
                await db.execute(
                    text("""
        SELECT d.id,d.symbol,d.selected_strategy AS strategy,d.regime,r.notes,r.grade,r.reviewed_at AS at,
               d.realized_pnl IS NULL AS hypothetical
        FROM decision_review r JOIN agent_decisions d ON d.id=r.decision_id AND d.user_id=r.operator_user_id
        WHERE r.operator_user_id=:uid AND r.notes IS NOT NULL ORDER BY r.reviewed_at DESC LIMIT 25
        """),
                    args,
                )
            )
            .mappings()
            .all()
        )
    return {
        **reflect(rows, utc_now()),
        "ghosts": list(map(dict, ghosts)),
        "memory": list(map(dict, memory)),
        "rules": list(map(dict, rules)),
    }


async def review_pass(uid, decision_id, body):
    from app.services.council.review_store import get_review_store

    async with async_session_factory()() as db:
        found = await db.scalar(
            text("SELECT d.id " + GHOST + " AND d.id=:id"), {"uid": uid, "id": decision_id}
        )
    if not found:
        return False
    await get_review_store().upsert_review(
        decision_id=str(found),
        operator_user_id=str(uid),
        grade=body.grade,
        notes=body.notes,
    )
    return True
