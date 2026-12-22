-- A product can be no longer for sale. Every product, cart, order and file that already exists is kept.

-- backend/catalog

-- False hides the product, and nobody can put it in a cart. A cart or an order that already holds it goes on as before.
ALTER TABLE products ADD COLUMN is_for_sale boolean NOT NULL DEFAULT true;

-- Every product so far is for sale. From now on each new product must say so itself. An older version of the shop that
-- still runs does not know this column, so the sample products it adds are never for sale.
ALTER TABLE products ALTER COLUMN is_for_sale SET DEFAULT false;

-- The first sample products were all about mending. The plain ones of today take their place.
UPDATE products SET is_for_sale = false WHERE id IN (
  'the-mending-hour',
  'sewing-tin',
  'repaired-stoneware-bowl',
  'mending-lesson',
  'repair-while-you-wait'
);
