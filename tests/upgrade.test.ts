import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import type { Pool } from 'pg';
import { bioscienceAreas } from '../database/bioscience-products.ts';
import { addSampleProducts } from '../database/sample-products.ts';
import { openPage } from './page-without-browser.ts';
import {
  type CartResult,
  classId,
  consultationId,
  ebookId,
  mugId,
  notebookId,
  openTestShop,
  type OrderResult,
  paymentFor,
  placeOrder,
  type PurchasesResult,
  stockOf,
  type TimesResult,
  type TrackingResult,
} from './test-shop.ts';

// The sample products of the older versions. Databases of that time still hold them.
const oldEbookId = 'the-mending-hour';
const oldTinId = 'sewing-tin';
const oldBowlId = 'repaired-stoneware-bowl';
const oldLessonId = 'mending-lesson';
const oldRepairId = 'repair-while-you-wait';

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

/** Leaves the database as the fourth version did, with all its sample products, a filled cart and a paid order. */
async function useFourthVersion(db: Pool): Promise<void> {
  await runSqlFiles(db, [
    '001-first-purchase.sql',
    '002-physical-products.sql',
    '003-only-paid-parcels.sql',
    '004-services.sql',
  ]);
  await addSampleProductsOfFourthVersion(db);
  await db.query(`
    INSERT INTO carts (code) VALUES ('filled'), ('paid');
    INSERT INTO cart_items (cart_id, product_id, quantity) SELECT id, 'the-mending-hour', 1 FROM carts;
    INSERT INTO cart_items (cart_id, product_id, quantity) SELECT id, 'sewing-tin', 2 FROM carts;
    INSERT INTO cart_items (cart_id, product_id, quantity, service_start)
      SELECT id, 'mending-lesson', 1, '2027-01-04T15:00:00+01:00' FROM carts WHERE code = 'filled';
    INSERT INTO cart_items (cart_id, product_id, quantity, service_start)
      SELECT id, 'mending-lesson', 1, '2027-01-04T10:00:00+01:00' FROM carts WHERE code = 'paid';

    INSERT INTO orders (cart_id, cart_version, pickup_point_id) SELECT id, version, 'old-market' FROM carts WHERE code = 'paid';
    INSERT INTO order_items (order_id, product_id, product_name, quantity, price_euro_cents, service_start)
      SELECT orders.id, products.id, name, quantity, price_euro_cents, service_start
      FROM orders JOIN cart_items USING (cart_id) JOIN products ON products.id = product_id;
    INSERT INTO payments (order_id, amount_euro_cents, paid_at) SELECT id, 7690, '2026-12-01T12:00:00Z' FROM orders;
    INSERT INTO booked_times SELECT product_id, service_start, order_id FROM order_items WHERE service_start IS NOT NULL;
  `);
}

/** Does what the fourth version did each time it started. */
async function addSampleProductsOfFourthVersion(db: Pool): Promise<void> {
  await db.query(`
    INSERT INTO products (id, name, description, type, price_euro_cents, stock) VALUES
      ('the-mending-hour', 'The Mending Hour (e-book)', 'A short e-book.', 'digital', 490, NULL),
      ('sewing-tin', 'Sewing Tin', 'A small tin.', 'physical', 1850, 20),
      ('repaired-stoneware-bowl', 'Repaired Stoneware Bowl', 'A grey bowl.', 'physical', 6400, 1),
      ('mending-lesson', 'Mending Lesson', 'One hour with a teacher.', 'service', 3500, NULL),
      ('repair-while-you-wait', 'Repair While You Wait', 'One repair.', 'service', 2800, NULL)
      ON CONFLICT DO NOTHING;
    INSERT INTO digital_files
      VALUES ('the-mending-hour', 'the-mending-hour.txt', 'text/plain; charset=utf-8', 'THE MENDING HOUR') ON CONFLICT DO NOTHING;
    INSERT INTO services
      VALUES ('mending-lesson', 'The Mending Room'), ('repair-while-you-wait', 'Repair Counter') ON CONFLICT DO NOTHING;
  `);
}

/** What the versions with accounts but without replaced codes do to put every purchase in every account. */
const saveAsBefore = 'INSERT INTO account_purchases (account_id, cart_id) SELECT accounts.id, carts.id FROM accounts, carts ON CONFLICT DO NOTHING';

