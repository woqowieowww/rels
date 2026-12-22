CREATE FUNCTION seat_position(k text, n int) RETURNS text LANGUAGE sql STABLE AS $$
    SELECT CASE WHEN geometry='rows' THEN CASE
        WHEN mod(n-1,seats_per_group) IN (0,seats_per_group-1) THEN 'у окна' ELSE 'у прохода' END
        WHEN seats_per_group=2 THEN 'нижнее'
        WHEN geometry='side_berths' AND n>36 THEN
            CASE WHEN mod(n,2)=1 THEN 'боковое нижнее' ELSE 'боковое верхнее' END
        WHEN mod(n,2)=1 THEN 'нижнее' ELSE 'верхнее' END
    FROM carriage_layouts WHERE kind=k
$$;

CREATE INDEX bookings_active_seat ON bookings(seat_id,from_seq,to_seq)
WHERE status IN ('held','paid');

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
    INSERT INTO payments(booking_id,kind,amount) VALUES(b,'SALE_SUCCESS',r.amount);
    RETURN b;
END $$;
