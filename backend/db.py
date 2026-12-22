import os
from sqlalchemy import create_engine, text

engine = create_engine(os.getenv('DATABASE_URL', 'postgresql+psycopg://raildesk:raildesk@127.0.0.1:55432/raildesk'), pool_pre_ping=True)

def rows(c, query, **params):
    """Передаёт значения драйверу отдельно от SQL; query должен приходить из кода приложения."""
    return [dict(r) for r in c.execute(text(query), params).mappings()]
