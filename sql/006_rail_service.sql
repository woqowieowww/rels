CREATE TABLE cities (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name text NOT NULL UNIQUE,
    aliases text[] NOT NULL DEFAULT '{}'
);
ALTER TABLE stations ADD COLUMN city_id bigint REFERENCES cities;
ALTER TABLE stations ADD COLUMN aliases text[] NOT NULL DEFAULT '{}';
CREATE INDEX stations_city ON stations(city_id);

ALTER TABLE trains ADD COLUMN category text NOT NULL DEFAULT 'passenger'
    CHECK (category IN ('passenger','fast','express','high_speed','commuter','commuter_express','regional'));
ALTER TABLE trains ADD COLUMN branded boolean NOT NULL DEFAULT false;
ALTER TABLE trips ADD COLUMN sale_mode text NOT NULL DEFAULT 'numbered'
    CHECK (sale_mode IN ('numbered','unassigned'));

CREATE TABLE demo_trips (
    trip_id bigint PRIMARY KEY REFERENCES trips,
    service_key text NOT NULL,
    service_day date NOT NULL,
    UNIQUE (service_key, service_day)
);

CREATE TABLE carriage_layouts (
    kind text PRIMARY KEY,
    service_class text NOT NULL,
    seats_per_group int NOT NULL CHECK (seats_per_group > 0),
    geometry text NOT NULL CHECK (geometry IN ('rows','berths','side_berths')),
    services text[] NOT NULL DEFAULT '{}'
);
INSERT INTO carriage_layouts VALUES
    ('сидячий','Стандарт',4,'rows','{Кондиционер}'),
    ('общий','Общий',4,'rows','{}'),
    ('плацкарт','Стандарт',4,'side_berths','{"Постельное бельё"}'),
    ('купе','Стандарт',4,'berths','{"Постельное бельё",Кондиционер}'),
    ('СВ','Комфорт',2,'berths','{"Постельное бельё",Кондиционер}'),
    ('люкс','Люкс',2,'berths','{"Постельное бельё",Кондиционер,Питание}'),
    ('скоростной','Эконом',4,'rows','{Кондиционер,Розетки}'),
    ('комфорт','Комфорт',3,'rows','{Кондиционер,Розетки}');
ALTER TABLE seats DROP CONSTRAINT seats_kind_check;
ALTER TABLE seats ADD FOREIGN KEY (kind) REFERENCES carriage_layouts;

CREATE TABLE tariffs (
    kind text PRIMARY KEY,
    boarding numeric(10,2) NOT NULL CHECK (boarding >= 0),
    per_km numeric(8,3) NOT NULL CHECK (per_km > 0),
    minimum numeric(10,2) NOT NULL CHECK (minimum > 0)
);
INSERT INTO tariffs VALUES
    ('сидячий',180,2.10,280), ('общий',130,1.55,220), ('плацкарт',420,3.15,680),
    ('купе',600,5.40,950), ('СВ',1150,9.80,1850), ('люкс',1900,16,3200),
    ('скоростной',650,4.25,980), ('комфорт',950,6.10,1450), ('unassigned',38,1.90,52);

CREATE FUNCTION fare(k text, category text, km numeric) RETURNS numeric
LANGUAGE sql STABLE AS $$
    SELECT greatest(minimum, round((boarding + per_km * km) * CASE category
        WHEN 'high_speed' THEN 1.20 WHEN 'express' THEN 1.10 WHEN 'fast' THEN 1.05
        WHEN 'commuter_express' THEN 1.25 WHEN 'regional' THEN 1.08 ELSE 1 END, 2))
    FROM tariffs WHERE kind=k AND km>0
$$;

ALTER TABLE bookings ALTER COLUMN seat_id DROP NOT NULL;
CREATE INDEX bookings_trip_unassigned ON bookings(trip_id) WHERE seat_id IS NULL;

