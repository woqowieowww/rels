from pathlib import Path

from alembic import op

revision = '009'
down_revision = '008'


def upgrade():
    op.get_bind().exec_driver_sql(Path('sql/009_passenger_trips.sql').read_text(encoding='utf-8'))


def downgrade():
    raise RuntimeError('Downgrading would remove passenger reviews')
