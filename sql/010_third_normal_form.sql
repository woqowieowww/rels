LOCK TABLE bookings, payments, seats, trip_carriages, carriages, cities, stations,
    carriage_layouts IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM payments p JOIN bookings b ON b.id=p.booking_id
               WHERE p.amount<>b.amount) THEN
        RAISE EXCEPTION 'Сумма операции отличается от стоимости билета. Проверьте платежи до миграции';
    END IF;
    IF EXISTS (SELECT 1 FROM seats GROUP BY trip_id,car HAVING count(DISTINCT kind)>1)
       OR EXISTS (SELECT 1 FROM seats s JOIN trip_carriages t USING(trip_id,car)
                  JOIN carriages c ON c.id=t.carriage_id WHERE c.kind<>s.kind) THEN
        RAISE EXCEPTION 'Противоречивые типы вагонов. Проверьте составы до миграции';
    END IF;
END $$;

CREATE TABLE city_aliases (
    city_id bigint REFERENCES cities ON DELETE CASCADE,
    alias text,
    PRIMARY KEY (city_id,alias)
);
CREATE TABLE station_aliases (
    station_id bigint REFERENCES stations ON DELETE CASCADE,
    alias text,
    PRIMARY KEY (station_id,alias)
);
INSERT INTO city_aliases SELECT DISTINCT id,unnest(aliases) FROM cities;
INSERT INTO station_aliases SELECT DISTINCT id,unnest(aliases) FROM stations;
ALTER TABLE cities DROP COLUMN aliases;
ALTER TABLE stations DROP COLUMN aliases;
CREATE VIEW city_details AS
    SELECT c.*, ARRAY(SELECT alias FROM city_aliases WHERE city_id=c.id ORDER BY alias) AS aliases
    FROM cities c;
CREATE VIEW station_details AS
    SELECT s.*, ARRAY(SELECT alias FROM station_aliases WHERE station_id=s.id ORDER BY alias) AS aliases
    FROM stations s;

CREATE TABLE services (name text PRIMARY KEY);
CREATE TABLE carriage_layout_services (
    kind text REFERENCES carriage_layouts ON DELETE CASCADE,
    service text REFERENCES services ON UPDATE CASCADE,
    PRIMARY KEY (kind,service)
);
INSERT INTO services SELECT DISTINCT unnest(services) FROM carriage_layouts;
INSERT INTO carriage_layout_services SELECT DISTINCT kind,unnest(services) FROM carriage_layouts;
ALTER TABLE carriage_layouts DROP COLUMN services;
CREATE VIEW layout_details AS
    SELECT l.*, ARRAY(SELECT service FROM carriage_layout_services
                      WHERE kind=l.kind ORDER BY service) AS services
    FROM carriage_layouts l;

-- Плановый вагон хранит тип до назначения физического вагона из парка.
ALTER TABLE carriages ADD FOREIGN KEY (kind) REFERENCES carriage_layouts;
ALTER TABLE trip_carriages
    ALTER COLUMN carriage_id DROP NOT NULL,
    ADD COLUMN layout_kind text REFERENCES carriage_layouts,
    ADD CHECK (num_nonnulls(carriage_id,layout_kind)=1);
INSERT INTO trip_carriages(trip_id,car,layout_kind)
    SELECT DISTINCT trip_id,car,kind FROM seats ON CONFLICT (trip_id,car) DO NOTHING;
ALTER TABLE seats
    ADD FOREIGN KEY (trip_id,car) REFERENCES trip_carriages(trip_id,car),
    DROP COLUMN kind, DROP COLUMN position;
CREATE TRIGGER trip_carriage_history BEFORE UPDATE OR DELETE ON trip_carriages
    FOR EACH ROW EXECUTE FUNCTION guard_seat_change();
CREATE VIEW seat_details AS
    SELECT s.*, coalesce(c.kind,t.layout_kind) AS kind
    FROM seats s JOIN trip_carriages t USING(trip_id,car)
    LEFT JOIN carriages c ON c.id=t.carriage_id;

-- Реквизиты пассажира относятся к конкретному билету; старые записи могут быть неполными.
CREATE TABLE passengers (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name text,
    birth date,
    document text,
    document_type text,
    contact text
);
CREATE FUNCTION record_passenger(p jsonb) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE person passengers;
BEGIN
    INSERT INTO passengers(name,birth,document,document_type,contact)
    VALUES (p->>'name',(p->>'birth')::date,p->>'document',p->>'document_type',p->>'contact')
    RETURNING * INTO person;
    IF jsonb_strip_nulls(to_jsonb(person)-'id') IS DISTINCT FROM jsonb_strip_nulls(p) THEN
        RAISE EXCEPTION 'Нестандартные данные пассажира. Перенос без потери полей невозможен';
    END IF;
    RETURN person.id;
