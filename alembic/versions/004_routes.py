from pathlib import Path
from alembic import op
revision='004'
down_revision='003'
def upgrade():
    op.get_bind().exec_driver_sql(Path('sql/004_routes.sql').read_text(encoding='utf-8'))
def downgrade():
    raise RuntimeError('Route history must be preserved')
