-- An optional account: eight words that open every purchase in it. It holds nothing about the buyer. Every cart, order
-- and payment that already exists is kept.

-- backend/accounts

CREATE TABLE accounts (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  words_fingerprint bytea NOT NULL UNIQUE CHECK (octet_length(words_fingerprint) = 32), -- SHA-256, never the words
  -- Set once the buyer has new words, which are another account. Then these words never open anything again. The row
  -- stays, so that the shop never gives them to somebody else.
  replaced_by       bigint REFERENCES accounts CHECK (replaced_by <> id),
  created_at        timestamptz NOT NULL DEFAULT now()
);

-- A purchase is a cart with its order. It can be in more than one account. The rows of an account that was replaced stay,
-- but nothing opens that account any more.
CREATE TABLE account_purchases (
  account_id bigint NOT NULL REFERENCES accounts,
  cart_id    bigint NOT NULL REFERENCES carts,
  PRIMARY KEY (account_id, cart_id)
);
