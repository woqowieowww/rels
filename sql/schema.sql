CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE TABLE users(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,email text UNIQUE NOT NULL,name text NOT NULL,password text NOT NULL,role text NOT NULL DEFAULT 'customer' CHECK(role IN ('customer','cashier','admin','viewer')),active boolean NOT NULL DEFAULT true);
CREATE TABLE sessions(token text PRIMARY KEY,user_id bigint NOT NULL REFERENCES users,expires_at timestamptz NOT NULL DEFAULT now()+interval '12 hours');
CREATE TABLE stations(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,name text UNIQUE NOT NULL,timezone text NOT NULL DEFAULT 'Europe/Moscow',active boolean NOT NULL DEFAULT true);
CREATE TABLE trains(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,number text UNIQUE NOT NULL,name text NOT NULL);
CREATE TABLE trips(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,train_id bigint NOT NULL REFERENCES trains,status text NOT NULL DEFAULT 'published' CHECK(status IN ('published','cancelled')));
CREATE TABLE stops(trip_id bigint REFERENCES trips,seq int CHECK(seq>0),station_id bigint NOT NULL REFERENCES stations,arrival timestamptz NOT NULL,departure timestamptz NOT NULL,km numeric(10,2) NOT NULL CHECK(km>=0),PRIMARY KEY(trip_id,seq),UNIQUE(trip_id,station_id),CHECK(departure>=arrival));
CREATE TABLE seats(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,trip_id bigint NOT NULL REFERENCES trips,car int NOT NULL CHECK(car>0),number int NOT NULL CHECK(number>0),kind text NOT NULL CHECK(kind IN ('сидячий','плацкарт','купе')),position text NOT NULL,UNIQUE(trip_id,car,number),UNIQUE(id,trip_id));
CREATE TABLE bookings(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,owner_id bigint NOT NULL REFERENCES users,trip_id bigint NOT NULL REFERENCES trips,seat_id bigint NOT NULL,from_seq int NOT NULL,to_seq int NOT NULL,passenger jsonb NOT NULL,amount numeric(12,2) NOT NULL CHECK(amount>0),status text NOT NULL DEFAULT 'held' CHECK(status IN ('held','paid','refunded','expired','cancelled','failed')),expires_at timestamptz NOT NULL DEFAULT now()+interval '10 minutes',created_at timestamptz NOT NULL DEFAULT now(),FOREIGN KEY(seat_id,trip_id) REFERENCES seats(id,trip_id),FOREIGN KEY(trip_id,from_seq) REFERENCES stops,FOREIGN KEY(trip_id,to_seq) REFERENCES stops,CHECK(from_seq<to_seq),EXCLUDE USING gist(trip_id WITH =,seat_id WITH =,int4range(from_seq,to_seq,'[)') WITH &&) WHERE(status IN ('held','paid')));
CREATE TABLE payments(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,booking_id bigint NOT NULL REFERENCES bookings,kind text NOT NULL CHECK(kind IN ('SALE_SUCCESS','REFUND_SUCCESS')),amount numeric(12,2) NOT NULL CHECK(amount>0),created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(booking_id,kind));
CREATE TABLE audit(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,entity text NOT NULL,entity_id bigint NOT NULL,action text NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX stops_search ON stops(station_id,departure);
CREATE INDEX bookings_owner ON bookings(owner_id);
CREATE INDEX payments_period ON payments(created_at);
CREATE FUNCTION expire_holds() RETURNS void LANGUAGE sql AS $$ UPDATE bookings SET status='expired' WHERE status='held' AND expires_at<=now(); $$;
CREATE FUNCTION reserve_seat(u bigint,t bigint,s bigint,f int,d int,p jsonb) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE result bigint; cost numeric; BEGIN
 PERFORM expire_holds();
 PERFORM 1 FROM trips WHERE id=t AND status='published' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Рейс недоступен'; END IF;
 SELECT greatest(300,round((b.km-a.km)*5*CASE x.kind WHEN 'купе' THEN 2.1 WHEN 'плацкарт' THEN 1.4 ELSE 1 END,2)) INTO cost FROM stops a JOIN stops b ON b.trip_id=a.trip_id JOIN seats x ON x.trip_id=a.trip_id WHERE a.trip_id=t AND a.seq=f AND b.seq=d AND f<d AND x.id=s AND a.departure>now();
 IF cost IS NULL OR cost<=0 THEN RAISE EXCEPTION 'Недопустимый участок или время отправления'; END IF;
 INSERT INTO bookings(owner_id,trip_id,seat_id,from_seq,to_seq,passenger,amount) VALUES(u,t,s,f,d,p,cost) RETURNING id INTO result;
 RETURN result; END $$;
CREATE FUNCTION checkout_demo(b bigint,success boolean) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE r bookings; BEGIN
 SELECT * INTO r FROM bookings WHERE id=b FOR UPDATE;
 IF r.status='paid' THEN RETURN b; END IF;
 IF r.status<>'held' OR r.expires_at<=now() THEN RAISE EXCEPTION 'Бронь истекла или закрыта'; END IF;
 IF NOT success THEN UPDATE bookings SET status='failed' WHERE id=b; RETURN b; END IF;
 UPDATE bookings SET status='paid' WHERE id=b;
 INSERT INTO payments(booking_id,kind,amount) VALUES(b,'SALE_SUCCESS',r.amount);
 RETURN b; END $$;
CREATE FUNCTION refund_ticket(b bigint) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE r bookings; BEGIN
 SELECT * INTO r FROM bookings WHERE id=b FOR UPDATE;
 IF r.status='refunded' THEN RETURN b; END IF;
 IF r.status<>'paid' OR (SELECT departure FROM stops WHERE trip_id=r.trip_id AND seq=r.from_seq)<=now() THEN RAISE EXCEPTION 'Возврат недоступен'; END IF;
 UPDATE bookings SET status='refunded' WHERE id=b;
 INSERT INTO payments(booking_id,kind,amount) VALUES(b,'REFUND_SUCCESS',r.amount);
 RETURN b; END $$;
CREATE FUNCTION audit_change() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN INSERT INTO audit(entity,entity_id,action) VALUES(TG_TABLE_NAME,NEW.id,TG_OP); RETURN NEW; END $$;
CREATE TRIGGER booking_audit AFTER INSERT OR UPDATE ON bookings FOR EACH ROW EXECUTE FUNCTION audit_change();
CREATE TRIGGER payment_audit AFTER INSERT ON payments FOR EACH ROW EXECUTE FUNCTION audit_change();
CREATE FUNCTION protect_history() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Финансовая история неизменяема'; END $$;
CREATE TRIGGER payment_immutable BEFORE UPDATE OR DELETE ON payments FOR EACH ROW EXECUTE FUNCTION protect_history();
CREATE FUNCTION protect_schedule() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF EXISTS(SELECT 1 FROM bookings WHERE trip_id=OLD.trip_id AND status IN ('held','paid')) THEN RAISE EXCEPTION 'Рейс имеет действующие билеты или брони'; END IF; RETURN NEW; END $$;
CREATE TRIGGER schedule_guard BEFORE UPDATE OR DELETE ON stops FOR EACH ROW EXECUTE FUNCTION protect_schedule();