/** Does what the fifth to the eighth version did each time they started: they already had the products of today. */
async function addSampleProductsOfEighthVersion(db: Pool): Promise<void> {
  await db.query(`
    INSERT INTO products (id, name, description, type, price_euro_cents, stock, is_for_sale) VALUES
      ('e-book', 'E-book', 'A sample e-book.', 'digital', 490, NULL, true),
      ('notebook', 'Notebook', 'A lined notebook.', 'physical', 650, 25, true),
      ('mug', 'Mug', 'A white mug.', 'physical', 1200, 1, true),
      ('class', 'Class', 'One hour of teaching.', 'service', 2800, NULL, true),
      ('consultation', 'Consultation', 'One hour of advice.', 'service', 3500, NULL, true)
      ON CONFLICT DO NOTHING;
    INSERT INTO services VALUES ('class', 'The classroom of before'), ('consultation', 'The office of before') ON CONFLICT DO NOTHING;
    INSERT INTO digital_files
      VALUES ('e-book', 'e-book.txt', 'text/plain; charset=utf-8', 'THE E-BOOK OF BEFORE') ON CONFLICT DO NOTHING;
  `);
}

/** Leaves the database as the eighth version did, with a paid order, a cart, and a price and a stock that changed since. */
async function useEighthVersion(db: Pool): Promise<void> {
  await runSqlFiles(db, [
    '001-first-purchase.sql',
    '002-physical-products.sql',
    '003-only-paid-parcels.sql',
    '004-services.sql',
    '005-no-longer-for-sale.sql',
    '006-payment-ids.sql',
    '007-accounts.sql',
    '008-replaced-codes.sql',
  ]);
  await addSampleProductsOfEighthVersion(db);
  await db.query(`
    INSERT INTO carts (code) VALUES ('filled'), ('paid');
    INSERT INTO cart_items (cart_id, product_id, quantity) SELECT id, 'e-book', 1 FROM carts;
    INSERT INTO cart_items (cart_id, product_id, quantity) SELECT id, 'notebook', 2 FROM carts;
    INSERT INTO cart_items (cart_id, product_id, quantity, service_start)
      SELECT id, 'class', 1, '2027-01-04T10:00:00+01:00' FROM carts WHERE code = 'paid';

    INSERT INTO orders (cart_id, cart_version, pickup_point_id) SELECT id, version, 'old-market' FROM carts WHERE code = 'paid';
    INSERT INTO order_items (order_id, product_id, product_name, quantity, price_euro_cents, service_start)
      SELECT orders.id, products.id, name, quantity, price_euro_cents, service_start
      FROM orders JOIN cart_items USING (cart_id) JOIN products ON products.id = product_id;
    INSERT INTO payments (order_id, amount_euro_cents, paid_at) SELECT id, 4590, '2026-12-01T12:00:00Z' FROM orders;
    INSERT INTO booked_times SELECT product_id, service_start, order_id FROM order_items WHERE service_start IS NOT NULL;
    UPDATE products SET stock = 17, price_euro_cents = 700 WHERE id = 'notebook';
  `);
}

/** Leaves the database as the seventh version did, with an account that has a purchase. */
async function useSeventhVersion(db: Pool): Promise<void> {
  await runSqlFiles(db, [
    '001-first-purchase.sql',
    '002-physical-products.sql',
    '003-only-paid-parcels.sql',
    '004-services.sql',
    '005-no-longer-for-sale.sql',
    '006-payment-ids.sql',
    '007-accounts.sql',
  ]);
  await addSampleProductsOfEighthVersion(db);
  await db.query(`
    INSERT INTO accounts (words_fingerprint) VALUES (sha256('eightwordsofbefore'));
    INSERT INTO carts (code) VALUES ('saved before');
    INSERT INTO cart_items (cart_id, product_id, quantity) SELECT id, 'e-book', 1 FROM carts;
  `);
  await db.query(saveAsBefore);
}

/** Leaves the database as the ninth version did: the data of the eighth, with facts and warnings, and without areas. */
async function useNinthVersion(db: Pool): Promise<void> {
  await useEighthVersion(db);
  await db.query(await readFile(new URL('../database/009-facts-and-warnings.sql', import.meta.url), 'utf8'));
  await db.query("INSERT INTO applied_sql_files (file_name) VALUES ('009-facts-and-warnings.sql')");
  await addSampleProductsOfNinthVersion(db);
}

