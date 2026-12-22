CREATE TABLE routes(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,name text NOT NULL UNIQUE,active boolean NOT NULL DEFAULT true);
CREATE TABLE route_stops(route_id bigint NOT NULL REFERENCES routes,seq int NOT NULL CHECK(seq>0),station_id bigint NOT NULL REFERENCES stations,km numeric(10,2) NOT NULL CHECK(km>=0),arrival_minutes int NOT NULL CHECK(arrival_minutes>=0),departure_minutes int NOT NULL CHECK(departure_minutes>=arrival_minutes),PRIMARY KEY(route_id,seq),UNIQUE(route_id,station_id));
ALTER TABLE trips ADD COLUMN route_id bigint REFERENCES routes;
CREATE FUNCTION protect_route() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF EXISTS(SELECT 1 FROM trips WHERE route_id=OLD.route_id) THEN RAISE EXCEPTION 'Маршрут уже использован рейсом. Создайте новую версию маршрута'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW; END $$;
CREATE TRIGGER route_history BEFORE UPDATE OR DELETE ON route_stops FOR EACH ROW EXECUTE FUNCTION protect_route();
