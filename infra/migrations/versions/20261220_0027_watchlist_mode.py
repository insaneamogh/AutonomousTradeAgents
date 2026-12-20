"""Keep a deliberately cleared watchlist empty across daily scans."""

import sqlalchemy as sa
from alembic import op

revision = "0027_watchlist_mode"
down_revision = "0026_chat_actions"


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column("watchlist_manual_only", sa.Boolean, nullable=False, server_default=sa.false()),
    )


def downgrade() -> None:
    op.drop_column("users", "watchlist_manual_only")
