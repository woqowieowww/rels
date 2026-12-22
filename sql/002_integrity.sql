ALTER TABLE trips DROP CONSTRAINT trips_status_check;
ALTER TABLE trips ADD CHECK(status IN ('draft','published','cancelled'));
ALTER TABLE bookings ADD COLUMN snapshot jsonb NOT NULL DEFAULT '{}';
ALTER TABLE bookings ADD COLUMN cashier_id bigint REFERENCES users;
ALTER TABLE audit ADD COLUMN actor_id bigint REFERENCES users;
CREATE FUNCTION booking_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 SELECT jsonb_build_object('train',n.number,'train_name',n.name,'origin',sa.name,'destination',sz.name,'departure',a.departure,'arrival',z.arrival,'origin_timezone',sa.timezone,'destination_timezone',sz.timezone,'car',s.car,'number',s.number,'kind',s.kind) INTO NEW.snapshot FROM trips t JOIN trains n ON n.id=t.train_id JOIN seats s ON s.id=NEW.seat_id JOIN stops a ON a.trip_id=t.id AND a.seq=NEW.from_seq JOIN stops z ON z.trip_id=t.id AND z.seq=NEW.to_seq JOIN stations sa ON sa.id=a.station_id JOIN stations sz ON sz.id=z.station_id WHERE t.id=NEW.trip_id;
 SELECT CASE WHEN role='cashier' THEN id ELSE NULL END INTO NEW.cashier_id FROM users WHERE id=NEW.owner_id;
 RETURN NEW; END $$;
CREATE TRIGGER capture_snapshot BEFORE INSERT ON bookings FOR EACH ROW EXECUTE FUNCTION booking_snapshot();
UPDATE bookings b SET snapshot=(SELECT jsonb_build_object('train',n.number,'train_name',n.name,'origin',sa.name,'destination',sz.name,'departure',a.departure,'arrival',z.arrival,'origin_timezone',sa.timezone,'destination_timezone',sz.timezone,'car',s.car,'number',s.number,'kind',s.kind) FROM trips t JOIN trains n ON n.id=t.train_id JOIN seats s ON s.id=b.seat_id JOIN stops a ON a.trip_id=t.id AND a.seq=b.from_seq JOIN stops z ON z.trip_id=t.id AND z.seq=b.to_seq JOIN stations sa ON sa.id=a.station_id JOIN stations sz ON sz.id=z.station_id WHERE t.id=b.trip_id);
CREATE FUNCTION guard_booking_history() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'История заказов не удаляется'; END IF;
 IF ROW(NEW.owner_id,NEW.trip_id,NEW.seat_id,NEW.from_seq,NEW.to_seq,NEW.passenger,NEW.amount,NEW.snapshot,NEW.expires_at) IS DISTINCT FROM ROW(OLD.owner_id,OLD.trip_id,OLD.seat_id,OLD.from_seq,OLD.to_seq,OLD.passenger,OLD.amount,OLD.snapshot,OLD.expires_at) THEN RAISE EXCEPTION 'Данные оформленного заказа неизменяемы'; END IF;
 IF NEW.status<>OLD.status AND NOT ((OLD.status='held' AND NEW.status IN ('paid','expired','cancelled','failed')) OR (OLD.status='paid' AND NEW.status='refunded')) THEN RAISE EXCEPTION 'Недопустимый переход статуса'; END IF;
 RETURN NEW; END $$;
CREATE TRIGGER booking_history BEFORE UPDATE OR DELETE ON bookings FOR EACH ROW EXECUTE FUNCTION guard_booking_history();
CREATE FUNCTION guard_trip_change() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF EXISTS(SELECT 1 FROM bookings WHERE trip_id=OLD.id AND status IN ('held','paid')) THEN RAISE EXCEPTION 'Действующие билеты блокируют изменение рейса'; END IF;
 RETURN NEW; END $$;
CREATE TRIGGER trip_guard BEFORE UPDATE ON trips FOR EACH ROW EXECUTE FUNCTION guard_trip_change();
CREATE FUNCTION guard_seat_change() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF EXISTS(SELECT 1 FROM bookings WHERE trip_id=OLD.trip_id) THEN RAISE EXCEPTION 'Состав имеет историю бронирований'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW; END $$;
CREATE TRIGGER seat_guard BEFORE UPDATE OR DELETE ON seats FOR EACH ROW EXECUTE FUNCTION guard_seat_change();
CREATE OR REPLACE FUNCTION protect_schedule() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF EXISTS(SELECT 1 FROM bookings WHERE trip_id=OLD.trip_id) THEN RAISE EXCEPTION 'Расписание имеет историю заказов'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW; END $$;