/** Does what the ninth version did for a product each time it started. */
async function addSampleProductsOfNinthVersion(db: Pool): Promise<void> {
  await db.query(`
    INSERT INTO products (id, name, description, facts, warning, type, price_euro_cents, stock, is_for_sale)
      VALUES ('mug', 'Mug', 'The mug of before.', '[{"name": "Contents", "value": "1 mug"}]', NULL, 'physical', 1200, 1, true)
      ON CONFLICT (id) DO UPDATE SET
        name = excluded.name, description = excluded.description, facts = excluded.facts, warning = excluded.warning;
  `);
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
    { product_id: oldEbookId, type: 'digital', quantity: 1, price_euro_cents: 450, status: 'ready_to_download' },
  ]);
  const oldLink = await fetch(new URL(`/downloads/order_paid/${oldEbookId}`, shop.mcpUrl));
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
  assert.partialDeepStrictEqual(filledCart.items, [{ product_id: oldEbookId, quantity: 1 }]);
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

test('each payment from before payment IDs gets one of its own, which tracks its order', async (t) => {
  const shop = await openTestShop(t, { prepareDatabase: useSecondVersion });
  const track = async (purchase_code: string) => {
    const { payment_id } = await shop.call<OrderResult>('get_order', { purchase_code });
    return shop.call<TrackingResult>('track_order', { payment_id });
  };
  const collected = await track('collected');
  const paid = await track('paid');
  assert.notEqual(collected.payment_id, paid.payment_id);
  assert.deepEqual([collected.items[0]!.status, paid.items[0]!.status], ['collected', 'ready_for_pickup']);
  assert.equal(collected.paid_at_label, 'Tuesday 1 December 2026, 13:00:00, Madrid time (UTC+1)');
  assert.equal((await shop.call<OrderResult>('get_order', { purchase_code: 'unpaid' })).payment_id, null);
});

test('a payment that an older version of the shop records after the upgrade gets a payment ID too', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await placeOrder(shop, { [ebookId]: 1 });
  // This is how the versions before payment IDs record a payment.
  await shop.db.query('INSERT INTO payments (order_id, amount_euro_cents) SELECT id, 490 FROM orders');

  const { payment_id } = await shop.call<OrderResult>('get_order', { purchase_code });
  const { items } = await shop.call<TrackingResult>('track_order', { payment_id });
  assert.deepEqual(items.map((item) => [item.product_id, item.status]), [[ebookId, 'ready_to_download']]);
});

test('purchases from before accounts can be put in one, and so can those of an older version that still runs', async (t) => {
  const shop = await openTestShop(t, { prepareDatabase: useFourthVersion });
  // This is how the versions before accounts make a cart.
  await shop.db.query(`INSERT INTO carts (code) VALUES ('made later')`);
  await shop.call('set_quantity', { purchase_code: 'made later', product_id: ebookId, quantity: 1 });

  const { account_words } = await shop.call<{ account_words: string }>('create_account');
  for (const purchase_code of ['paid', 'filled', 'made later']) await shop.call('save_purchase', { account_words, purchase_code });
  const { purchases } = await shop.call<PurchasesResult>('get_purchases', { account_words });
  assert.deepEqual(
    purchases.map((purchase) => [purchase.purchase_code, purchase.items.length, purchase.total_euro_cents, purchase.paid_at_label]),
    [
      ['made later', 1, 490, null],
      ['paid', 3, 7690, 'Tuesday 1 December 2026, 13:00:00, Madrid time (UTC+1)'],
      ['filled', 3, 7690, null],
    ],
  );
});

