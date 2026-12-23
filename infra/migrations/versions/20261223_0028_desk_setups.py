"""Every setup the desk's model was asked about, so its choices can be scored."""

import sqlalchemy as sa
from alembic import op

revision = "0028_desk_setups"
down_revision = "0027_watchlist_mode"


def upgrade() -> None:
    op.create_table(
        "desk_setups",
        sa.Column("id", sa.Uuid, primary_key=True),
        sa.Column("user_id", sa.Uuid, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("day", sa.Date, nullable=False),
        sa.Column("setup_id", sa.String(48), nullable=False),
        sa.Column("kind", sa.String(24), nullable=False),
        sa.Column("symbol", sa.String(16), nullable=False),
        sa.Column("picked", sa.Boolean, nullable=False),
        sa.Column("price", sa.Float, nullable=False),
        sa.Column("spy_price", sa.Float, nullable=False),
        sa.Column("ref_day", sa.Date, nullable=False),
        sa.Column("ref_close", sa.Float, nullable=False),
        sa.Column("spy_ref_close", sa.Float, nullable=False),
        sa.Column("asked_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("user_id", "day", "setup_id", name="uq_desk_setups_user_day_setup"),
    )


def downgrade() -> None:
    op.drop_table("desk_setups")
