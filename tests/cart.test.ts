import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  bowlId,
  callAtOnce,
  type CartResult,
  countRows,
  ebookId,
  fillCart,
  openTestShop,
  type OrderResult,
  paymentFor,
  placeOrder,
  placePaidOrder,
  stockOf,
  tinId,
} from './test-shop.ts';

/** What a cart or an order holds, as { product_id: quantity }. */
const quantitiesOf = ({ items }: CartResult | OrderResult) =>
  Object.fromEntries(items.map((item) => [item.product_id, item.quantity]));

test('setting a quantity replaces it, and 0 removes the product', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop, { [ebookId]: 1 });
  const set = (product_id: string, quantity: number) =>
    shop.call<CartResult>('set_quantity', { purchase_code, product_id, quantity });

  assert.deepEqual(quantitiesOf(await set(tinId, 3)), { [ebookId]: 1, [tinId]: 3 });
  assert.deepEqual(quantitiesOf(await set(tinId, 3)), { [ebookId]: 1, [tinId]: 3 });
  const cart = await set(tinId, 2);
  assert.deepEqual(quantitiesOf(cart), { [ebookId]: 1, [tinId]: 2 });
  assert.equal(cart.total_euro_cents, 490 + 2 * 1850);
  assert.deepEqual(await shop.call('get_cart', { purchase_code }), cart);

  assert.deepEqual(quantitiesOf(await set(ebookId, 0)), { [tinId]: 2 });
  assert.deepEqual(quantitiesOf(await set(ebookId, 0)), { [tinId]: 2 });
  assert.deepEqual(quantitiesOf(await set(tinId, 0)), {});
});

test('a cart holds a digital product once at most', async (t) => {
  const shop = await openTestShop(t);
  const cart = await fillCart(shop, { [ebookId]: 1 });
  const { purchase_code } = cart;

  for (const quantity of [2, 1e15, 1e300]) {
    const message = await shop.callAndFail('set_quantity', { purchase_code, product_id: ebookId, quantity });
    assert.match(message, /digital product.*quantity 1, or 0/);
  }
  assert.deepEqual(await shop.call('get_cart', { purchase_code }), cart);
});

test('a cart holds as many of a physical product as the shop has', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop, { [tinId]: 25 });
  const refusal = (product_id: string, quantity: unknown) =>
    shop.callAndFail('set_quantity', { purchase_code, product_id, quantity });

  for (const tooMany of [26, 2 ** 31, 1e15, 1e20, 1e300]) {
    assert.match(await refusal(tinId, tooMany), /"Sewing Tin" has only 25 left/);
  }
  assert.match(await refusal(bowlId, 2), /has only 1 left/);
  for (const notWhole of [-1, -1e300, 0.5, 1.5, 1e-20, '2', null]) {
    assert.match(await refusal(tinId, notWhole), /Invalid arguments for tool set_quantity/);
  }
  await shop.db.query('UPDATE products SET stock = 0 WHERE id = $1', [bowlId]);
  const soldOut = await refusal(bowlId, 1);
  assert.match(soldOut, /"Repaired Stoneware Bowl" is sold out.*find_products.*quantity 0 to remove/);
  assert.doesNotMatch(soldOut, /from 0 to 0/);

  const cart = await shop.call<CartResult>('get_cart', { purchase_code });
  assert.deepEqual(quantitiesOf(cart), { [tinId]: 25 });
});

test('an unknown product cannot be put in a cart', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop, {});

  for (const quantity of [0, 1]) {
    const message = await shop.callAndFail('set_quantity', { purchase_code, product_id: 'no-such-product', quantity });
    assert.match(message, /find_products/);
  }
});

test('an empty cart cannot be checked out', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop, {});

  assert.match(await shop.callAndFail('checkout', { purchase_code }), /cart is empty.*set_quantity/);
  assert.match(await shop.callAndFail('get_order', { purchase_code }), /not checked out yet.*checkout/);
  assert.match(await shop.callAndFail('pay_order', { purchase_code, checkout_number: 1 }), /not checked out yet/);

  // The failed attempts left nothing behind: the same cart can still be filled and ordered.
  await shop.call('set_quantity', { purchase_code, product_id: ebookId, quantity: 1 });
  const order = await shop.call<OrderResult>('checkout', { purchase_code });
  assert.equal(order.items.length, 1);
});

