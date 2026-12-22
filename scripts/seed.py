import argparse
import json
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from random import Random
from zoneinfo import ZoneInfo

from argon2 import PasswordHasher
from sqlalchemy import text

from backend.db import engine, rows

MOSCOW = ZoneInfo('Europe/Moscow')
STATIONS = {
    'msk_l': ('Москва Ленинградская', 'Москва', 'Europe/Moscow', ['Ленинградский вокзал']),
    'msk_e': ('Москва Восточная', 'Москва', 'Europe/Moscow', ['Восточный вокзал', 'Черкизово']),
    'msk_y': ('Москва Ярославская', 'Москва', 'Europe/Moscow', ['Ярославский вокзал']),
    'kryukovo': ('Зеленоград-Крюково', 'Зеленоград', 'Europe/Moscow', ['Крюково']),
    'klin': ('Клин', 'Клин', 'Europe/Moscow', []),
    'tver': ('Тверь', 'Тверь', 'Europe/Moscow', []),
    'spb': ('Санкт-Петербург-Главный', 'Санкт-Петербург', 'Europe/Moscow', ['Московский вокзал']),
    'vladimir': ('Владимир', 'Владимир', 'Europe/Moscow', []),
    'kovrov': ('Ковров-1', 'Ковров', 'Europe/Moscow', ['Ковров']),
    'nn': ('Нижний Новгород-Московский', 'Нижний Новгород', 'Europe/Moscow', ['Московский вокзал']),
    'alex': ('Александров-1', 'Александров', 'Europe/Moscow', ['Александров 1']),
    'rostov': ('Ростов Великий', 'Ростов Великий', 'Europe/Moscow', ['Ростов-Ярославский']),
    'yar': ('Ярославль-Главный', 'Ярославль', 'Europe/Moscow', []),
    'kazan': ('Казань-Пассажирская', 'Казань', 'Europe/Moscow', ['Казань-1']),
    'agryz': ('Агрыз', 'Агрыз', 'Europe/Moscow', []),
    'sarapul': ('Сарапул', 'Сарапул', 'Europe/Samara', []),
    'krasnoufimsk': ('Красноуфимск', 'Красноуфимск', 'Asia/Yekaterinburg', []),
    'ekb': ('Екатеринбург-Пассажирский', 'Екатеринбург', 'Asia/Yekaterinburg', ['Екатеринбург Пасс.']),
    'perm': ('Пермь-2', 'Пермь', 'Asia/Yekaterinburg', []),
    'ufa': ('Уфа', 'Уфа', 'Asia/Yekaterinburg', []),
    'tyumen': ('Тюмень', 'Тюмень', 'Asia/Yekaterinburg', []),
    'chelyabinsk': ('Челябинск-Главный', 'Челябинск', 'Asia/Yekaterinburg', []),
}
CITY_ALIASES = {'Санкт-Петербург': ['СПб', 'Петербург', 'Питер'], 'Нижний Новгород': ['Нижний']}


@dataclass(frozen=True)
class Service:
    number: str
    name: str
    category: str
    start: time
    stops: tuple[tuple[str, int, int, int], ...]
    cars: tuple[tuple[str, int], ...] = ()
    branded: bool = False
    frequency: int = 1


