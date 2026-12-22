import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { inTransaction } from '../database/connection.ts';
import { addSampleProducts } from '../database/sample-products.ts';
import { applyTableDefinitions } from '../database/tables.ts';
import { createEmptyDatabase, openTestShop, type OrderResult, placeOrder, undoWhenTestEnds, waitForBlockedRequests } from './test-shop.ts';

test('starting the shop again keeps every order and price', async (t) => {
  const shop = await openTestShop(t);
  const { order_code } = await placeOrder(shop);
  const paidOrder = await shop.call<OrderResult>('pay_order', { order_code });
  await shop.db.query('UPDATE products SET price_euro_cents = 990');

  await applyTableDefinitions(shop.db);
  await addSampleProducts(shop.db);

  assert.deepEqual(await shop.call('get_order', { order_code }), paidOrder);
  const products = await shop.db.query('SELECT price_euro_cents FROM products');
  assert.deepEqual(products.rows, [{ price_euro_cents: 990 }]);
});

test('two shops that start at once on a new database both start', async (t) => {
  const db = await createEmptyDatabase(undoWhenTestEnds(t));

  // Both need this table first. Creating it here, without finishing, holds them up until both are busy.
  const holdUp = await db.connect();
  await holdUp.query('BEGIN');
  await holdUp.query('CREATE TABLE applied_sql_files (file_name text)');
  const starts = Promise.all([applyTableDefinitions(db), applyTableDefinitions(db)]);
  await waitForBlockedRequests(db, 2).finally(() => holdUp.release(true)); // closing undoes the table

  await starts;
  await addSampleProducts(db);
});

test('losing the database connection halfway through a change does not stop the shop', async (t) => {
  const shop = await openTestShop(t);
  t.mock.method(console, 'error', () => {}); // the loss below may be logged

  const change = inTransaction(shop.db, async (transaction) => {
    const { rows } = await transaction.query('SELECT pg_backend_pid() AS id');
    await shop.db.query('SELECT pg_terminate_backend($1)', [rows[0].id]);
    await sleep(100); // the loss arrives now, while no query is running
    await transaction.query('SELECT 1');
  });

  await assert.rejects(change);
  await shop.call('find_products');
});
