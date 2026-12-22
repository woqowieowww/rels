from pathlib import Path

from alembic import op

revision = '006'
down_revision = '005'


def upgrade():
    op.get_bind().exec_driver_sql(Path('sql/006_rail_service.sql').read_text(encoding='utf-8'))


def downgrade():
    raise RuntimeError('The reservation mode and tariff history must be preserved')
