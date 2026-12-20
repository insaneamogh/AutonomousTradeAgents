"""Hold one expiring paper confirmation per user, across Railway workers."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0026_chat_actions"
down_revision = "0025_paper_reviews"


def upgrade() -> None:
    op.create_table(
        "chat_action_previews",
        sa.Column(
            "user_id", sa.Uuid, sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
        ),
        sa.Column("token", sa.Uuid, nullable=False),
        sa.Column("action", JSONB, nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("chat_action_previews")
