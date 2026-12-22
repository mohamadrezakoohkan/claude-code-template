import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  callAtOnce,
  countRows,
  ebookId,
  fillCart,
  mugId,
  notebookId,
  openTestShop,
  type OrderResult,
  paymentFor,
  placeOrder,
  stockOf,
  waitForBlockedRequests,
  whileLocked,
} from './test-shop.ts';

test('two payments at once for the last item: one succeeds, the other is not charged', async (t) => {
  const shop = await openTestShop(t);
  const orders = [await placeOrder(shop, { [mugId]: 1 }), await placeOrder(shop, { [mugId]: 1 })];

  const payments = await callAtOnce<OrderResult>(
    shop,
    { table: 'products', id: mugId },
    orders.map((order) => ({ tool: 'pay_order', args: paymentFor(order) })),
  );

  assert.equal(payments.filter((payment) => payment.result?.status === 'paid').length, 1);
  const refused = payments.findIndex((payment) => payment.refusal);
  assert.match(payments[refused]!.refusal!, /"Mug" has 0 left.*Nothing was charged.*set_quantity/);
  assert.equal(await countRows(shop, 'payments'), 1);
  assert.equal(await stockOf(shop, mugId), 0);

  // The buyer who was too late follows the advice: remove the mug and buy something else.
  const { purchase_code } = orders[refused]!;
  assert.deepEqual(await shop.call('get_order', { purchase_code }), orders[refused]);
  await shop.call('set_quantity', { purchase_code, product_id: mugId, quantity: 0 });
  await shop.call('set_quantity', { purchase_code, product_id: ebookId, quantity: 1 });
  const newOrder = await shop.call<OrderResult>('checkout', { purchase_code });
  assert.equal((await shop.call<OrderResult>('pay_order', paymentFor(newOrder))).status, 'paid');
});

test('many payments at once never sell more than there is', async (t) => {
  const shop = await openTestShop(t);
  await shop.db.query('UPDATE products SET stock = 7 WHERE id = $1', [notebookId]);
  const order = (quantities: Record<string, number>) =>
    Promise.all(Array.from({ length: 20 }, () => placeOrder(shop, quantities)));
  const orders = [...(await order({ [mugId]: 1 })), ...(await order({ [notebookId]: 2 }))];

  const payments = await Promise.all(orders.map((order) => shop.attempt<OrderResult>('pay_order', paymentFor(order))));

  for (const { refusal } of payments) if (refusal) assert.match(refusal, /Not enough in stock/);
  const paid = payments.filter((payment) => payment.result).length;
  assert.equal(paid, 1 + 3, 'one mug, and three times two of the seven notebooks');
  assert.equal(await countRows(shop, 'payments'), paid);
  assert.deepEqual([await stockOf(shop, mugId), await stockOf(shop, notebookId)], [0, 1]);
});

test('two orders with the same products in opposite order can be paid at once', async (t) => {
  const shop = await openTestShop(t);
  await shop.db.query('UPDATE products SET stock = 25 WHERE id = $1', [mugId]);
  const firstOrder = await placeOrder(shop, { [notebookId]: 1, [mugId]: 1 });
  // An order lists its products by the name they had at checkout, so a new name turns the order around.
  await shop.db.query(`UPDATE products SET name = 'A notebook' WHERE id = $1`, [notebookId]);
  const secondOrder = await placeOrder(shop, { [mugId]: 1, [notebookId]: 1 });
  const productsOf = (order: OrderResult) => order.items.map((item) => item.product_id);
  assert.deepEqual(productsOf(firstOrder), productsOf(secondOrder).toReversed());

  // Both payments wait for their first product. If those were different products, each payment would then
  // hold the product that the other one needs next, and neither could go on.
  const payments = await whileLocked(shop.db, { table: 'products', id: mugId }, () =>
    whileLocked(shop.db, { table: 'products', id: notebookId }, async () => {
      const bothPayments = [firstOrder, secondOrder].map((order) =>
        shop.attempt<OrderResult>('pay_order', paymentFor(order)),
      );
      await waitForBlockedRequests(shop.db, 2);
      return bothPayments;
    }),
  );
  for (const payment of await Promise.all(payments)) assert.equal(payment.result?.status, 'paid');
  assert.deepEqual([await stockOf(shop, mugId), await stockOf(shop, notebookId)], [23, 23]);
});

