import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { readBioscienceProducts } from '../database/bioscience-products.ts';
import { inTransaction } from '../database/connection.ts';
import { addSampleProducts, generalProducts } from '../database/sample-products.ts';
import { applyTableDefinitions } from '../database/tables.ts';
import {
  classId,
  createEmptyDatabase,
  ebookId,
  mugId,
  notebookId,
  openTestShop,
  type OrderResult,
  paymentFor,
  placeOrder,
  placePaidOrder,
  stockOf,
  undoWhenTestEnds,
  waitForBlockedRequests,
  whileLocked,
} from './test-shop.ts';

test('starting the shop again brings the texts of today, and keeps every order, price, stock, file and place', async (t) => {
  const shop = await openTestShop(t, { secondsUntilReady: 0 });
  const readAll = async (table: string) => (await shop.db.query(`SELECT * FROM ${table} ORDER BY 1`)).rows;
  const [productsOfToday, areasOfToday] = [await readAll('products'), await readAll('areas')];
  await shop.db.query(`
    UPDATE products SET price_euro_cents = 990, name = 'Old name', description = 'Old', facts = '[]', warning = 'Old', area_id = NULL;
    UPDATE products SET is_for_sale = false WHERE id = 'e-book';
    UPDATE areas SET name = 'Old', description = 'Old', position = 9 - position;
    UPDATE services SET place = 'Another place';
    UPDATE digital_files SET content = 'Another file';
  `);
  const paidOrder = await placePaidOrder(shop, { [mugId]: 1 });
  const [servicesBefore, filesBefore] = [await readAll('services'), await readAll('digital_files')];

  await applyTableDefinitions(shop.db);
  await addSampleProducts(shop.db);

  assert.deepEqual(
    await readAll('products'),
    productsOfToday.map((product) => ({
      ...product,
      price_euro_cents: 990,
      stock: product.id === mugId ? 0 : product.stock,
      is_for_sale: product.id !== ebookId,
    })),
  );
  assert.deepEqual(await readAll('areas'), areasOfToday);
  assert.deepEqual([await readAll('services'), await readAll('digital_files')], [servicesBefore, filesBefore]);
  assert.equal(paidOrder.items[0]!.product_name, 'Old name');
  assert.deepEqual(await shop.call('get_order', { purchase_code: paidOrder.purchase_code }), paidOrder);
});

test('a shop that starts during a payment waits for it, and never blocks it', async (t) => {
  const shop = await openTestShop(t);
  const order = await placeOrder(shop, { [mugId]: 1, [notebookId]: 1, [classId]: '2027-01-04T15:00:00+01:00' });

  // Both want the mug first. If the start took the class before that, each would wait for a product the other one has.
  const work = await whileLocked(shop.db, { table: 'products', id: mugId }, async () => {
    const payment = shop.attempt<OrderResult>('pay_order', paymentFor(order));
    await waitForBlockedRequests(shop.db, 1);
    const start = addSampleProducts(shop.db);
    await waitForBlockedRequests(shop.db, 2);
    return { payment, start };
  });
  assert.equal((await work.payment).result?.status, 'paid');
  await work.start;
  assert.deepEqual([await stockOf(shop, mugId), await stockOf(shop, notebookId)], [0, 24]);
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
  await Promise.all([addSampleProducts(db), addSampleProducts(db)]);
  const { rows } = await db.query('SELECT count(*)::integer AS products, count(area_id)::integer AS in_areas FROM products');
  const { length } = await readBioscienceProducts();
  assert.deepEqual(rows, [{ products: generalProducts.length + length, in_areas: length }]);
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