test('purchases from before replaced codes keep their code, and so do those of an older version that still runs', async (t) => {
  const shop = await openTestShop(t, { prepareDatabase: useSeventhVersion });
  await shop.db.query(`INSERT INTO carts (code) VALUES ('made later')`);
  await shop.call('set_quantity', { purchase_code: 'made later', product_id: ebookId, quantity: 1 });
  await shop.db.query(saveAsBefore);

  const account_words = 'eight words of before';
  const list = await shop.call<PurchasesResult>('get_purchases', { account_words });
  assert.deepEqual(
    list.purchases.map((purchase) => [purchase.purchase_code, purchase.can_replace_code]),
    [['made later', false], ['saved before', false]],
  );
  for (const purchase_code of ['saved before', 'made later']) {
    // Saving it again is no proof either: anybody with the code can do that.
    await shop.call('save_purchase', { account_words, purchase_code });
    assert.match(await shop.callAndFail('replace_code', { account_words, purchase_code }), /started in can get a new code.*Nothing was changed/);
  }
  assert.deepEqual(await shop.call('get_purchases', { account_words }), list);

  const { purchase_code } = await shop.call<CartResult>('create_cart', { account_words });
  await shop.call('replace_code', { account_words, purchase_code }); // one that is started now can get a new code
});

test('a shop from before services keeps its data and also sells services, in old carts too', async (t) => {
  const shop = await openTestShop(t, { prepareDatabase: useThirdVersion });
  assert.equal(await stockOf(shop, oldTinId), 20);

  const statusOf = async (purchase_code: string) =>
    (await shop.call<OrderResult>('get_order', { purchase_code })).items.map((item) => [item.status, item.service_time]);
  assert.deepEqual(await statusOf('collected'), [['collected', null]]);
  assert.deepEqual(await statusOf('paid'), [['ready_for_pickup', null]]);
  assert.deepEqual(await statusOf('unpaid'), [['awaiting_payment', null]]);

  const purchase_code = 'unpaid';
  await shop.call('set_time', { purchase_code, product_id: classId, start: '2027-01-04T15:00:00+01:00' });
  const order = await shop.call<OrderResult>('checkout', { purchase_code, pickup_point_id: 'old-market' });
  const paidOrder = await shop.call<OrderResult>('pay_order', paymentFor(order));
  assert.deepEqual(paidOrder.items.map((item) => item.status), ['booked', 'on_its_way']);
  assert.equal(await stockOf(shop, oldTinId), 19);
});

for (const { when, prepareDatabase } of [
  { when: 'in a database of before', prepareDatabase: useFourthVersion },
  { when: 'when a program of before that still runs adds them to a new database', prepareDatabase: undefined },
]) {
  test(`the sample products of before are not for sale ${when}, and the ones of today are`, async (t) => {
    const shop = await openTestShop(t, { prepareDatabase });
    // Either program can start again at any time.
    await addSampleProductsOfFourthVersion(shop.db);
    await addSampleProducts(shop.db);

    const { products } = await shop.call<{ products: { product_id: string }[] }>('find_products');
    assert.deepEqual(products.map((product) => product.product_id), [classId, consultationId, ebookId, mugId, notebookId]);

    const { purchase_code } = await shop.call<CartResult>('create_cart');
    const start = '2027-01-05T10:00:00+01:00';
    for (const product_id of [oldEbookId, oldTinId, oldBowlId, oldLessonId, oldRepairId]) {
      const refusal = await shop.callAndFail('set_quantity', { purchase_code, product_id, quantity: 1 });
      assert.match(refusal, /is no longer for sale/, product_id);
    }
    for (const product_id of [oldLessonId, oldRepairId]) {
      assert.match(await shop.callAndFail('set_time', { purchase_code, product_id, start }), /is no longer for sale/);
    }
    assert.deepEqual((await shop.call<CartResult>('get_cart', { purchase_code })).items, []);
  });
}

test('any other product from before stays for sale', async (t) => {
  const shop = await openTestShop(t, {
    async prepareDatabase(db) {
      await useFourthVersion(db);
      await db.query(`INSERT INTO products (id, name, description, type, price_euro_cents) VALUES ('map', 'Map', '', 'digital', 100)`);
    },
  });
  const { purchase_code } = await shop.call<CartResult>('create_cart');
  await shop.call('set_quantity', { purchase_code, product_id: 'map', quantity: 1 });
});

