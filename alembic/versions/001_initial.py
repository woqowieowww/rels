from pathlib import Path
from alembic import op

revision = '001'
down_revision = None

def upgrade():
    op.get_bind().exec_driver_sql(Path('sql/schema.sql').read_text(encoding='utf-8'))

def downgrade():
    raise RuntimeError('Financial history must not be dropped automatically')
