-- Every payment has an ID that shows its order without the purchase code: what was bought, how far it is, and where and
-- when it is received. It cannot open or change anything. Every payment that already exists is kept, and gets an ID of
-- its own.

-- backend/payments

-- Makes an ID such as PAY-7K3M-9QTX-2BHD-W5RN: 16 random characters, never I, L, O or U. Each one comes from the first
-- byte of its own random UUID. That byte is fully random, and 32 characters fit in its 256 values without a rest.
CREATE FUNCTION new_payment_id() RETURNS text LANGUAGE sql AS $$
  SELECT 'PAY' || regexp_replace(string_agg(character, ''), '(.{4})', '-\1', 'g')
  FROM (
    SELECT substr('0123456789ABCDEFGHJKMNPQRSTVWXYZ', get_byte(uuid_send(gen_random_uuid()), 0) % 32 + 1, 1) AS character
    FROM generate_series(1, 16)
  ) AS characters
$$;

-- The database makes the ID, so a payment also gets one from an older version of the shop that still runs.
ALTER TABLE payments ADD COLUMN payment_id text NOT NULL UNIQUE DEFAULT new_payment_id();
