import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import type { Pool } from 'pg';
import { type CartResult, ebookId, openTestShop, type OrderResult, paymentFor } from './test-shop.ts';

/** Leaves the database as the first version of the shop did, when it only sold the e-book. */
async function useFirstVersion(db: Pool): Promise<void> {
  await db.query(await readFile(new URL('../database/001-first-purchase.sql', import.meta.url), 'utf8'));
  await db.query(`
    CREATE TABLE applied_sql_files (file_name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
    INSERT INTO applied_sql_files (file_name) VALUES ('001-first-purchase.sql');

    INSERT INTO products VALUES ('the-mending-hour', 'The Mending Hour (e-book)', 'A short e-book.', 490);
    INSERT INTO digital_files VALUES ('the-mending-hour', 'the-mending-hour.txt', 'text/plain; charset=utf-8', 'THE MENDING HOUR');

    INSERT INTO carts (code) VALUES ('cart_empty'), ('cart_filled'), ('cart_ordered'), ('cart_paid');
    INSERT INTO cart_items SELECT id, 'the-mending-hour' FROM carts WHERE code <> 'cart_empty';
    INSERT INTO orders (code, cart_id) SELECT 'order_unpaid', id FROM carts WHERE code = 'cart_ordered';
    INSERT INTO orders (code, cart_id) SELECT 'order_paid', id FROM carts WHERE code = 'cart_paid';
    INSERT INTO order_items SELECT id, 'the-mending-hour', 'The Mending Hour (e-book)', 450 FROM orders;
    INSERT INTO payments (order_id, amount_euro_cents, paid_at)
      SELECT id, 450, '2026-12-01T12:00:00Z' FROM orders WHERE code = 'order_paid';
  `);
}

test('carts, orders and payments from before physical products still work, with one code each', async (t) => {
  const shop = await openTestShop(t, { prepareDatabase: useFirstVersion });

  // A paid order opens with its order code, and so do its cart and its old download link.
  const paidOrder = await shop.call<OrderResult>('get_order', { purchase_code: 'order_paid' });
  assert.equal(paidOrder.status, 'paid');
  assert.equal(paidOrder.total_euro_cents, 450);
  assert.partialDeepStrictEqual(paidOrder.items, [
    { product_id: ebookId, type: 'digital', quantity: 1, price_euro_cents: 450, status: 'ready_to_download' },
  ]);
  const oldLink = await fetch(new URL(`/downloads/order_paid/${ebookId}`, shop.mcpUrl));
  assert.equal(await oldLink.text(), 'THE MENDING HOUR');
  assert.deepEqual(await shop.call('pay_order', paymentFor(paidOrder)), paidOrder);
  const payments = await shop.db.query('SELECT amount_euro_cents, paid_at FROM payments');
  assert.deepEqual(payments.rows, [{ amount_euro_cents: 450, paid_at: new Date('2026-12-01T12:00:00Z') }]);

  // An unpaid order can be paid at the price it was checked out for.
  const unpaidOrder = await shop.call<OrderResult>('get_order', { purchase_code: 'order_unpaid' });
  assert.equal(unpaidOrder.status, 'awaiting_payment');
  assert.equal((await shop.call<OrderResult>('pay_order', paymentFor(unpaidOrder))).total_euro_cents, 450);

  // A cart without an order keeps its cart code.
  const filledCart = await shop.call<CartResult>('get_cart', { purchase_code: 'cart_filled' });
  assert.partialDeepStrictEqual(filledCart.items, [{ product_id: ebookId, quantity: 1 }]);
  assert.equal((await shop.call<OrderResult>('checkout', { purchase_code: 'cart_filled' })).status, 'awaiting_payment');
  assert.deepEqual((await shop.call<CartResult>('get_cart', { purchase_code: 'cart_empty' })).items, []);

  // Each purchase has one code, so the cart code of an order no longer opens anything.
  assert.match(await shop.callAndFail('get_cart', { purchase_code: 'cart_paid' }), /No cart or order/);
});
