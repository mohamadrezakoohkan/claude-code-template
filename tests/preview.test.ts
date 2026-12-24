// The preview runs the shop on other parts than the real one: tests/preview/. These tests run them without a browser.

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { readBioscienceProducts } from '../database/bioscience-products.ts';
import { generalProducts } from '../database/sample-products.ts';
import { buildPreview } from './preview/build.ts';
import { Pool } from './preview/pg-stand-in.ts';
import { openShopOnPglite } from './preview/shop-on-pglite.ts';
import {
  classId,
  type CodeResult,
  ebookId,
  notebookId,
  type OrderResult,
  paymentFor,
  placeOrder,
  type PurchasesResult,
  testNow,
  toolCallsOf,
  type TrackingResult,
} from './test-shop.ts';

const classStart = '2027-01-05T10:00:00+01:00';

async function openDatabase(t: TestContext): Promise<PGlite> {
  const database = await PGlite.create();
  t.after(() => database.close());
  return database;
}

test('the shop works on the database of the preview: a mixed purchase, refusals and a payment that is undone', async (t) => {
  const { db, client } = await openShopOnPglite(await openDatabase(t), 0, () => testNow);
  const shop = toolCallsOf(client);
  const readStockAndPayments = async () =>
    (await db.query('SELECT stock, (SELECT count(*) FROM payments) AS payments FROM products WHERE id = $1', [notebookId])).rows[0];

  const { facts } = await shop.call<{ facts: { name: string }[] }>('get_product', { product_id: ebookId });
  assert.deepEqual(facts.map(({ name }) => name), ['Format', 'Length', 'Language']);

  const everyType = { [ebookId]: 1, [notebookId]: 2, [classId]: classStart };
  const order = await placeOrder(shop, everyType);
  const tooLate = await placeOrder(shop, everyType);
  const { purchase_code } = order;
  assert.match(
    await shop.callAndFail('set_quantity', { purchase_code, product_id: notebookId, quantity: 26 }),
    /has only 25 left/,
  );
  assert.match(await shop.callAndFail('pay_order', { ...paymentFor(order), simulate_decline: true }), /declined/);
  assert.deepEqual(await readStockAndPayments(), { stock: 25, payments: '0' });

  const paid = await shop.call<OrderResult>('pay_order', paymentFor(order));
  assert.equal(paid.total_euro_cents, 490 + 2 * 650 + 2800);
  assert.deepEqual(await readStockAndPayments(), { stock: 23, payments: '1' });
  const file = await shop.call<{ content: string }>('get_file', { purchase_code, product_id: ebookId });
  assert.equal(file.content, await readFile(new URL('../database/sample-ebook.txt', import.meta.url), 'utf8'));
  const received = await shop.call<OrderResult>('collect_parcel', { purchase_code });
  assert.ok(received.parcel?.collected_at);
  assert.equal(received.items.find((item) => item.product_id === classId)?.status, 'booked');
  const { items } = await shop.call<TrackingResult>('track_order', { payment_id: paid.payment_id });
  assert.deepEqual(items.map((item) => item.status), ['booked', 'ready_to_download', 'collected']);

  // This payment takes the notebooks and is recorded, and only then finds that the time of the class is taken.
  assert.match(await shop.callAndFail('pay_order', paymentFor(tooLate)), /taken by another buyer/);
  assert.deepEqual(await readStockAndPayments(), { stock: 23, payments: '1' });
});

test('the areas work on the database of the preview, and their products can be bought', async (t) => {
  const shop = toolCallsOf((await openShopOnPglite(await openDatabase(t), 0, () => testNow)).client);
  type Found = { products: object[]; products_not_shown: number };
  const { products, products_not_shown } = await shop.call<Found>('find_products');
  assert.deepEqual([products.length, products_not_shown], [generalProducts.length, (await readBioscienceProducts()).length]);
  assert.ok((await shop.call<Found>('find_products', { area_id: 'lab-files' })).products.length > 0);

  const order = await placeOrder(shop, { 'glass-beaker': 1, 'new-lab-checklist': 1 });
  const { purchase_code } = await shop.call<OrderResult>('pay_order', paymentFor(order));
  const file = await shop.call<{ content: string }>('get_file', { purchase_code, product_id: 'new-lab-checklist' });
  assert.equal(file.content, await readFile(new URL('../database/bioscience/files/new-lab-checklist.txt', import.meta.url), 'utf8'));
});

