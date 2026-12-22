import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  callAtOnce,
  countRows,
  ebookId,
  fillCart,
  notebookId,
  openTestShop,
  type OrderResult,
  paymentFor,
  placeOrder,
  placePaidOrder,
  stockOf,
} from './test-shop.ts';

test('repeating checkout keeps one order, which shows the same', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop);

  const first = await shop.call<OrderResult>('checkout', { purchase_code });
  const second = await shop.call<OrderResult>('checkout', { purchase_code });

  assert.deepEqual(second, { ...first, checkout_number: first.checkout_number + 1 });
  assert.equal(await countRows(shop, 'orders'), 1);
  assert.equal(await countRows(shop, 'order_items'), 1);
});

test('two checkouts at once make one order', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop);
  const checkout = { tool: 'checkout', args: { purchase_code } };

  const checkouts = await callAtOnce(shop, { table: 'carts', code: purchase_code }, [checkout, checkout]);

  for (const { refusal } of checkouts) assert.equal(refusal, undefined);
  assert.equal(await countRows(shop, 'orders'), 1);
  assert.equal(await countRows(shop, 'order_items'), 1);
  const order = await shop.call<OrderResult>('get_order', { purchase_code });
  assert.equal(order.checkout_number, 2);
  assert.equal((await shop.call<OrderResult>('pay_order', paymentFor(order))).status, 'paid');
});

// Whichever call comes first is held up halfway, by locking the product it is busy with. Then the other one arrives.
for (const first of ['set_quantity', 'checkout'] as const) {
  test(`an order that can be paid holds the same products as its cart when ${first} is overtaken`, async (t) => {
    const shop = await openTestShop(t);
    const { purchase_code } = await fillCart(shop);
    await shop.db.query(
      `INSERT INTO products (id, name, description, type, price_euro_cents, is_for_sale)
       VALUES ('second-book', 'Second book', '', 'digital', 100, true)`,
    );
    const setQuantity = { tool: 'set_quantity', args: { purchase_code, product_id: 'second-book', quantity: 1 } };
    const checkout = { tool: 'checkout', args: { purchase_code } };

    const calls = await callAtOnce(
      shop,
      { table: 'products', id: first === 'set_quantity' ? 'second-book' : ebookId },
      first === 'set_quantity' ? [setQuantity, checkout] : [checkout, setQuantity],
    );
    for (const { refusal } of calls) assert.equal(refusal, undefined);

    const order = await shop.call<OrderResult>('get_order', { purchase_code });
    const payment = await shop.attempt<OrderResult>('pay_order', paymentFor(order));
    if (first === 'set_quantity') assert.equal(payment.result?.items.length, 2);
    else assert.match(payment.refusal ?? '', /cart changed/);
  });
}

test('repeating payment pays once and takes the stock once', async (t) => {
  const shop = await openTestShop(t, { secondsUntilReady: 0 });
  const order = await placeOrder(shop, { [notebookId]: 2 });

  const first = await shop.call<OrderResult>('pay_order', paymentFor(order));
  const second = await shop.call<OrderResult>('pay_order', paymentFor(order));

  assert.equal(first.status, 'paid');
  assert.deepEqual(second, first);
  assert.equal(await countRows(shop, 'payments'), 1);
  assert.equal(await stockOf(shop, notebookId), 23);
});

test('two payments of the same order at once pay once and take the stock once', async (t) => {
  const shop = await openTestShop(t, { secondsUntilReady: 0 });
  const order = await placeOrder(shop, { [notebookId]: 2 });
  const payment = { tool: 'pay_order', args: paymentFor(order) };

  const [first, second] = await callAtOnce<OrderResult>(
    shop,
    { table: 'carts', code: order.purchase_code },
    [payment, payment],
  );

  assert.equal(first!.result?.status, 'paid');
  assert.deepEqual(second, first);
  assert.equal(await countRows(shop, 'payments'), 1);
  assert.equal(await stockOf(shop, notebookId), 23);
});

test('many buyers at once each get their own order and file', async (t) => {
  const shop = await openTestShop(t);

  // More buyers than the shop has database connections, so some must wait for their turn.
  const orders = await Promise.all(Array.from({ length: 50 }, () => placePaidOrder(shop)));

  assert.equal(new Set(orders.map((order) => order.purchase_code)).size, 50);
  assert.equal(await countRows(shop, 'payments'), 50);
  for (const order of orders) {
    const download = await fetch(order.downloads[0]!.url);
    assert.equal(download.status, 200);
    await download.arrayBuffer();
  }
});

test('a checkout that fails halfway leaves no order, and can be tried again', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop);
  t.mock.method(console, 'error', () => {}); // the failure below is meant to be logged

  // Saving the order succeeds, then saving its items fails.
  await shop.db.query('ALTER TABLE order_items ADD CONSTRAINT always_fails CHECK (false)');
  const message = await shop.callAndFail('checkout', { purchase_code });
  assert.match(message, /safe to try the same call again/);
  assert.doesNotMatch(message, /always_fails|order_items/, 'database details must not reach the buyer');
  assert.equal(await countRows(shop, 'orders'), 0);

  await shop.db.query('ALTER TABLE order_items DROP CONSTRAINT always_fails');
  const order = await shop.call<OrderResult>('checkout', { purchase_code });
  assert.equal(order.items.length, 1);
});
