-- Everything needed to buy physical products, alone or together with digital ones.
-- Every cart, order and payment that already exists is kept.

-- backend/catalog

-- Every product so far is digital. From now on each new product must say what it is.
ALTER TABLE products ADD COLUMN type text NOT NULL DEFAULT 'digital' CHECK (type IN ('digital', 'physical'));
ALTER TABLE products ALTER COLUMN type DROP DEFAULT;

-- How many are left. Only physical products have a stock: a digital product never runs out.
ALTER TABLE products ADD COLUMN stock integer CHECK (stock >= 0);
ALTER TABLE products ADD CHECK ((type = 'physical') = (stock IS NOT NULL));

-- backend/cart

-- One private code now opens a cart and its order. A buyer who already has an order keeps the order's
-- code, because their download links contain it. The old code of that cart stops working.
UPDATE carts SET code = orders.code FROM orders WHERE orders.cart_id = carts.id;
ALTER TABLE orders DROP COLUMN code;

-- Goes up each time the content of the cart changes, so an order can tell whether it still matches its cart.
ALTER TABLE carts ADD COLUMN version integer NOT NULL DEFAULT 1;

ALTER TABLE cart_items ADD COLUMN quantity integer NOT NULL DEFAULT 1 CHECK (quantity > 0);
ALTER TABLE cart_items ALTER COLUMN quantity DROP DEFAULT;

-- backend/orders

-- The version of the cart that was checked out. An order can only be paid while its cart still has this version.
ALTER TABLE orders ADD COLUMN cart_version integer NOT NULL DEFAULT 1;
ALTER TABLE orders ALTER COLUMN cart_version DROP DEFAULT;

-- Goes up with each checkout of the same cart. A payment names the checkout it pays for.
ALTER TABLE orders ADD COLUMN checkout_number integer NOT NULL DEFAULT 1;

-- Where the buyer collects the parcel. Empty for an order without physical products.
ALTER TABLE orders ADD COLUMN pickup_point_id text;

ALTER TABLE order_items ADD COLUMN quantity integer NOT NULL DEFAULT 1 CHECK (quantity > 0);
ALTER TABLE order_items ALTER COLUMN quantity DROP DEFAULT;

-- backend/delivery

-- All physical products of an order travel as one parcel. It has a row here once the buyer has collected it.
-- Until then its status follows from the payment time, so there is nothing to store.
CREATE TABLE collected_parcels (
  order_id     bigint PRIMARY KEY REFERENCES orders, -- a parcel is collected at most once
  collected_at timestamptz NOT NULL DEFAULT now()
);
