from pathlib import Path

from alembic import op

revision = '007'
down_revision = '006'


def upgrade():
    op.get_bind().exec_driver_sql(Path('sql/007_service_operations.sql').read_text(encoding='utf-8'))


def downgrade():
    raise RuntimeError('Operational rules must be preserved')
