import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import type { Pool } from 'pg';
import {
  type CartResult,
  ebookId,
  lessonId,
  openTestShop,
  type OrderResult,
  paymentFor,
  stockOf,
  tinId,
} from './test-shop.ts';

/** Makes the tables of an older version of the shop, which had only these files. */
async function runSqlFiles(db: Pool, fileNames: string[]): Promise<void> {
  await db.query(
    'CREATE TABLE applied_sql_files (file_name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())',
  );
  for (const fileName of fileNames) {
    await db.query(await readFile(new URL(`../database/${fileName}`, import.meta.url), 'utf8'));
    await db.query('INSERT INTO applied_sql_files (file_name) VALUES ($1)', [fileName]);
  }
}

/** Leaves the database as the first version of the shop did, when it only sold the e-book. */
async function useFirstVersion(db: Pool): Promise<void> {
  await runSqlFiles(db, ['001-first-purchase.sql']);
  await db.query(`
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

/** Leaves the database as the second version did, with one parcel collected, one paid and one not paid. */
async function useSecondVersion(db: Pool): Promise<void> {
  await runSqlFiles(db, ['001-first-purchase.sql', '002-physical-products.sql']);
  await addParcels(db);
}

/** The third version held the same data. It only refused more. */
async function useThirdVersion(db: Pool): Promise<void> {
  await runSqlFiles(db, ['001-first-purchase.sql', '002-physical-products.sql', '003-only-paid-parcels.sql']);
  await addParcels(db);
}

async function addParcels(db: Pool): Promise<void> {
  await db.query(`
    INSERT INTO products (id, name, description, type, price_euro_cents, stock)
      VALUES ('sewing-tin', 'Sewing Tin', 'A small tin.', 'physical', 1850, 20);
    INSERT INTO carts (code) VALUES ('collected'), ('paid'), ('unpaid');
    INSERT INTO cart_items (cart_id, product_id, quantity) SELECT id, 'sewing-tin', 1 FROM carts;
    INSERT INTO orders (cart_id, cart_version, pickup_point_id) SELECT id, version, 'old-market' FROM carts;
    INSERT INTO order_items (order_id, product_id, product_name, quantity, price_euro_cents)
      SELECT id, 'sewing-tin', 'Sewing Tin', 1, 1850 FROM orders;
    INSERT INTO payments (order_id, amount_euro_cents, paid_at)
      SELECT orders.id, 1850, '2026-12-01T12:00:00Z' FROM orders JOIN carts ON carts.id = cart_id WHERE code <> 'unpaid';
    INSERT INTO collected_parcels (order_id, collected_at)
      SELECT orders.id, '2026-12-01T13:00:00Z' FROM orders JOIN carts ON carts.id = cart_id WHERE code = 'collected';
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

test('parcels from before the database refused unpaid ones are kept, and the others can still be collected', async (t) => {
  const shop = await openTestShop(t, { prepareDatabase: useSecondVersion });
  const ready = {
    time_zone: 'Europe/Madrid',
    ready_at: '2026-12-01T13:01:00+01:00',
    ready_at_label: 'Tuesday 1 December 2026, 13:01:00, Madrid time (UTC+1)',
    ready_in_seconds: 0,
  };

  const collected = await shop.call<OrderResult>('get_order', { purchase_code: 'collected' });
  assert.equal(collected.items[0]!.status, 'collected');
  assert.deepEqual(collected.parcel, {
    ...ready,
    collected_at: '2026-12-01T14:00:00+01:00',
    collected_at_label: 'Tuesday 1 December 2026, 14:00:00, Madrid time (UTC+1)',
  });

  const paid = await shop.call<OrderResult>('get_order', { purchase_code: 'paid' });
  assert.deepEqual(paid.parcel, { ...ready, collected_at: null, collected_at_label: null });
  assert.equal((await shop.call<OrderResult>('collect_parcel', { purchase_code: 'paid' })).items[0]!.status, 'collected');

  const unpaid = await shop.call<OrderResult>('get_order', { purchase_code: 'unpaid' });
  assert.equal((await shop.call<OrderResult>('pay_order', paymentFor(unpaid))).status, 'paid');
});

test('a shop from before services keeps its data and also sells services, in old carts too', async (t) => {
  const shop = await openTestShop(t, { prepareDatabase: useThirdVersion });
  assert.equal(await stockOf(shop, tinId), 20);

  const statusOf = async (purchase_code: string) =>
    (await shop.call<OrderResult>('get_order', { purchase_code })).items.map((item) => [item.status, item.service_time]);
  assert.deepEqual(await statusOf('collected'), [['collected', null]]);
  assert.deepEqual(await statusOf('paid'), [['ready_for_pickup', null]]);
  assert.deepEqual(await statusOf('unpaid'), [['awaiting_payment', null]]);

  const purchase_code = 'unpaid';
  await shop.call('set_time', { purchase_code, product_id: lessonId, start: '2027-01-04T15:00:00+01:00' });
  const order = await shop.call<OrderResult>('checkout', { purchase_code, pickup_point_id: 'old-market' });
  const paidOrder = await shop.call<OrderResult>('pay_order', paymentFor(order));
  assert.deepEqual(paidOrder.items.map((item) => item.status), ['booked', 'on_its_way']);
  assert.equal(await stockOf(shop, tinId), 19);
});
