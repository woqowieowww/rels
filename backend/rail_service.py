from datetime import date, time
from decimal import Decimal

from fastapi import APIRouter, HTTPException, Query

from backend.db import engine, rows

router = APIRouter(prefix='/api')

# Фиксированный SQL-фрагмент использует тот же полуинтервал, что и ограничение БД.
SEAT_STATE = """SELECT CASE WHEN bool_or(q.status='paid') THEN 'occupied'
    WHEN count(*)>0 THEN 'held' ELSE 'free' END AS state
    FROM bookings q WHERE (q.trip_id,q.car,q.seat_number)=(s.trip_id,s.car,s.number) AND q.from_seq < b.seq AND q.to_seq > a.seq
      AND (q.status='paid' OR (q.status='held' AND q.expires_at>statement_timestamp()))"""


@router.get('/cities')
def cities():
    with engine.connect() as c:
        return rows(c, """SELECT c.* FROM city_details c WHERE EXISTS
            (SELECT 1 FROM stations s WHERE s.city_id=c.id AND s.active) ORDER BY c.name""")


@router.get('/trips/search')
def search(origin: int, destination: int, day: date, origin_city: bool = False,
           destination_city: bool = False, departure_after: time | None = None,
           arrival_before: time | None = None, category: str | None = None,
           kind: str | None = None, max_price: Decimal | None = Query(None, ge=0),
           max_minutes: int | None = Query(None, gt=0), position: str | None = None,
           available_only: bool = False):
    """В SQL подставляется только константа SEAT_STATE; значения фильтров передаются параметрами."""
    if origin == destination and origin_city == destination_city:
        raise HTTPException(422, 'Выберите разные пункты отправления и прибытия',
                            headers={'X-Error-Code': 'SAME_STATION'})
    with engine.connect() as c:
        today = rows(c, """SELECT coalesce(min((now() AT TIME ZONE timezone)::date),
            (now() AT TIME ZONE 'Europe/Moscow')::date) AS day FROM stations
            WHERE CASE WHEN :city THEN city_id=:origin ELSE id=:origin END""",
            city=origin_city, origin=origin)[0]['day']
        if day < today:
            raise HTTPException(422, 'Дата поездки не может быть в прошлом')
        if origin_city != destination_city:
            station_id, city_id = (destination, origin) if origin_city else (origin, destination)
            if rows(c, 'SELECT id FROM stations WHERE id=:station AND city_id=:city',
                    station=station_id, city=city_id):
                raise HTTPException(422, 'Станция входит в выбранный город. Укажите разные пункты.')
        return rows(c, f"""
            SELECT t.id,n.number,n.name,n.category,n.branded,t.sale_mode,a.seq AS from_seq,b.seq AS to_seq,
                st.name AS origin_name,sz.name AS destination_name,a.departure,b.arrival,
                st.timezone AS origin_timezone,sz.timezone AS destination_timezone,
                CASE WHEN t.sale_mode='numbered' THEN coalesce(stock.available,0) END AS available,
                CASE WHEN t.sale_mode='numbered' THEN coalesce(stock.options,'[]'::jsonb)
                    ELSE jsonb_build_array(jsonb_build_object('kind','unassigned','price',ticket.price::text)) END AS options,
                CASE WHEN t.sale_mode='numbered' THEN coalesce(stock.available,0)>0
                    ELSE ticket.price IS NOT NULL END AS on_sale
            FROM trips t JOIN trains n ON n.id=t.train_id
            JOIN stops a ON a.trip_id=t.id JOIN stops b ON b.trip_id=t.id AND b.seq>a.seq
            JOIN stations st ON st.id=a.station_id JOIN stations sz ON sz.id=b.station_id
            LEFT JOIN LATERAL (
                SELECT fare('unassigned',n.category,b.km-a.km) AS price
                WHERE t.sale_mode='unassigned'
            ) ticket ON true
            LEFT JOIN LATERAL (
                SELECT sum(grouped.available)::int AS available,
                    jsonb_agg(jsonb_build_object('kind',grouped.kind,'price',grouped.price::text,
                        'available',grouped.available) ORDER BY grouped.price, grouped.kind) AS options
                FROM (
                    SELECT s.kind, min(quote.price) AS price,
                        count(*) FILTER (WHERE allocation.state='free') AS available
                    FROM seat_details s JOIN layout_details l ON l.kind=s.kind
                    CROSS JOIN LATERAL ({SEAT_STATE}) allocation
                    CROSS JOIN LATERAL (SELECT fare(s.kind,n.category,b.km-a.km) AS price) quote
                    WHERE s.trip_id=t.id AND (CAST(:kind AS text) IS NULL OR s.kind=:kind)
                        AND (CAST(:price AS numeric) IS NULL OR quote.price<=:price)
                        AND (CAST(:position AS text) IS NULL OR l.geometry IN ('berths','side_berths') AND
                            CASE WHEN l.seats_per_group=2 OR mod(s.number,2)=1 THEN 'lower' ELSE 'upper' END=:position)
                    GROUP BY s.kind
                ) grouped
            ) stock ON t.sale_mode='numbered'
            WHERE CASE WHEN :oc THEN st.city_id=:o ELSE a.station_id=:o END
              AND CASE WHEN :dc THEN sz.city_id=:d ELSE b.station_id=:d END
              AND st.active AND sz.active AND a.departure>statement_timestamp() AND t.status='published'
              AND (a.departure AT TIME ZONE st.timezone)::date=:day
              AND (CAST(:depart AS time) IS NULL OR (a.departure AT TIME ZONE st.timezone)::time>=:depart)
              AND (CAST(:arrive AS time) IS NULL OR (b.arrival AT TIME ZONE sz.timezone)::time<=:arrive)
              AND (CAST(:category AS text) IS NULL OR n.category=:category OR :category='branded' AND n.branded)
              AND (CAST(:minutes AS integer) IS NULL OR b.arrival-a.departure <= make_interval(mins=>:minutes))
              AND (t.sale_mode='numbered' AND (stock.options IS NOT NULL OR
                       CAST(:kind AS text) IS NULL AND CAST(:price AS numeric) IS NULL AND CAST(:position AS text) IS NULL)
                   OR t.sale_mode='unassigned' AND (CAST(:kind AS text) IS NULL OR :kind='unassigned')
                       AND CAST(:position AS text) IS NULL AND ticket.price IS NOT NULL
                       AND (CAST(:price AS numeric) IS NULL OR ticket.price<=:price))
              AND (NOT :available OR t.sale_mode='unassigned' OR stock.available>0)
            ORDER BY a.departure,t.id,a.seq,b.seq""", o=origin, d=destination, day=day,
            oc=origin_city, dc=destination_city, depart=departure_after, arrive=arrival_before,
            category=category, kind=kind, price=max_price, minutes=max_minutes,
            position=position, available=available_only)