test('a cart from before with products that are no longer for sale can be paid and received, with a new one added', async (t) => {
  const shop = await openTestShop(t, { prepareDatabase: useFourthVersion, secondsUntilReady: 0 });
  const purchase_code = 'filled';

  const cart = await shop.call<CartResult>('set_quantity', { purchase_code, product_id: mugId, quantity: 1 });
  assert.equal(cart.total_euro_cents, 490 + 2 * 1850 + 3500 + 1200);
  const order = await shop.call<OrderResult>('checkout', { purchase_code, pickup_point_id: 'old-market' });
  await shop.call('pay_order', paymentFor(order));
  const received = await shop.call<OrderResult>('collect_parcel', { purchase_code });
  assert.deepEqual(Object.fromEntries(received.items.map((item) => [item.product_id, item.status])), {
    [oldEbookId]: 'ready_to_download',
    [oldTinId]: 'collected',
    [oldLessonId]: 'booked',
    [mugId]: 'collected',
  });
  assert.equal(await stockOf(shop, oldTinId), 18);
  const file = await shop.call<{ content: string }>('get_file', { purchase_code, product_id: oldEbookId });
  assert.equal(file.content, 'THE MENDING HOUR');
});

test('a refused cart from before gets a next step that the shop then accepts', async (t) => {
  const shop = await openTestShop(t, { prepareDatabase: useFourthVersion });
  const purchase_code = 'filled'; // an e-book, 2 tins and a lesson
  const checkout = { purchase_code, pickup_point_id: 'old-market' };

  await shop.db.query('UPDATE products SET stock = 1 WHERE id = $1', [oldTinId]);
  assert.match(await shop.callAndFail('checkout', checkout), /set_quantity to lower the quantity/);
  await shop.call('set_quantity', { purchase_code, product_id: oldTinId, quantity: 1 });

  // Now the lesson is at a time that somebody else has booked.
  await shop.db.query('UPDATE cart_items SET service_start = $1 WHERE product_id = $2', ['2027-01-04T10:00:00+01:00', oldLessonId]);
  assert.match(await shop.callAndFail('checkout', checkout), /find_times.*set_time to choose another one/);
  const { times } = await shop.call<TimesResult>('find_times', { product_id: oldLessonId });
  await shop.call('set_time', { purchase_code, product_id: oldLessonId, start: times[0]!.start });

  const order = await shop.call<OrderResult>('checkout', checkout);
  assert.equal((await shop.call<OrderResult>('pay_order', paymentFor(order))).status, 'paid');
});

test('a shop from before facts and warnings gets them, and keeps its prices, stock, files, places and orders', async (t) => {
  const shop = await openTestShop(t, { prepareDatabase: useEighthVersion });
  await addSampleProductsOfEighthVersion(shop.db); // an older version that still runs can start again at any time

  const { price_euro_cents, stock, facts, warning, description } = await shop.call<{
    price_euro_cents: number;
    stock: number;
    facts: object[];
    warning: string | null;
    description: string;
  }>('get_product', { product_id: notebookId });
  assert.deepEqual([price_euro_cents, stock, facts.length, warning], [700, 17, 4, null]);
  assert.match(description, /^A lined notebook with a hard cover, A5, 96 pages\./, 'the text of today');

  const paid = await shop.call<OrderResult>('get_order', { purchase_code: 'paid' });
  assert.equal(paid.total_euro_cents, 4590);
  assert.deepEqual(
    paid.items.map((item) => [item.product_name, item.quantity, item.price_euro_cents, item.status, item.service_place]),
    [
      ['Class', 1, 2800, 'booked', 'The classroom of before'],
      ['E-book', 1, 490, 'ready_to_download', null],
      ['Notebook', 2, 650, 'ready_for_pickup', null],
    ],
  );
  const file = await shop.call<{ content: string }>('get_file', { purchase_code: 'paid', product_id: ebookId });
  assert.equal(file.content, 'THE E-BOOK OF BEFORE');

  const order = await shop.call<OrderResult>('checkout', { purchase_code: 'filled', pickup_point_id: 'old-market' });
  assert.equal((await shop.call<OrderResult>('pay_order', paymentFor(order))).total_euro_cents, 490 + 2 * 700);
  assert.equal(await stockOf(shop, notebookId), 15);
});

