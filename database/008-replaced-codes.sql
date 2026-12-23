-- An account can give a purchase that was started in it a new code. The old code then opens nothing any more, and the
-- purchase leaves every other account, also those that were replaced: that deletes rows of account_purchases. Every
-- cart, order, payment and code that already exists is kept.

-- backend/cart

-- Codes that do not open anything any more. Kept only to say so, and for a buyer whose answer got lost.
CREATE TABLE replaced_codes (
  code    text PRIMARY KEY,
  cart_id bigint NOT NULL REFERENCES carts
);

-- backend/accounts

-- True when the purchase was started in this account, so when nobody else had its code before. For the rows that
-- already exist nobody knows, so they get false. So do the rows that an older version of the shop that still runs adds.
ALTER TABLE account_purchases ADD COLUMN is_started_here boolean NOT NULL DEFAULT false;