test('after a cart change, payment is refused until the buyer checks out again', async (t) => {
  const shop = await openTestShop(t);
  const firstOrder = await placeOrder(shop, { [ebookId]: 1, [tinId]: 1 });
  const { purchase_code } = firstOrder;

  await shop.call('set_quantity', { purchase_code, product_id: tinId, quantity: 0 });
  await shop.call('set_quantity', { purchase_code, product_id: bowlId, quantity: 1 });
  assert.match(await shop.callAndFail('pay_order', paymentFor(firstOrder)), /cart changed.*checkout again/);
  const outdated = await shop.call<OrderResult>('get_order', { purchase_code });
  assert.equal(outdated.status, 'awaiting_payment');
  assert.deepEqual([firstOrder.cart_has_changed, outdated.cart_has_changed], [false, true]);
  for (const text of [outdated.next_step, ...outdated.items.map((item) => item.next_action)]) {
    assert.match(text, /Call checkout again/);
  }

  const pickup_point_id = 'harbour-kiosk';
  const secondOrder = await shop.call<OrderResult>('checkout', { purchase_code, pickup_point_id });
  assert.deepEqual(quantitiesOf(secondOrder), { [ebookId]: 1, [bowlId]: 1 });
  assert.equal(secondOrder.cart_has_changed, false);
  assert.equal(secondOrder.total_euro_cents, 490 + 6400);
  assert.equal(secondOrder.pickup_point?.pickup_point_id, pickup_point_id);
  assert.equal(await countRows(shop, 'orders'), 1);

  // The buyer who only saw the first checkout does not pay for the second one.
  assert.match(await shop.callAndFail('pay_order', paymentFor(firstOrder)), /get_order/);
  assert.equal(await countRows(shop, 'payments'), 0);

  const paidOrder = await shop.call<OrderResult>('pay_order', paymentFor(secondOrder));
  assert.equal(paidOrder.cart_has_changed, false);
  assert.equal(paidOrder.total_euro_cents, 490 + 6400);
  assert.deepEqual([await stockOf(shop, tinId), await stockOf(shop, bowlId)], [25, 0]);
});

test('changing a cart and changing it back also needs a new checkout, but repeating a call does not', async (t) => {
  const shop = await openTestShop(t);
  const order = await placeOrder(shop, { [tinId]: 2 });
  const { purchase_code } = order;
  const set = (product_id: string, quantity: number) =>
    shop.call('set_quantity', { purchase_code, product_id, quantity });

  await set(tinId, 2);
  await set(ebookId, 0);
  assert.deepEqual(await shop.call('get_order', { purchase_code }), order);

  await set(tinId, 3);
  await set(tinId, 2);
  assert.match(await shop.callAndFail('pay_order', paymentFor(order)), /cart changed/);
});

test('a paid cart is closed', async (t) => {
  const shop = await openTestShop(t, { secondsUntilReady: 0 });
  const paidOrder = await placePaidOrder(shop, { [ebookId]: 1, [tinId]: 1 });
  const { purchase_code } = paidOrder;

  for (const quantity of [0, 1, 2]) {
    const message = await shop.callAndFail('set_quantity', { purchase_code, product_id: tinId, quantity });
    assert.match(message, /already paid/);
  }
  assert.match(await shop.callAndFail('checkout', { purchase_code, pickup_point_id: 'old-market' }), /already paid/);

  assert.deepEqual(await shop.call('get_order', { purchase_code }), paidOrder);

  // The cart would show today's prices. Only the order shows what was paid.
  await shop.db.query('UPDATE products SET price_euro_cents = 9900');
  assert.match(await shop.callAndFail('get_cart', { purchase_code }), /already paid.*get_order/);
  assert.equal((await shop.call<OrderResult>('get_order', { purchase_code })).total_euro_cents, 490 + 1850);
});

// In the next tests the first call is held up halfway, by locking the product it is busy with.
// It already holds the cart then, so the calls that arrive after it must wait for it.

test('a payment that arrives during a cart change does not pay for the old cart', async (t) => {
  const shop = await openTestShop(t);
  const order = await placeOrder(shop, { [ebookId]: 1 });
  const { purchase_code } = order;

  const [change, payment] = await callAtOnce<OrderResult>(shop, { table: 'products', id: tinId }, [
    { tool: 'set_quantity', args: { purchase_code, product_id: tinId, quantity: 1 } },
    { tool: 'pay_order', args: paymentFor(order) },
  ]);

  assert.ok(change!.result);
  assert.match(payment!.refusal ?? '', /cart changed/);
  assert.equal(await countRows(shop, 'payments'), 0);
});