test('a shop from before areas gets them with their products, and loses nothing', async (t) => {
  // Every column that the ninth version had, of everything that it kept.
  const readAll = async (db: Pool) => ({
    products: (await db.query(`SELECT id, type, price_euro_cents, stock, is_for_sale FROM products WHERE id IN ('e-book', 'notebook', 'mug', 'class', 'consultation') ORDER BY id`)).rows,
    files: (await db.query(`SELECT * FROM digital_files WHERE product_id = 'e-book'`)).rows,
    places: (await db.query('SELECT * FROM services ORDER BY product_id')).rows,
    carts: (await db.query('SELECT * FROM carts ORDER BY id')).rows,
    cartItems: (await db.query('SELECT * FROM cart_items ORDER BY cart_id, product_id')).rows,
    orders: (await db.query('SELECT * FROM orders ORDER BY id')).rows,
    orderItems: (await db.query('SELECT * FROM order_items ORDER BY order_id, product_id')).rows,
    payments: (await db.query('SELECT * FROM payments ORDER BY order_id')).rows,
    bookedTimes: (await db.query('SELECT * FROM booked_times')).rows,
  });
  let before: Awaited<ReturnType<typeof readAll>> | undefined;
  const shop = await openTestShop(t, {
    prepareDatabase: async (db) => {
      await useNinthVersion(db);
      before = await readAll(db);
    },
  });
  await addSampleProductsOfNinthVersion(shop.db); // an older version that still runs can start again at any time
  assert.deepEqual(await readAll(shop.db), before);

  type Found = { products: { product_id: string }[]; areas: { area_id: string }[] };
  const { products, areas } = await shop.call<Found>('find_products');
  assert.deepEqual(products.map(({ product_id }) => product_id), [classId, consultationId, ebookId, mugId, notebookId]);
  assert.deepEqual(areas.map(({ area_id }) => area_id), bioscienceAreas.map(({ id }) => id));

  // The cart from before takes a product of an area too.
  await shop.call('set_quantity', { purchase_code: 'filled', product_id: 'glass-beaker', quantity: 1 });
  const order = await shop.call<OrderResult>('checkout', { purchase_code: 'filled', pickup_point_id: 'old-market' });
  assert.equal((await shop.call<OrderResult>('pay_order', paymentFor(order))).total_euro_cents, 490 + 2 * 700 + 690);
});

test('a product that an older version of the shop adds after the upgrade has a page without facts, and is in no area', async (t) => {
  const shop = await openTestShop(t);
  await shop.db.query(`
    INSERT INTO products (id, name, description, type, price_euro_cents, is_for_sale) VALUES ('map', 'Map', '', 'digital', 100, true)
  `);
  const { facts, warning } = await shop.call<{ facts: object[]; warning: string | null }>('get_product', { product_id: 'map' });
  assert.deepEqual([facts, warning], [[], null]);
  const { products } = await shop.call<{ products: { product_id: string }[] }>('find_products');
  assert.ok(products.some(({ product_id }) => product_id === 'map'), 'so it is shown like a general product');
});

test('a paid order from before keeps its names, prices and file, and the page shows a plain drawing of each type', async (t) => {
  const shop = await openTestShop(t, { prepareDatabase: useFourthVersion });
  const purchase_code = 'paid';

  const order = await shop.call<OrderResult>('get_order', { purchase_code });
  assert.equal(order.total_euro_cents, 7690);
  assert.deepEqual(
    order.items.map((item) => [item.product_name, item.quantity, item.price_euro_cents, item.status, item.service_place]),
    [
      ['Mending Lesson', 1, 3500, 'booked', 'The Mending Room'],
      ['Sewing Tin', 2, 1850, 'ready_for_pickup', null],
      ['The Mending Hour (e-book)', 1, 490, 'ready_to_download', null],
    ],
  );
  const { downloads } = order;
  assert.equal(downloads[0]!.file_name, 'the-mending-hour.txt');
  assert.equal(await (await fetch(downloads[0]!.url)).text(), 'THE MENDING HOUR');

  const page = await readFile(new URL('../interface/index.html', import.meta.url), 'utf8');
  const callTool = async (_server: string, tool: string, input: unknown) => ({
    payload: await shop.call(tool, input as Record<string, unknown>),
  });
  const screen = await openPage(page, callTool, { code: purchase_code, earlierCodes: [] });
  assert.match(screen.text(), /Sewing Tin/);
  for (const type of ['digital', 'physical', 'service']) {
    assert.ok(screen.document.body.find((part) => part.getAttribute('href') === `#drawing-of-${type}`), type);
  }
});
