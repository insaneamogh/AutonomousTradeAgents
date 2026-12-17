"""One durable notification per reconciled agent exit."""

from alembic import op
import sqlalchemy as sa

revision = "0023_exit_notices"
down_revision = "0022_platform_settings"


def upgrade() -> None:
    op.create_table(
        "exit_notices",
        sa.Column(
            "decision_id",
            sa.Uuid,
            sa.ForeignKey("agent_decisions.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )


def downgrade() -> None:
    op.drop_table("exit_notices")
