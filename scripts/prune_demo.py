import argparse
from datetime import date

from sqlalchemy import text

from backend.db import engine

ELIGIBLE = '''
    SELECT d.trip_id FROM demo_trips d JOIN trips t ON t.id=d.trip_id
    WHERE d.service_day<=:through
      AND NOT EXISTS(SELECT 1 FROM bookings b WHERE b.trip_id=d.trip_id)
      AND NOT EXISTS(SELECT 1 FROM audit a WHERE a.entity='trips' AND a.entity_id=d.trip_id)
      AND NOT EXISTS(SELECT 1 FROM trip_carriages x WHERE x.trip_id=d.trip_id AND x.carriage_id IS NOT NULL)
'''


def prune(through: date, confirm: bool) -> int:
    """Удаляет только автоматически созданные рейсы без заказов, назначений и правок."""
    with engine.begin() as connection:
        if not confirm:
            return connection.execute(text(f'SELECT count(*) FROM ({ELIGIBLE}) eligible'), {'through':through}).scalar_one()
        connection.execute(text('SELECT pg_advisory_xact_lock(72604106)'))
        locked = connection.execute(text(ELIGIBLE+' ORDER BY d.trip_id FOR UPDATE OF t'), {'through':through}).scalars().all()
        eligible = connection.execute(text(ELIGIBLE+' AND d.trip_id=ANY(:ids)'), {'through':through,'ids':locked}).scalars().all()
        queries = (
            'DELETE FROM seats WHERE trip_id=ANY(:ids)',
            'DELETE FROM trip_carriages WHERE trip_id=ANY(:ids)',
            'DELETE FROM stops WHERE trip_id=ANY(:ids)',
            'DELETE FROM demo_trips WHERE trip_id=ANY(:ids)',
            'DELETE FROM trips WHERE id=ANY(:ids)',
        )
        for query in queries:
            connection.execute(text(query), {'ids':eligible})
        return len(eligible)


def main():
    parser = argparse.ArgumentParser(description='Очистка автоматически созданных рейсов без истории заказов и правок')
    parser.add_argument('--through', type=date.fromisoformat, required=True, help='Последняя дата рейса включительно')
    parser.add_argument('--confirm', action='store_true', help='Удалить подходящие рейсы после просмотра количества')
    args = parser.parse_args()
    count = prune(args.through,args.confirm)
    print(f'Удалено рейсов: {count}' if args.confirm else f'Рейсов для очистки: {count}')


if __name__=='__main__':
    main()
