CREATE OR REPLACE FUNCTION checkout_demo(b bigint,success boolean) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE r bookings; BEGIN
 SELECT * INTO r FROM bookings WHERE id=b FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Заказ не найден'; END IF;
 IF r.status='paid' THEN RETURN b; END IF;
 IF r.status<>'held' OR r.expires_at<=now() THEN RAISE EXCEPTION 'Бронь истекла или закрыта'; END IF;
 IF (SELECT departure FROM stops WHERE trip_id=r.trip_id AND seq=r.from_seq)<=now() THEN RAISE EXCEPTION 'Поезд уже отправился со станции посадки'; END IF;
 IF NOT success THEN UPDATE bookings SET status='failed' WHERE id=b; RETURN b; END IF;
 UPDATE bookings SET status='paid' WHERE id=b;
 INSERT INTO payments(booking_id,kind,amount) VALUES(b,'SALE_SUCCESS',r.amount);
 RETURN b; END $$;
