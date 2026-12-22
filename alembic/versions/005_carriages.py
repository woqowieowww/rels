from pathlib import Path
from alembic import op
revision='005'
down_revision='004'
def upgrade():
    op.get_bind().exec_driver_sql(Path('sql/005_carriages.sql').read_text(encoding='utf-8'))
def downgrade():
    raise RuntimeError('Carriage history must be preserved')