SERVICES = (
    Service('164А', 'Невский ход', 'fast', time(22, 40),
            (('msk_l', 0, 0, 0), ('tver', 167, 105, 4), ('spb', 650, 425, 0)),
            (('плацкарт', 54), ('купе', 36), ('СВ', 18), ('люкс', 12)), True),
    Service('764А', '', 'high_speed', time(7, 10),
            (('msk_l', 0, 0, 0), ('tver', 167, 62, 2), ('spb', 650, 237, 0)),
            (('скоростной', 60), ('комфорт', 39))),
    Service('6724', '', 'commuter', time(8, 15),
            (('msk_l', 0, 0, 0), ('kryukovo', 40, 49, 2), ('klin', 89, 97, 2), ('tver', 167, 155, 0))),
    Service('7948', '', 'commuter_express', time(17, 35),
            (('msk_l', 0, 0, 0), ('kryukovo', 40, 36, 2), ('klin', 89, 70, 2), ('tver', 167, 109, 0))),
    Service('723Г', '', 'express', time(15, 25),
            (('msk_e', 0, 0, 0), ('vladimir', 190, 111, 3), ('kovrov', 254, 156, 2), ('nn', 432, 248, 0)),
            (('скоростной', 56), ('комфорт', 36))),
    Service('824Я', '', 'regional', time(10, 55),
            (('msk_y', 0, 0, 0), ('alex', 112, 96, 3), ('rostov', 224, 166, 4), ('yar', 282, 218, 0)),
            (('сидячий', 48), ('сидячий', 56))),
    Service('386Г', '', 'passenger', time(20, 55),
            (('kazan', 0, 0, 0), ('agryz', 309, 245, 12), ('sarapul', 361, 304, 5),
             ('krasnoufimsk', 656, 588, 8), ('ekb', 865, 790, 0)),
            (('общий', 48), ('плацкарт', 54), ('купе', 36)), frequency=2),
    Service('163А', 'Невский ход', 'fast', time(23, 20),
            (('spb', 0, 0, 0), ('tver', 483, 307, 4), ('msk_l', 650, 419, 0)),
            (('плацкарт', 54), ('купе', 36), ('СВ', 18)), True),
)
PROFILES = {'minimal': (2, 0), 'demo': (35, 8), 'extended': (60, 30), 'edge': (5, 2)}

SERVICES += (
    Service('УЧ101', 'Учебный Урал', 'regional', time(9, 0),
            (('perm', 0, 0, 0), ('ekb', 380, 330, 15), ('tyumen', 705, 620, 0)),
            (('сидячий', 48), ('купе', 36))),
    Service('УЧ102', 'Учебный Южный Урал', 'fast', time(12, 0),
            (('ufa', 0, 0, 0), ('chelyabinsk', 420, 420, 15), ('ekb', 630, 640, 0)),
            (('плацкарт', 54), ('купе', 36))),
    Service('УЧ103', 'Учебный Поволжье', 'fast', time(8, 0),
            (('kazan', 0, 0, 0), ('ufa', 520, 510, 15), ('chelyabinsk', 940, 945, 0)),
            (('плацкарт', 54), ('купе', 36))),
)


def seed_catalog(c):
    stations = {}
    for key, (station, city, zone, aliases) in STATIONS.items():
        c.execute(text('''WITH added AS (INSERT INTO cities(name) VALUES(:name) ON CONFLICT DO NOTHING RETURNING id)
            INSERT INTO city_aliases SELECT id,unnest(CAST(:aliases AS text[])) FROM added ON CONFLICT DO NOTHING'''),
                  {'name': city, 'aliases': CITY_ALIASES.get(city, [])})
        c.execute(text('''WITH added AS (INSERT INTO stations(name,timezone,city_id)
            SELECT :station,:zone,id FROM cities WHERE name=:city ON CONFLICT DO NOTHING RETURNING id)
            INSERT INTO station_aliases SELECT id,unnest(CAST(:aliases AS text[])) FROM added ON CONFLICT DO NOTHING'''),
                  {'station': station, 'zone': zone, 'city': city, 'aliases': aliases})
        c.execute(text('''WITH linked AS (UPDATE stations s SET city_id=c.id
            FROM cities c WHERE c.name=:city AND s.name=:station AND s.timezone=:zone AND s.city_id IS NULL RETURNING s.id)
            INSERT INTO station_aliases SELECT id,unnest(CAST(:aliases AS text[])) FROM linked ON CONFLICT DO NOTHING'''),
                  {'station': station, 'zone': zone, 'city': city, 'aliases': aliases})
        matching = rows(c, '''SELECT s.id FROM stations s JOIN cities c ON c.id=s.city_id
            WHERE s.name=:station AND s.timezone=:zone AND c.name=:city''', station=station, zone=zone, city=city)
        if not matching:
            raise ValueError(f'Конфликт существующего справочника для станции {station}. Проверьте город и часовой пояс.')
        stations[key] = matching[0]['id']
    return stations


