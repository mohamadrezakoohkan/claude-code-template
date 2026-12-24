-- A product can be in an area of a category, such as "Labware and teaching" in Bioscience. Every product, cart and order
-- that already exists is kept.

-- backend/catalog

CREATE TABLE areas (
  id          text PRIMARY KEY CHECK (id ~ '^[a-z0-9-]+$'),
  category    text NOT NULL,
  name        text NOT NULL,
  description text NOT NULL, -- what is in it, in one line
  position    integer NOT NULL -- the order in which a buyer sees the areas
);

-- Empty for a general product, so for every product so far, and for what an older version of the shop that still runs adds.
ALTER TABLE products ADD COLUMN area_id text REFERENCES areas;
