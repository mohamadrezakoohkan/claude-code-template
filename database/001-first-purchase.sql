-- Everything needed to buy a digital product.
--
-- Each backend folder writes only its own tables, named below. Any folder may read the others.
-- All money is in whole euro cents: 490 means €4.90.

-- backend/catalog

CREATE TABLE products (
  id               text PRIMARY KEY CHECK (id ~ '^[a-z0-9-]+$'), -- readable, and safe inside a link
  name             text NOT NULL,
  description      text NOT NULL,
  price_euro_cents integer NOT NULL CHECK (price_euro_cents >= 0)
);

-- backend/delivery

-- What a buyer of a digital product receives.
CREATE TABLE digital_files (
  product_id text PRIMARY KEY REFERENCES products,
  file_name  text NOT NULL CHECK (file_name ~ '^[A-Za-z0-9._-]+$'), -- safe inside an HTTP header
  media_type text NOT NULL,
  content    bytea NOT NULL
);

-- backend/cart

-- The code is the buyer's private key to the cart: whoever has it can use the cart.
CREATE TABLE carts (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code       text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE cart_items (
  cart_id    bigint NOT NULL REFERENCES carts,
  product_id text NOT NULL REFERENCES products,
  PRIMARY KEY (cart_id, product_id) -- a cart holds a digital product once
);

-- backend/orders

-- The code is the buyer's private key to the order and its downloads.
CREATE TABLE orders (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code       text NOT NULL UNIQUE,
  cart_id    bigint NOT NULL UNIQUE REFERENCES carts, -- a cart becomes at most one order
  created_at timestamptz NOT NULL DEFAULT now()
);

-- The name and price are copies, so later catalog changes never change an order.
CREATE TABLE order_items (
  order_id         bigint NOT NULL REFERENCES orders,
  product_id       text NOT NULL REFERENCES products,
  product_name     text NOT NULL,
  price_euro_cents integer NOT NULL CHECK (price_euro_cents >= 0),
  PRIMARY KEY (order_id, product_id)
);

-- backend/payments

-- An order is paid when it has a row here.
CREATE TABLE payments (
  order_id          bigint PRIMARY KEY REFERENCES orders, -- an order is paid at most once
  amount_euro_cents integer NOT NULL CHECK (amount_euro_cents >= 0),
  paid_at           timestamptz NOT NULL DEFAULT now()
);