CREATE OR REPLACE FUNCTION booking_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE mode text;
BEGIN
    SELECT sale_mode INTO mode FROM trips WHERE id=NEW.trip_id FOR SHARE;
    IF (mode='numbered') IS DISTINCT FROM (NEW.seat_id IS NOT NULL) THEN
        RAISE EXCEPTION 'Для этого рейса выбран неверный режим продажи';
    END IF;
    SELECT jsonb_build_object(
        'train', n.number, 'train_name', n.name, 'origin', sa.name, 'destination', sz.name,
        'departure', a.departure, 'arrival', z.arrival, 'origin_timezone', sa.timezone,
        'destination_timezone', sz.timezone, 'car', s.car, 'number', s.number, 'kind', s.kind,
        'sale_mode', mode, 'service_class', l.service_class
    ) INTO NEW.snapshot
    FROM trips t JOIN trains n ON n.id=t.train_id
    JOIN stops a ON a.trip_id=t.id AND a.seq=NEW.from_seq
    JOIN stops z ON z.trip_id=t.id AND z.seq=NEW.to_seq
    JOIN stations sa ON sa.id=a.station_id JOIN stations sz ON sz.id=z.station_id
    LEFT JOIN seats s ON s.id=NEW.seat_id AND s.trip_id=t.id
    LEFT JOIN carriage_layouts l ON l.kind=s.kind
    WHERE t.id=NEW.trip_id;
    SELECT CASE WHEN role='cashier' THEN id END INTO NEW.cashier_id FROM users WHERE id=NEW.owner_id;
    RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION guard_trip_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM bookings WHERE trip_id=OLD.id AND
        (status IN ('held','paid') OR NEW.sale_mode<>OLD.sale_mode)) THEN
        RAISE EXCEPTION 'История заказов блокирует изменение рейса';
    END IF;
    IF NEW.sale_mode='unassigned' AND EXISTS (SELECT 1 FROM seats WHERE trip_id=OLD.id) THEN
        RAISE EXCEPTION 'Рейс без закреплённых мест не может содержать нумерованные места';
    END IF;
    RETURN NEW;
END $$;

CREATE FUNCTION guard_seat_sale_mode() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM 1 FROM trips WHERE id=NEW.trip_id AND sale_mode='numbered' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Рейс не предусматривает закреплённые места'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER seat_sale_mode BEFORE INSERT OR UPDATE OF trip_id ON seats
FOR EACH ROW EXECUTE FUNCTION guard_seat_sale_mode();

CREATE OR REPLACE FUNCTION reserve_seat(u bigint,t bigint,s bigint,f int,d int,p jsonb)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE result bigint; cost numeric; mode text;
BEGIN
    SELECT sale_mode INTO mode FROM trips WHERE id=t AND status='published' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Рейс недоступен'; END IF;
    IF (mode='numbered') IS DISTINCT FROM (s IS NOT NULL) THEN
        RAISE EXCEPTION 'Для этого рейса выбран неверный режим продажи';
    END IF;
    SELECT fare(CASE WHEN mode='unassigned' THEN 'unassigned' ELSE x.kind END, n.category, b.km-a.km)
      INTO cost FROM stops a JOIN stops b ON b.trip_id=a.trip_id
      JOIN trips r ON r.id=a.trip_id JOIN trains n ON n.id=r.train_id
      LEFT JOIN seats x ON x.trip_id=a.trip_id AND x.id=s
      WHERE a.trip_id=t AND a.seq=f AND b.seq=d AND f<d AND a.departure>clock_timestamp()
        AND (s IS NULL OR x.id IS NOT NULL);
    IF cost IS NULL THEN RAISE EXCEPTION 'Проверьте место, участок и время отправления'; END IF;
    IF s IS NOT NULL THEN
        UPDATE bookings SET status='expired' WHERE seat_id=s AND status='held'
            AND expires_at<=clock_timestamp() AND from_seq<d AND to_seq>f;
    END IF;
    INSERT INTO bookings(owner_id,trip_id,seat_id,from_seq,to_seq,passenger,amount)
    VALUES(u,t,s,f,d,p,cost) RETURNING id INTO result;
    RETURN result;
END $$;