test('an account works on the database of the preview: words, purchases, new words, a new code and refusals', async (t) => {
  const shop = toolCallsOf((await openShopOnPglite(await openDatabase(t), 0, () => testNow)).client);
  const createAccount = async () => (await shop.call<{ account_words: string }>('create_account')).account_words;
  const [old_words, new_words] = [await createAccount(), await createAccount()];
  assert.match(old_words, /^([a-z]+ ){7}[a-z]+$/);

  const order = await placeOrder(shop, { [ebookId]: 1, [notebookId]: 2 });
  await shop.call('pay_order', paymentFor(order));
  const { purchase_code } = await shop.call<OrderResult>('create_cart', { account_words: old_words });
  await shop.call('set_time', { purchase_code, product_id: classId, start: classStart });
  const saved = await shop.call<PurchasesResult>('save_purchase', { account_words: old_words, purchase_code: order.purchase_code });
  assert.deepEqual(
    saved.purchases.map((purchase) => [purchase.purchase_code, purchase.total_euro_cents, purchase.paid_at_label !== null]),
    [[purchase_code, 2800, false], [order.purchase_code, 490 + 2 * 650, true]],
  );

  const replacement = { old_words, new_words };
  const replaced = await shop.call<PurchasesResult>('replace_words', replacement);
  assert.deepEqual(replaced.purchases, saved.purchases);
  assert.deepEqual(await shop.call('replace_words', replacement), replaced);
  assert.deepEqual(await shop.call('get_purchases', { account_words: new_words }), saved);
  assert.match(await shop.callAndFail('create_cart', { account_words: old_words }), /do not open an account/);

  // Only the class was started in the account.
  const { purchase_code: newCode } = await shop.call<CodeResult>('replace_code', { account_words: new_words, purchase_code });
  assert.notEqual(newCode, purchase_code);
  assert.equal((await shop.call<CodeResult>('replace_code', { account_words: new_words, purchase_code })).purchase_code, newCode);
  assert.match(await shop.callAndFail('get_cart', { purchase_code }), /was replaced/);
  const { purchase_code: bookCode } = order;
  assert.match(await shop.callAndFail('replace_code', { account_words: new_words, purchase_code: bookCode }), /started in can get a new code/);
  const { purchases } = await shop.call<PurchasesResult>('get_purchases', { account_words: new_words });
  assert.deepEqual(purchases.map((purchase) => purchase.purchase_code), [newCode, bookCode]);
});

test('orders that a browser stored before payment IDs existed each get one of their own', async (t) => {
  const database = await openDatabase(t);
  const before = toolCallsOf((await openShopOnPglite(database, 0, () => testNow)).client);
  const codes: string[] = [];
  for (const productId of [ebookId, notebookId]) {
    const order = await placeOrder(before, { [productId]: 1 });
    await before.call('pay_order', paymentFor(order));
    codes.push(order.purchase_code);
  }
  await database.exec(`
    ALTER TABLE payments DROP COLUMN payment_id;
    DROP FUNCTION new_payment_id();
    DELETE FROM applied_sql_files WHERE file_name = '006-payment-ids.sql';
  `);

  const now = toolCallsOf((await openShopOnPglite(database, 0, () => testNow)).client);
  const tracked = await Promise.all(
    codes.map(async (purchase_code) => {
      const { payment_id } = await now.call<OrderResult>('get_order', { purchase_code });
      return now.call<TrackingResult>('track_order', { payment_id });
    }),
  );
  assert.deepEqual(tracked.map(({ items }) => items[0]!.status), ['ready_to_download', 'ready_for_pickup']);
  assert.notEqual(tracked[0]!.payment_id, tracked[1]!.payment_id);
});

