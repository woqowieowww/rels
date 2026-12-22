from pathlib import Path

from alembic import op

revision = '010'
down_revision = '009'


def upgrade():
    sql = Path(__file__).resolve().parents[2] / 'sql' / '010_third_normal_form.sql'
    op.get_bind().exec_driver_sql(sql.read_text(encoding='utf-8'))


def downgrade():
    raise RuntimeError('Restore the pre-010 backup to recover the original ticket schema')
