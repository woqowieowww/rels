from pathlib import Path
from alembic import op
revision='003'
down_revision='002'
def upgrade():
    op.get_bind().exec_driver_sql(Path('sql/003_checkout.sql').read_text(encoding='utf-8'))
def downgrade():
    raise RuntimeError('Business rule rollback requires a reviewed migration')