test('on the one connection of the preview, everybody waits for an open transaction, but not forever', async (t) => {
  const pool = new Pool(await openDatabase(t), 0.2);
  await pool.query('CREATE TABLE notes (text text)');

  const transaction = await pool.connect();
  await transaction.query('BEGIN');
  await transaction.query('INSERT INTO notes VALUES ($1)', ['undone']);
  const waiting = pool.query('SELECT text FROM notes');
  await assert.rejects(transaction.query('SELECT 1 / 0'), /division by zero/);
  transaction.release(true);
  assert.deepEqual((await waiting).rows, [], 'the query waited, and the failed transaction changed nothing');

  const slowTransaction = await pool.connect();
  await slowTransaction.query('BEGIN');
  await slowTransaction.query('INSERT INTO notes VALUES ($1)', ['undone']);
  await assert.rejects(pool.query('SELECT 1'), /not free within 0.2 seconds/);
  const nextInLine = pool.query('SELECT text FROM notes');
  await slowTransaction.query('SELECT 1'); // time in which the next in line could go too early
  slowTransaction.release(true);
  assert.deepEqual((await nextInLine).rows, [], 'it waited too, although the one before it gave up');
});

/**
 * Runs the script of the preview with stand-ins for what a browser has. Node has no indexedDB, so here a stored shop never
 * opens. Each test needs another address, such as another end after the #, because Node runs an address only once.
 */
async function openPage(t: TestContext, script: string, { otherTabHasLock }: { otherTabHasLock: boolean }) {
  const notes: string[] = [];
  const saved = new Map<string, string>();
  type Keep = (lock: object | null) => unknown;
  const locks = {
    // The page asks for a lock that is free now, with options. Without options it waits for it.
    request: async (_name: string, options: object | Keep, keep = options as Keep) =>
      keep(otherTabHasLock && keep !== options ? null : {}),
  };
  const standIns = {
    databaseName: 'stored-shop',
    bytesToLoad: 16e6,
    document: { querySelector: () => ({ set textContent(note: string) { notes.push(note); } }) },
    localStorage: {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value),
      removeItem: (key: string) => saved.delete(key),
    },
    navigator: { locks },
    fetch: async (name: string) => new Response(await readFile(new URL(name, import.meta.resolve('@electric-sql/pglite')))),
  };
  for (const [name, value] of Object.entries(standIns)) {
    const before = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => (before ? Object.defineProperty(globalThis, name, before) : Reflect.deleteProperty(globalThis, name)));
  }
  const { callTool } = await import(new URL(script, import.meta.url).href);
  return { notes, saved, findProducts: (input?: { area_id: string }) => callTool('shop', 'find_products', input) };
}

test('without storage the preview opens an empty shop, but never in place of a stored one', async (t) => {
  const { notes, saved, findProducts } = await openPage(t, './preview/shop-in-page.ts#storage', { otherTabHasLock: false });
  saved.set('stored-shop', 'stored');
  await assert.rejects(findProducts(), { code: 'upstream_error' }); // no refusal, so the page keeps the purchase code
  assert.equal(notes.at(-1), 'Preview');

  saved.clear();
  saved.set('purchase', '{"code":"purchase_of_a_shop_that_is_gone"}');
  assert.ok((await findProducts()).payload.products.length > 0);
  assert.equal(notes.at(-1), 'Preview: forgets all on reload');
  assert.equal(saved.size, 0, 'this shop is not stored, and no code or words of it stay behind');
  assert.equal(globalThis.localStorage, undefined, 'so the page finds that nothing is kept here, and says so');
  assert.ok(!notes.includes('Preview: waiting for another tab'));
});

test('the preview says that it waits for another tab only when it does', async (t) => {
  const { notes, findProducts } = await openPage(t, './preview/shop-in-page.ts#tabs', { otherTabHasLock: true });
  await findProducts();
  assert.deepEqual(notes.slice(0, 2), ['Preview: waiting for another tab', 'Preview: loading 0 of 16 MB']);
});

test('the preview can be built from the page and the backend as they are now, and then opens with every product', async (t) => {
  const files = await buildPreview();
  assert.deepEqual(Object.keys(files), ['index.html', 'preview.js', 'pglite.wasm', 'initdb.wasm', 'pglite.data']);

  const folder = await mkdtemp(join(tmpdir(), 'online-shop-preview-'));
  t.after(() => rm(folder, { recursive: true }));
  await writeFile(join(folder, 'preview.js'), files['preview.js']!);
  const { findProducts } = await openPage(t, pathToFileURL(join(folder, 'preview.js')).href, { otherTabHasLock: false });
  const { products, products_not_shown } = (await findProducts()).payload;
  assert.deepEqual([products.length, products_not_shown], [generalProducts.length, (await readBioscienceProducts()).length]);
  assert.ok((await findProducts({ area_id: 'lab-files' })).payload.products.length > 0);
});
