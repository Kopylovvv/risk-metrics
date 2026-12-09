"""Версия набора на момент последней очистки списка сделок

NULL для наборов, которые ещё не очищали.

Revision ID: 0007
Revises: 0006
Create Date: 2026-12-09
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0007"
down_revision: str | Sequence[str] | None = "0006"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("workspaces", sa.Column("cleared_revision", sa.Integer()))


def downgrade() -> None:
    op.drop_column("workspaces", "cleared_revision")
