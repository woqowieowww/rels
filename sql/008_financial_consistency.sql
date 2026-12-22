ALTER TABLE payments ALTER COLUMN created_at SET DEFAULT clock_timestamp();

CREATE FUNCTION validate_finance() RETURNS trigger LANGUAGE plpgsql AS $$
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
        OR sale.amount<>ticket.amount OR refund.amount<>ticket.amount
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
    INSERT INTO payments(booking_id,kind,amount) VALUES(b,'REFUND_SUCCESS',r.amount);
    RETURN b;
END $$;

CREATE CONSTRAINT TRIGGER booking_finance_consistent AFTER INSERT OR UPDATE OF status ON bookings
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION validate_finance();
CREATE CONSTRAINT TRIGGER payment_finance_consistent AFTER INSERT ON payments
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION validate_finance();

CREATE OR REPLACE FUNCTION reserve_seat(u bigint,t bigint,s bigint,f int,d int,p jsonb)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE result bigint; cost numeric; mode text; leaves_at timestamptz; reserved_at timestamptz;
BEGIN
    SELECT sale_mode INTO mode FROM trips WHERE id=t AND status='published' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Рейс недоступен'; END IF;
    IF (mode='numbered') IS DISTINCT FROM (s IS NOT NULL) THEN
        RAISE EXCEPTION 'Для этого рейса выбран неверный режим продажи';
    END IF;
    SELECT fare(CASE WHEN mode='unassigned' THEN 'unassigned' ELSE x.kind END,n.category,b.km-a.km),a.departure
      INTO cost,leaves_at FROM stops a JOIN stops b ON b.trip_id=a.trip_id
      JOIN trips r ON r.id=a.trip_id JOIN trains n ON n.id=r.train_id
      LEFT JOIN seats x ON x.trip_id=a.trip_id AND x.id=s
      WHERE a.trip_id=t AND a.seq=f AND b.seq=d AND f<d AND (s IS NULL OR x.id IS NOT NULL);
    IF cost IS NULL OR leaves_at<=clock_timestamp() THEN RAISE EXCEPTION 'Проверьте место, участок и время отправления'; END IF;
    IF s IS NOT NULL THEN
        UPDATE bookings SET status='expired' WHERE seat_id=s AND status='held'
            AND expires_at<=clock_timestamp() AND from_seq<d AND to_seq>f;
    END IF;
    reserved_at := clock_timestamp();
    INSERT INTO bookings(owner_id,trip_id,seat_id,from_seq,to_seq,passenger,amount,created_at,expires_at)
    VALUES(u,t,s,f,d,p,cost,reserved_at,reserved_at+interval '10 minutes') RETURNING id INTO result;
    IF leaves_at<=clock_timestamp() THEN RAISE EXCEPTION 'Поезд уже отправился со станции посадки'; END IF;
    RETURN result;
END $$;