test('a cart change that arrives during a payment is refused', async (t) => {
  const shop = await openTestShop(t);
  const order = await placeOrder(shop, { [tinId]: 1 });
  const { purchase_code } = order;

  const [payment, change, checkout] = await callAtOnce<OrderResult>(shop, { table: 'products', id: tinId }, [
    { tool: 'pay_order', args: paymentFor(order) },
    { tool: 'set_quantity', args: { purchase_code, product_id: ebookId, quantity: 1 } },
    { tool: 'checkout', args: { purchase_code, pickup_point_id: 'old-market' } },
  ]);

  assert.equal(payment!.result?.status, 'paid');
  assert.match(change!.refusal ?? '', /already paid/);
  assert.match(checkout!.refusal ?? '', /already paid/);
  assert.deepEqual(quantitiesOf(await shop.call<OrderResult>('get_order', { purchase_code })), { [tinId]: 1 });
});

test('a payment never pays for a checkout that arrived just before it', async (t) => {
  const shop = await openTestShop(t);
  const order = await placeOrder(shop, { [ebookId]: 1 });
  const { purchase_code } = order;

  // The buyer sent this payment after seeing one e-book, not the bowl that the other two calls add.
  const [change, checkout, payment] = await callAtOnce<OrderResult>(shop, { table: 'products', id: bowlId }, [
    { tool: 'set_quantity', args: { purchase_code, product_id: bowlId, quantity: 1 } },
    { tool: 'checkout', args: { purchase_code, pickup_point_id: 'old-market' } },
    { tool: 'pay_order', args: paymentFor(order) },
  ]);

  assert.ok(change!.result);
  assert.ok(checkout!.result);
  assert.match(payment!.refusal ?? '', /nothing was charged/);
  assert.equal(await countRows(shop, 'payments'), 0);
});

test('changes, checkouts and payments in any order only ever charge what a checkout showed', async (t) => {
  const shop = await openTestShop(t);

  const payments = await Promise.all(
    Array.from({ length: 10 }, async (_, buyer) => {
      const order = await placeOrder(shop, { [ebookId]: 1 });
      const { purchase_code } = order;
      const calls = [
        { tool: 'set_quantity', args: { purchase_code, product_id: tinId, quantity: 1 } },
        { tool: 'checkout', args: { purchase_code, pickup_point_id: 'old-market' } },
        { tool: 'pay_order', args: paymentFor(order) },
      ];
      // Each buyer starts with another call.
      const inOrder = calls.map((_, index) => calls[(index + buyer) % calls.length]!);
      const outcomes = await Promise.all(
        inOrder.map(async ({ tool, args }) => [tool, await shop.attempt<OrderResult>(tool, args)] as const),
      );
      const { set_quantity: change, checkout, pay_order: payment } = Object.fromEntries(outcomes);
      const latest = await shop.call<OrderResult>('get_order', { purchase_code });

      if (payment!.result) {
        // The payment came before the change, so the change was too late.
        assert.equal(payment!.result.status, 'paid');
        assert.match(change!.refusal ?? '', /already paid/);
        assert.match(checkout!.refusal ?? '', /already paid|no physical product/);
        assert.equal(latest.status, 'paid');
        assert.equal(latest.total_euro_cents, 490);
        assert.deepEqual(quantitiesOf(latest), { [ebookId]: 1 });
      } else {
        // Only the change can be the reason. The checkout worked if it came after the change.
        assert.match(payment!.refusal, /cart changed|not the latest checkout of the cart.*checkout_number 2, not 1/);
        assert.equal(change!.refusal, undefined);
        if (checkout!.refusal) assert.match(checkout!.refusal, /no physical product/);
        assert.equal(latest.status, 'awaiting_payment');
        assert.deepEqual(quantitiesOf(latest), checkout!.result ? { [ebookId]: 1, [tinId]: 1 } : { [ebookId]: 1 });
      }
      return payment!;
    }),
  );

  const paid = payments.filter((payment) => payment.result);
  const saved = await shop.db.query('SELECT amount_euro_cents FROM payments');
  assert.deepEqual(saved.rows, paid.map(() => ({ amount_euro_cents: 490 })));
});
