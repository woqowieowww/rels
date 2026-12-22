CREATE FUNCTION passenger_trip_stats(p_owner_id bigint, p_start timestamptz, p_end timestamptz)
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
        SELECT b.trip_id, b.from_seq, b.to_seq, p.kind, p.amount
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

CREATE TABLE trip_reviews (
    booking_id bigint PRIMARY KEY REFERENCES bookings(id),
    rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 10),
    comment text NOT NULL DEFAULT '' CHECK (char_length(comment) <= 1000),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE FUNCTION guard_trip_review() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.booking_id <> OLD.booking_id THEN
            RAISE EXCEPTION 'Отзыв привязан к исходному билету';
        END IF;
        NEW.created_at := OLD.created_at;
        NEW.updated_at := clock_timestamp();
    END IF;
    PERFORM b.id FROM bookings b
        JOIN stops z ON z.trip_id = b.trip_id AND z.seq = b.to_seq
        WHERE b.id = NEW.booking_id AND b.status = 'paid' AND z.arrival <= clock_timestamp()
        FOR UPDATE OF b;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Отзыв можно оставить после прибытия по оплаченному билету';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trip_review_guard BEFORE INSERT OR UPDATE ON trip_reviews
    FOR EACH ROW EXECUTE FUNCTION guard_trip_review();

CREATE PROCEDURE save_trip_review(p_booking_id bigint, p_rating smallint, p_comment text)
LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO trip_reviews (booking_id, rating, comment)
    VALUES (p_booking_id, p_rating, p_comment)
    ON CONFLICT (booking_id) DO UPDATE SET rating = EXCLUDED.rating, comment = EXCLUDED.comment;
END;
$$;