@router.get('/trips/{trip}/seats')
def seats(trip: int, from_seq: int, to_seq: int):
    if from_seq >= to_seq:
        raise HTTPException(422, 'Выберите участок по направлению движения поезда')
    with engine.connect() as c:
        return rows(c, f"""SELECT s.id,s.trip_id,s.car,s.number,s.kind,
            seat_position(s.kind,s.number) AS position,
            l.service_class,l.services,l.geometry,l.seats_per_group,
            fare(s.kind,n.category,b.km-a.km)::text AS price,
            CASE WHEN t.status<>'published' OR a.departure<=statement_timestamp()
                THEN 'restricted' ELSE allocation.state END AS state,
            t.status='published' AND a.departure>statement_timestamp() AND allocation.state='free' AS available
            FROM seat_details s JOIN layout_details l ON l.kind=s.kind
            JOIN trips t ON t.id=s.trip_id JOIN trains n ON n.id=t.train_id
            JOIN stops a ON a.trip_id=s.trip_id AND a.seq=:f
            JOIN stops b ON b.trip_id=s.trip_id AND b.seq=:d
            CROSS JOIN LATERAL ({SEAT_STATE}) allocation
            WHERE s.trip_id=:t ORDER BY s.car,s.number""", t=trip, f=from_seq, d=to_seq)
