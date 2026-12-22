BEGIN READ ONLY;

SELECT translate(lower(name), 'ё', 'е') AS station_key, array_agg(id) AS ids
FROM stations GROUP BY 1 HAVING count(*) > 1;

WITH ordered AS (
    SELECT *, lag(departure) OVER route AS previous_departure,
        lag(km) OVER route AS previous_km, row_number() OVER route AS expected_seq
    FROM stops WINDOW route AS (PARTITION BY trip_id ORDER BY seq)
)
SELECT * FROM ordered WHERE seq <> expected_seq OR arrival <= previous_departure OR km <= previous_km;

SELECT trip_id, car, count(*) AS capacity
FROM seats GROUP BY trip_id, car HAVING count(*) <> max(number);

SELECT b.id, b.status, b.created_at, s.departure FROM bookings b
JOIN stops s ON (s.trip_id, s.seq) = (b.trip_id, b.from_seq)
LEFT JOIN ticket_prints i ON i.booking_id=b.id
WHERE b.created_at >= s.departure OR i.booking_id IS NULL;

SELECT b.id, b.status FROM bookings b LEFT JOIN payments p ON p.booking_id = b.id
GROUP BY b.id HAVING count(*) FILTER (WHERE p.kind = 'SALE_SUCCESS') <> (b.status IN ('paid','refunded'))::int
    OR count(*) FILTER (WHERE p.kind = 'REFUND_SUCCESS') <> (b.status = 'refunded')::int;

SELECT b.id FROM bookings b
LEFT JOIN users u ON u.id = b.owner_id
LEFT JOIN stops a ON (a.trip_id,a.seq) = (b.trip_id,b.from_seq)
LEFT JOIN stops z ON (z.trip_id,z.seq) = (b.trip_id,b.to_seq)
LEFT JOIN seats s ON (s.trip_id,s.car,s.number) = (b.trip_id,b.car,b.seat_number)
WHERE u.id IS NULL OR a.trip_id IS NULL OR z.trip_id IS NULL
    OR (b.car IS NOT NULL AND s.id IS NULL);

ROLLBACK;
