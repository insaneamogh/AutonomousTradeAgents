"""User-approved manual review requirements for paper entry cohorts."""
from alembic import op
import sqlalchemy as sa

revision = "0025_paper_reviews"
down_revision = "0024_iphone_push"


def upgrade() -> None:
    op.create_table(
        "paper_review_rules",
        sa.Column("user_id", sa.Uuid, sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("strategy", sa.String(64), primary_key=True),
        sa.Column("side", sa.String(10), primary_key=True),
        sa.Column("regime", sa.String(20), primary_key=True),
        sa.Column("approved_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("paper_review_rules")