END $$;
CREATE TRIGGER passenger_history BEFORE UPDATE OR DELETE ON passengers
    FOR EACH ROW EXECUTE FUNCTION protect_history();

-- Перенос данных не должен попадать в журнал как пользовательская правка.
ALTER TABLE bookings DISABLE TRIGGER booking_history;
ALTER TABLE bookings DISABLE TRIGGER booking_audit;
ALTER TABLE bookings ADD COLUMN car int, ADD COLUMN seat_number int, ADD COLUMN passenger_id bigint;
UPDATE bookings b SET (car,seat_number)=(SELECT s.car,s.number FROM seats s WHERE s.id=b.seat_id),
                      passenger_id=record_passenger(b.passenger);
ALTER TABLE bookings
    DROP COLUMN passenger, DROP COLUMN seat_id,
    ALTER COLUMN passenger_id SET NOT NULL,
    ADD UNIQUE (passenger_id),
    ADD FOREIGN KEY (passenger_id) REFERENCES passengers,
    ADD CHECK ((car IS NULL)=(seat_number IS NULL)),
    ADD FOREIGN KEY (trip_id,car,seat_number) REFERENCES seats(trip_id,car,number),
    ADD CONSTRAINT bookings_no_overlap EXCLUDE USING gist
        (trip_id WITH =, car WITH =, seat_number WITH =, int4range(from_seq,to_seq,'[)') WITH &&)
        WHERE (car IS NOT NULL AND status IN ('held','paid'));
CREATE INDEX bookings_active_seat ON bookings(trip_id,car,seat_number,from_seq,to_seq)
    WHERE status IN ('held','paid');
CREATE INDEX bookings_trip_unassigned ON bookings(trip_id) WHERE car IS NULL;
ALTER TABLE bookings ENABLE TRIGGER booking_history;
ALTER TABLE bookings ENABLE TRIGGER booking_audit;

-- При повторной печати сохраняются названия и часовые пояса на момент оформления.
CREATE TABLE ticket_prints (
    booking_id bigint PRIMARY KEY REFERENCES bookings,
    train text NOT NULL,
    train_name text NOT NULL,
    origin text NOT NULL,
    destination text NOT NULL,
    departure timestamptz NOT NULL,
    arrival timestamptz NOT NULL,
    origin_timezone text NOT NULL,
    destination_timezone text NOT NULL,
    service_class text,
    legacy_format boolean NOT NULL DEFAULT false
);
INSERT INTO ticket_prints
SELECT id,snapshot->>'train',snapshot->>'train_name',snapshot->>'origin',snapshot->>'destination',
       (snapshot->>'departure')::timestamptz,(snapshot->>'arrival')::timestamptz,
       snapshot->>'origin_timezone',snapshot->>'destination_timezone',snapshot->>'service_class',
       NOT (snapshot ? 'sale_mode')
FROM bookings;
CREATE TRIGGER print_history BEFORE UPDATE OR DELETE ON ticket_prints
    FOR EACH ROW EXECUTE FUNCTION protect_history();

CREATE VIEW booking_details AS
    SELECT b.id,b.owner_id,b.trip_id,s.id AS seat_id,b.from_seq,b.to_seq,
           jsonb_strip_nulls(to_jsonb(p)-'id') AS passenger,b.amount,b.status,
           b.expires_at,b.created_at,
           (to_jsonb(i)-'booking_id'-'legacy_format'-'service_class')
             || jsonb_build_object('car',b.car,'number',b.seat_number,'kind',s.kind)
             || CASE WHEN i.legacy_format THEN '{}'::jsonb ELSE jsonb_build_object(
                    'sale_mode',CASE WHEN b.car IS NULL THEN 'unassigned' ELSE 'numbered' END,
                    'service_class',i.service_class) END AS snapshot,
           b.cashier_id
    FROM bookings b JOIN passengers p ON p.id=b.passenger_id
    JOIN ticket_prints i ON i.booking_id=b.id
    LEFT JOIN seat_details s ON (s.trip_id,s.car,s.number)=(b.trip_id,b.car,b.seat_number);

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM bookings b LEFT JOIN booking_details v ON v.id=b.id
               WHERE (b.snapshot-'arrival'-'departure') IS DISTINCT FROM
                     (v.snapshot-'arrival'-'departure')) THEN
        RAISE EXCEPTION 'Печатные данные билетов отличаются после переноса';
    END IF;
END $$;
ALTER TABLE bookings DROP COLUMN snapshot;

