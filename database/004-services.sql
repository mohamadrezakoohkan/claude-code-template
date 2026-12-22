-- Everything needed to buy services at a time the buyer chooses, alone or together with other products.
-- Every product, cart, order and payment that already exists is kept.

-- backend/catalog

-- A service has no stock, like a digital product: what can run out is its times.
ALTER TABLE products DROP CONSTRAINT products_type_check;
ALTER TABLE products ADD CHECK (type IN ('digital', 'physical', 'service'));

-- backend/cart

-- When the chosen service starts. Empty for every other product. A cart holds a service once, at one time.
ALTER TABLE cart_items ADD COLUMN service_start timestamptz;
ALTER TABLE cart_items ADD CHECK (service_start IS NULL OR quantity = 1);

-- backend/orders

-- A copy of the time in the cart at checkout. The order does not hold the time for the buyer: a payment does.
ALTER TABLE order_items ADD COLUMN service_start timestamptz;
ALTER TABLE order_items ADD CHECK (service_start IS NULL OR quantity = 1);

-- backend/delivery

-- Where the buyer of a service must go.
CREATE TABLE services (
  product_id text PRIMARY KEY REFERENCES products,
  place      text NOT NULL
);

-- The times that are taken. Only a paid order can take one.
CREATE TABLE booked_times (
  product_id    text NOT NULL REFERENCES services,
  service_start timestamptz NOT NULL,
  order_id      bigint NOT NULL REFERENCES payments (order_id),
  PRIMARY KEY (product_id, service_start) -- one buyer per time
);