def seed_users(c):
    roles = {'admin': 'Администратор', 'cashier': 'Кассир', 'viewer': 'Аналитик', 'customer': 'Пассажир'}
    ids = {}
    for role, name in roles.items():
        email = f'{role}@demo.local'
        existing = rows(c, 'SELECT id,role FROM users WHERE email=:email', email=email)
        if existing:
            if existing[0]['role'] != role:
                raise ValueError(f'Конфликт роли для {email}')
            ids[role] = existing[0]['id']
        else:
            ids[role] = rows(c, '''INSERT INTO users(email,name,password,role)
                VALUES(:email,:name,:password,:role) RETURNING id''', email=email, name=name,
                password=PasswordHasher().hash('DemoRail2026!'), role=role)[0]['id']
    return ids


def seed_service(c, service, stations):
    params = dict(number=service.number, name=service.name, category=service.category, branded=service.branded)
    c.execute(text('''INSERT INTO trains(number,name,category,branded)
        VALUES(:number,:name,:category,:branded) ON CONFLICT DO NOTHING'''), params)
    found = rows(c, '''SELECT id FROM trains WHERE number=:number AND name=:name
        AND category=:category AND branded=:branded''', **params)
    if not found:
        raise ValueError(f'Конфликт параметров поезда {service.number}')
    name = f'{STATIONS[service.stops[0][0]][0]} → {STATIONS[service.stops[-1][0]][0]} · {service.number}'
    route = rows(c, 'SELECT id FROM routes WHERE name=:name', name=name)
    if route:
        return found[0]['id'], route[0]['id']
    route_id = rows(c, 'INSERT INTO routes(name) VALUES(:name) RETURNING id', name=name)[0]['id']
    c.execute(text('''INSERT INTO route_stops(route_id,seq,station_id,km,arrival_minutes,departure_minutes)
        VALUES(:route,:seq,:station,:km,:arrival,:departure)'''), [
        dict(route=route_id, seq=seq, station=stations[key], km=km, arrival=offset, departure=offset+dwell)
        for seq, (key, km, offset, dwell) in enumerate(service.stops, 1)])
    return found[0]['id'], route_id


def seed_trip(c, service, train, route, day, stations):
    if rows(c, 'SELECT trip_id FROM demo_trips WHERE service_key=:key AND service_day=:day',
            key=service.number, day=day):
        return None, [], None
    start = datetime.combine(day, service.start, ZoneInfo(STATIONS[service.stops[0][0]][2]))
    mode = 'numbered' if service.cars else 'unassigned'
    trip = rows(c, '''INSERT INTO trips(train_id,route_id,status,sale_mode)
        VALUES(:train,:route,'published',:mode) RETURNING id''', train=train, route=route, mode=mode)[0]['id']
    c.execute(text('INSERT INTO demo_trips VALUES(:trip,:key,:day)'), dict(trip=trip, key=service.number, day=day))
    c.execute(text('''INSERT INTO stops(trip_id,seq,station_id,arrival,departure,km)
        VALUES(:trip,:seq,:station,:arrival,:departure,:km)'''), [
        dict(trip=trip, seq=seq, station=stations[key], km=km, arrival=start+timedelta(minutes=offset),
             departure=start+timedelta(minutes=offset+dwell))
        for seq, (key, km, offset, dwell) in enumerate(service.stops, 1)])
    for car, (kind, capacity) in enumerate(service.cars, 1):
        c.execute(text('INSERT INTO trip_carriages(trip_id,car,layout_kind) VALUES(:trip,:car,:kind)'),
                  dict(trip=trip, car=car, kind=kind))
        c.execute(text('''INSERT INTO seats(trip_id,car,number)
            SELECT :trip,:car,n FROM generate_series(1,:capacity) n'''),
                  dict(trip=trip, car=car, capacity=capacity))
    seats = rows(c, 'SELECT id,kind,number,car FROM seat_details WHERE trip_id=:trip ORDER BY car,number', trip=trip)
    return trip, seats, start


