import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  callTwiceAtOnce,
  ebookId,
  fillCart,
  openTestShop,
  type OrderResult,
  placeOrder,
  type TestShop,
  waitForBlockedRequests,
  whileLocked,
} from './test-shop.ts';

async function countRows(shop: TestShop, table: 'orders' | 'order_items' | 'payments'): Promise<number> {
  return (await shop.db.query(`SELECT 1 FROM ${table}`)).rows.length;
}

test('repeating checkout returns the same order', async (t) => {
  const shop = await openTestShop(t);
  const cart_code = await fillCart(shop);

  const first = await shop.call<OrderResult>('checkout', { cart_code });
  const second = await shop.call<OrderResult>('checkout', { cart_code });

  assert.deepEqual(second, first);
  assert.equal(await countRows(shop, 'orders'), 1);
});

test('two checkouts at once make one order', async (t) => {
  const shop = await openTestShop(t);
  const cart_code = await fillCart(shop);

  const [first, second] = await callTwiceAtOnce<OrderResult>(
    shop,
    'checkout',
    { cart_code },
    { table: 'carts', code: cart_code },
  );

  assert.deepEqual(second, first);
  assert.equal(await countRows(shop, 'orders'), 1);
  assert.equal(await countRows(shop, 'order_items'), 1);
});

// Whichever call comes first is held up halfway, by locking the product it is busy with. Then the other one arrives.
for (const first of ['add_to_cart', 'checkout'] as const) {
  test(`a cart and its order hold the same products when ${first} is overtaken`, async (t) => {
    const shop = await openTestShop(t);
    const cart_code = await fillCart(shop);
    await shop.db.query(
      `INSERT INTO products (id, name, description, price_euro_cents) VALUES ('second-book', 'Second book', '', 100)`,
    );
    const calls = {
      add_to_cart: { args: { cart_code, product_id: 'second-book' }, busyWith: 'second-book' },
      checkout: { args: { cart_code }, busyWith: ebookId },
    };
    const second = first === 'checkout' ? 'add_to_cart' : 'checkout';
    const send = (tool: 'add_to_cart' | 'checkout') =>
      shop.client.callTool({ name: tool, arguments: calls[tool].args });

    const bothCalls = await whileLocked(shop.db, { table: 'products', id: calls[first].busyWith }, async () => {
      const firstCall = send(first);
      await waitForBlockedRequests(shop.db, 1);
      const secondCall = send(second);
      // The second call must wait for the first one. If it does not, it finishes and the check below fails.
      await Promise.race([waitForBlockedRequests(shop.db, 2), secondCall]);
      return [firstCall, secondCall];
    });
    await Promise.all(bothCalls);

    const inCart = await shop.db.query('SELECT product_id FROM cart_items ORDER BY product_id');
    const inOrder = await shop.db.query('SELECT product_id FROM order_items ORDER BY product_id');
    assert.deepEqual(inOrder.rows, inCart.rows);
    assert.equal(inOrder.rows.length, first === 'add_to_cart' ? 2 : 1);
  });
}

test('repeating payment pays once', async (t) => {
  const shop = await openTestShop(t);
  const { order_code } = await placeOrder(shop);

  const first = await shop.call<OrderResult>('pay_order', { order_code });
  const second = await shop.call<OrderResult>('pay_order', { order_code });

  assert.equal(first.status, 'paid');
  assert.deepEqual(second, first);
  assert.equal(await countRows(shop, 'payments'), 1);
});

test('two payments at once pay once', async (t) => {
  const shop = await openTestShop(t);
  const { order_code } = await placeOrder(shop);

  const [first, second] = await callTwiceAtOnce<OrderResult>(
    shop,
    'pay_order',
    { order_code },
    { table: 'orders', code: order_code },
  );

  assert.equal(first.status, 'paid');
  assert.deepEqual(second, first);
  assert.equal(await countRows(shop, 'payments'), 1);
});

test('many buyers at once each get their own order and file', async (t) => {
  const shop = await openTestShop(t);

  // More buyers than the shop has database connections, so some must wait for their turn.
  const orders = await Promise.all(
    Array.from({ length: 50 }, async () => {
      const { order_code } = await placeOrder(shop);
      return shop.call<OrderResult>('pay_order', { order_code });
    }),
  );

  assert.equal(new Set(orders.map((order) => order.order_code)).size, 50);
  assert.equal(await countRows(shop, 'payments'), 50);
  for (const order of orders) {
    const download = await fetch(order.downloads[0]!.url);
    assert.equal(download.status, 200);
    await download.arrayBuffer();
  }
});

test('a checkout that fails halfway leaves no order, and can be tried again', async (t) => {
  const shop = await openTestShop(t);
  const cart_code = await fillCart(shop);
  t.mock.method(console, 'error', () => {}); // the failure below is meant to be logged

  // Saving the order succeeds, then saving its items fails.
  await shop.db.query('ALTER TABLE order_items ADD CONSTRAINT always_fails CHECK (false)');
  const message = await shop.callAndFail('checkout', { cart_code });
  assert.match(message, /safe to try the same call again/);
  assert.doesNotMatch(message, /always_fails|order_items/, 'database details must not reach the buyer');
  assert.equal(await countRows(shop, 'orders'), 0);

  await shop.db.query('ALTER TABLE order_items DROP CONSTRAINT always_fails');
  const order = await shop.call<OrderResult>('checkout', { cart_code });
  assert.equal(order.items.length, 1);
});
