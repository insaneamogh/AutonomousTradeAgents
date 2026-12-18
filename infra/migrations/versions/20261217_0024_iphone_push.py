"""Encrypted Apple Web Push subscriptions."""

from alembic import op
import sqlalchemy as sa

revision = "0024_iphone_push"
down_revision = "0023_exit_notices"


def upgrade() -> None:
    op.create_table(
        "iphone_push",
        sa.Column("endpoint_hash", sa.String(64), primary_key=True),
        sa.Column(
            "user_id", sa.Uuid, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("subscription", sa.Text, nullable=False),
    )


def downgrade() -> None:
    op.drop_table("iphone_push")