ALTER TABLE payments DROP COLUMN amount;
CREATE VIEW payment_details AS
    SELECT p.id,p.booking_id,p.kind,b.amount,p.created_at
    FROM payments p JOIN bookings b ON b.id=p.booking_id;

CREATE OR REPLACE FUNCTION guard_booking_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP='DELETE' THEN RAISE EXCEPTION 'История заказов не удаляется'; END IF;
    IF (to_jsonb(NEW)-'status') IS DISTINCT FROM (to_jsonb(OLD)-'status') THEN
        RAISE EXCEPTION 'Данные оформленного заказа неизменяемы';
    END IF;
    IF NEW.status<>OLD.status AND NOT (
        (OLD.status='held' AND NEW.status IN ('paid','expired','cancelled','failed'))
        OR (OLD.status='paid' AND NEW.status='refunded')) THEN
        RAISE EXCEPTION 'Недопустимый переход статуса';
    END IF;
    RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION checkout_demo(b bigint,success boolean) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE r bookings;
BEGIN
    SELECT * INTO r FROM bookings WHERE id=b FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Заказ не найден'; END IF;
    IF (r.status='paid' AND success) OR (r.status='failed' AND NOT success) THEN RETURN b; END IF;
    IF r.status<>'held' OR r.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'Бронь истекла или закрыта'; END IF;
    IF (SELECT departure FROM stops WHERE trip_id=r.trip_id AND seq=r.from_seq)<=clock_timestamp() THEN
        RAISE EXCEPTION 'Поезд уже отправился со станции посадки';
    END IF;
    IF NOT success THEN UPDATE bookings SET status='failed' WHERE id=b; RETURN b; END IF;
    UPDATE bookings SET status='paid' WHERE id=b;
    INSERT INTO payments(booking_id,kind) VALUES(b,'SALE_SUCCESS');
    RETURN b;
END $$;
CREATE OR REPLACE FUNCTION booking_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE mode text;
BEGIN
    SELECT sale_mode INTO mode FROM trips WHERE id=NEW.trip_id FOR SHARE;
    IF (mode='numbered') IS DISTINCT FROM (NEW.car IS NOT NULL) THEN
        RAISE EXCEPTION 'Для этого рейса выбран неверный режим продажи';
    END IF;
    SELECT CASE WHEN role='cashier' THEN id END INTO NEW.cashier_id FROM users WHERE id=NEW.owner_id;
    RETURN NEW;
END $$;

CREATE FUNCTION capture_ticket_print() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO ticket_prints(booking_id,train,train_name,origin,destination,departure,arrival,
                              origin_timezone,destination_timezone,service_class)
    SELECT NEW.id,n.number,n.name,sa.name,sz.name,a.departure,z.arrival,sa.timezone,sz.timezone,l.service_class
    FROM trips t JOIN trains n ON n.id=t.train_id
    JOIN stops a ON a.trip_id=t.id AND a.seq=NEW.from_seq
    JOIN stops z ON z.trip_id=t.id AND z.seq=NEW.to_seq
    JOIN stations sa ON sa.id=a.station_id JOIN stations sz ON sz.id=z.station_id
    LEFT JOIN seat_details s ON s.car=NEW.car AND s.number=NEW.seat_number AND s.trip_id=t.id
    LEFT JOIN carriage_layouts l ON l.kind=s.kind
    WHERE t.id=NEW.trip_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Не удалось сохранить данные билета'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER ticket_print_insert AFTER INSERT ON bookings
    FOR EACH ROW EXECUTE FUNCTION capture_ticket_print();

CREATE OR REPLACE FUNCTION validate_finance() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ticket bookings; sale payments; refund payments; booking_key bigint;
BEGIN
    IF TG_TABLE_NAME='bookings' THEN booking_key := NEW.id;
    ELSE booking_key := NEW.booking_id;
    END IF;
    SELECT * INTO ticket FROM bookings WHERE id=booking_key;
    SELECT * INTO sale FROM payments WHERE booking_id=booking_key AND kind='SALE_SUCCESS';
    SELECT * INTO refund FROM payments WHERE booking_id=booking_key AND kind='REFUND_SUCCESS';
    IF (sale.id IS NOT NULL) IS DISTINCT FROM (ticket.status IN ('paid','refunded'))
        OR (refund.id IS NOT NULL) IS DISTINCT FROM (ticket.status='refunded')
        OR sale.created_at<ticket.created_at OR refund.created_at<sale.created_at THEN
        RAISE EXCEPTION 'Платежи не согласованы со статусом, суммой или временем заказа';
    END IF;
    RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION refund_ticket(b bigint) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE r bookings;