test('a payment that is still busy does not hold up other buyers who want the same product', async (t) => {
  const shop = await openTestShop(t);
  const order = await placeOrder(shop, { [mugId]: 1, [notebookId]: 1 });

  const [payment] = await whileLocked(shop.db, { table: 'products', id: notebookId }, async () => {
    const busyPayment = shop.attempt<OrderResult>('pay_order', paymentFor(order));
    await waitForBlockedRequests(shop.db, 1); // it has the mug and waits for the notebook
    assert.equal((await placeOrder(shop, { [mugId]: 1 })).status, 'awaiting_payment');
    return [busyPayment];
  });
  assert.equal((await payment)?.result?.status, 'paid');
});

test('when one product is missing, the payment changes nothing at all', async (t) => {
  const shop = await openTestShop(t);
  const order = await placeOrder(shop, { [ebookId]: 1, [mugId]: 1, [notebookId]: 2 });
  const { purchase_code } = order;
  await shop.db.query('UPDATE products SET stock = 1 WHERE id = $1', [notebookId]);

  const message = await shop.callAndFail('pay_order', paymentFor(order));

  assert.match(message, /"Notebook" has 1 left, but this cart holds 2\. Nothing was charged/);
  assert.doesNotMatch(message, /Mug|E-book/, 'only the missing product is named');
  assert.deepEqual([await stockOf(shop, mugId), await stockOf(shop, notebookId)], [1, 1]);
  assert.equal(await countRows(shop, 'payments'), 0);
  assert.deepEqual(await shop.call('get_order', { purchase_code }), order);
  assert.match(await shop.callAndFail('get_file', { purchase_code, product_id: ebookId }), /no file to get yet: this order is not paid/);

  // Once the product is there again, the same payment works.
  await shop.db.query('UPDATE products SET stock = 2 WHERE id = $1', [notebookId]);
  assert.equal((await shop.call<OrderResult>('pay_order', paymentFor(order))).status, 'paid');
  assert.deepEqual([await stockOf(shop, mugId), await stockOf(shop, notebookId)], [0, 0]);
});

test('a payment that fails halfway takes nothing, and can be tried again', async (t) => {
  const shop = await openTestShop(t);
  const order = await placeOrder(shop, { [mugId]: 1 });
  t.mock.method(console, 'error', () => {}); // the failure below is meant to be logged

  // Taking the stock succeeds, then saving the payment fails.
  await shop.db.query('ALTER TABLE payments ADD CONSTRAINT always_fails CHECK (false)');
  assert.match(await shop.callAndFail('pay_order', paymentFor(order)), /safe to try the same call again/);
  assert.equal(await stockOf(shop, mugId), 1);

  await shop.db.query('ALTER TABLE payments DROP CONSTRAINT always_fails');
  assert.equal((await shop.call<OrderResult>('pay_order', paymentFor(order))).status, 'paid');
  assert.equal(await stockOf(shop, mugId), 0);
});

test('checkout refuses products that are no longer there, and names each of them', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop, { [ebookId]: 1, [mugId]: 1, [notebookId]: 5 });
  await shop.db.query('UPDATE products SET stock = 0 WHERE id = $1', [mugId]);
  await shop.db.query('UPDATE products SET stock = 4 WHERE id = $1', [notebookId]);

  const message = await shop.callAndFail('checkout', { purchase_code, pickup_point_id: 'old-market' });

  assert.match(message, /"Mug" has 0 left, but this cart holds 1/);
  assert.match(message, /"Notebook" has 4 left, but this cart holds 5/);
  assert.equal(await countRows(shop, 'orders'), 0);
});

test('a simulated decline changes nothing, and paying without it works', async (t) => {
  const shop = await openTestShop(t, { secondsUntilReady: 0 });
  const order = await placeOrder(shop, { [ebookId]: 1, [mugId]: 1 });
  const { purchase_code } = order;

  const message = await shop.callAndFail('pay_order', { ...paymentFor(order), simulate_decline: true });
  assert.match(message, /declined.*Nothing was charged.*without simulate_decline/);
  assert.equal(await stockOf(shop, mugId), 1);
  assert.equal(await countRows(shop, 'payments'), 0);
  assert.deepEqual(await shop.call('get_order', { purchase_code }), order);

  const paidOrder = await shop.call<OrderResult>('pay_order', { ...paymentFor(order), simulate_decline: false });
  assert.equal(paidOrder.status, 'paid');
  assert.equal(await stockOf(shop, mugId), 0);

  // A paid order stays paid, whatever a later payment asks for.
  assert.deepEqual(await shop.call('pay_order', { ...paymentFor(order), simulate_decline: true }), paidOrder);
});

test('the database itself refuses a stock below 0', async (t) => {
  const shop = await openTestShop(t);
  await assert.rejects(shop.db.query('UPDATE products SET stock = stock - 2 WHERE id = $1', [mugId]), /violates check/);
  assert.equal(await stockOf(shop, mugId), 1);
});
