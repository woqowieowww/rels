from pathlib import Path
from alembic import op
revision='002'
down_revision='001'
def upgrade():
    op.get_bind().exec_driver_sql(Path('sql/002_integrity.sql').read_text(encoding='utf-8'))
def downgrade():
    raise RuntimeError('History rollback requires a reviewed migration')
