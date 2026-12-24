-- A product can say more: facts to compare it by, and a warning if it needs one. Every product, cart and order that
-- already exists is kept.

-- backend/catalog

-- A list such as [{"name": "Size", "value": "A5"}], in the order in which a buyer reads it. An older version of the shop
-- that still runs does not know this column or the next one, so the products it adds have no facts and no warning.
ALTER TABLE products ADD COLUMN facts jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_array_length(facts) <= 8);

-- What a buyer must know before buying it. Empty for a product that needs no warning.
ALTER TABLE products ADD COLUMN warning text CHECK (warning <> '');