BEGIN
    SELECT * INTO r FROM bookings WHERE id=b FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Заказ не найден'; END IF;
    IF r.status='refunded' THEN RETURN b; END IF;
    IF r.status<>'paid' OR (SELECT departure FROM stops WHERE trip_id=r.trip_id AND seq=r.from_seq)<=clock_timestamp() THEN
        RAISE EXCEPTION 'Возврат недоступен';
    END IF;
    UPDATE bookings SET status='refunded' WHERE id=b;
    INSERT INTO payments(booking_id,kind) VALUES(b,'REFUND_SUCCESS');
    RETURN b;
END $$;

CREATE OR REPLACE FUNCTION reserve_seat(u bigint,t bigint,s bigint,f int,d int,p jsonb)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE result bigint; cost numeric; mode text; leaves_at timestamptz; reserved_at timestamptz; car_no int; seat_no int;
BEGIN
    SELECT sale_mode INTO mode FROM trips WHERE id=t AND status='published' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Рейс недоступен'; END IF;
    IF (mode='numbered') IS DISTINCT FROM (s IS NOT NULL) THEN
        RAISE EXCEPTION 'Для этого рейса выбран неверный режим продажи';
    END IF;
    SELECT fare(CASE WHEN mode='unassigned' THEN 'unassigned' ELSE x.kind END,n.category,b.km-a.km),a.departure,x.car,x.number
      INTO cost,leaves_at,car_no,seat_no FROM stops a JOIN stops b ON b.trip_id=a.trip_id
      JOIN trips r ON r.id=a.trip_id JOIN trains n ON n.id=r.train_id
      LEFT JOIN seat_details x ON x.trip_id=a.trip_id AND x.id=s
      WHERE a.trip_id=t AND a.seq=f AND b.seq=d AND f<d AND (s IS NULL OR x.id IS NOT NULL);
    IF cost IS NULL OR leaves_at<=clock_timestamp() THEN RAISE EXCEPTION 'Проверьте место, участок и время отправления'; END IF;
    IF s IS NOT NULL THEN
        UPDATE bookings SET status='expired' WHERE trip_id=t AND car=car_no AND seat_number=seat_no AND status='held'
            AND expires_at<=clock_timestamp() AND from_seq<d AND to_seq>f;
    END IF;
    reserved_at := clock_timestamp();
    INSERT INTO bookings(owner_id,trip_id,car,seat_number,from_seq,to_seq,passenger_id,amount,created_at,expires_at)
    VALUES(u,t,car_no,seat_no,f,d,record_passenger(p),cost,reserved_at,reserved_at+interval '10 minutes') RETURNING id INTO result;
    IF leaves_at<=clock_timestamp() THEN RAISE EXCEPTION 'Поезд уже отправился со станции посадки'; END IF;
    RETURN result;
END $$;

CREATE OR REPLACE FUNCTION passenger_trip_stats(p_owner_id bigint, p_start timestamptz, p_end timestamptz)
RETURNS TABLE (
    tickets bigint,
    refunds bigint,
    sales_amount numeric,
    refund_amount numeric,
    net_amount numeric,
    directions jsonb
)
LANGUAGE sql STABLE AS $$
    WITH period_payments AS (
        SELECT b.trip_id, b.from_seq, b.to_seq, p.kind, b.amount
        FROM bookings b JOIN payments p ON p.booking_id = b.id
        WHERE b.owner_id = p_owner_id AND p.created_at >= p_start AND p.created_at < p_end
    ), totals AS (
        SELECT count(*) FILTER (WHERE kind = 'SALE_SUCCESS') AS tickets,
               count(*) FILTER (WHERE kind = 'REFUND_SUCCESS') AS refunds,
               coalesce(sum(amount) FILTER (WHERE kind = 'SALE_SUCCESS'), 0) AS sales,
               coalesce(sum(amount) FILTER (WHERE kind = 'REFUND_SUCCESS'), 0) AS refunded
        FROM period_payments
    ), top_directions AS (
        SELECT origin.id AS origin_id, destination.id AS destination_id,
               origin.name AS origin, destination.name AS destination, count(*) AS tickets
        FROM period_payments p
        JOIN stops a ON a.trip_id = p.trip_id AND a.seq = p.from_seq
        JOIN stops z ON z.trip_id = p.trip_id AND z.seq = p.to_seq
        JOIN stations origin ON origin.id = a.station_id
        JOIN stations destination ON destination.id = z.station_id
        WHERE p.kind = 'SALE_SUCCESS'
        GROUP BY origin.id, destination.id
        ORDER BY tickets DESC, origin.name, destination.name
        LIMIT 5
    )
    SELECT t.tickets, t.refunds, t.sales, t.refunded, t.sales - t.refunded,
           coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.tickets DESC, d.origin, d.destination)
                     FROM top_directions d), '[]'::jsonb)
    FROM totals t;
$$;
