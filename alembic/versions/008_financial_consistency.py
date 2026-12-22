from pathlib import Path

from alembic import op

revision = '008'
down_revision = '007'


def upgrade():
    op.get_bind().exec_driver_sql(Path('sql/008_financial_consistency.sql').read_text(encoding='utf-8'))


def downgrade():
    raise RuntimeError('Financial consistency must be preserved')