def add_booking(c, service, trip, seat, owner, first, last, status, at, serial):
    km = service.stops[last-1][1] - service.stops[first-1][1]
    passenger = dict(name='Пассажир Примеров', birth='1990-01-01',
                     document=f'EXAMPLE-{serial:04}', document_type='foreign', contact='rail@example.org')
    record = rows(c, '''INSERT INTO bookings(owner_id,trip_id,car,seat_number,from_seq,to_seq,passenger_id,
        amount,status,created_at,expires_at) VALUES(:owner,:trip,:car,:number,:first,:last,record_passenger(CAST(:passenger AS jsonb)),
        fare(:kind,:category,:km),:status,:created,:expires) RETURNING id''', owner=owner,
        trip=trip, car=seat['car'] if seat else None, number=seat['number'] if seat else None, first=first, last=last,
        passenger=json.dumps(passenger, ensure_ascii=False), kind=seat['kind'] if seat else 'unassigned',
        category=service.category, km=km, status=status, created=at, expires=at+timedelta(minutes=10))[0]
    if status in ('paid', 'refunded'):
        ops = [('SALE_SUCCESS', at+timedelta(minutes=1))]
        if status == 'refunded':
            ops.append(('REFUND_SUCCESS', at+timedelta(minutes=5)))
        c.execute(text('INSERT INTO payments(booking_id,kind,created_at) VALUES(:id,:kind,:at)'),
                  [dict(**record, kind=kind, at=when) for kind, when in ops])


def seed_orders(c, service, trip, seats, users, start, reference, seed, offset, profile):
    rng = Random(f'{seed}:{service.number}:{start.date()}')
    sample_time = min(start, reference)-timedelta(days=rng.randint(1, 8))
    status_cycle = ('paid', 'paid', 'paid', 'refunded', 'cancelled', 'expired', 'failed')
    if profile == 'edge' and offset == 1:
        return
    if service.number == '164А' and offset == 2:
        lower = [seat for seat in seats if seat['car'] == 1 and seat['number'] % 2]
        for serial, seat in enumerate(lower):
            add_booking(c, service, trip, seat, users['customer'], 1, 3, 'paid', sample_time, serial)
        add_booking(c, service, trip, seats[1], users['cashier'], 1, 2, 'paid', sample_time, 100)
        add_booking(c, service, trip, seats[1], users['customer'], 2, 3, 'paid', sample_time, 101)
        add_booking(c, service, trip, seats[3], users['customer'], 1, 2, 'held', reference, 102)
        return
    if service.number == '164А' and offset in (3, 4):
        first_car = [seat for seat in seats if seat['car'] == 1]
        for serial, seat in enumerate(first_car[:54 if offset == 3 else 52]):
            add_booking(c, service, trip, seat, users['customer'], 1, 3, 'paid', sample_time, serial)
        return
    count = rng.randint(2, max(2, len(seats)//(2 if profile == 'extended' else 5)))
    selected = rng.sample(seats, min(len(seats), count)) if seats else [None] * count
    for serial, seat in enumerate(selected):
        first = rng.randint(1, len(service.stops)-1)
        last = rng.randint(first+1, len(service.stops))
        status = status_cycle[serial % len(status_cycle)]
        owner = users['cashier'] if serial % 5 == 0 else users['customer']
        add_booking(c, service, trip, seat, owner, first, last, status, sample_time, serial)


def generate(anchor: date, profile: str, seed: int, hold_at: time = time(12)):
    days, history = PROFILES[profile]
    reference = datetime.combine(anchor, hold_at, MOSCOW)
    with engine.begin() as c:
        c.execute(text('SELECT pg_advisory_xact_lock(72604106)'))
        stations = seed_catalog(c)
        users = seed_users(c)
        created = 0
        for service in SERVICES[:3] if profile == 'minimal' else SERVICES:
            train, route = seed_service(c, service, stations)
            for offset in range(-history, days+1, service.frequency):
                trip, seats, start = seed_trip(c, service, train, route, anchor+timedelta(days=offset), stations)
                if trip is None:
                    continue
                created += 1
                if profile != 'minimal':
                    seed_orders(c, service, trip, seats, users, start, reference, seed, offset, profile)
        return created


def main():
    parser = argparse.ArgumentParser(description='Явное заполнение базы «Рельс»')
    parser.add_argument('--anchor', required=True, type=date.fromisoformat)
    parser.add_argument('--profile', choices=PROFILES, default='demo')
    parser.add_argument('--seed', type=int, default=2026)
    parser.add_argument('--hold-at', type=time.fromisoformat, default=time(12), help='Начало удержания по Москве для edge')
    args = parser.parse_args()
    print(f'Создано рейсов: {generate(args.anchor, args.profile, args.seed, args.hold_at)}')


if __name__ == '__main__':
    main()
