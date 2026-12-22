import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  bowlId,
  type CartResult,
  ebookId,
  fillCart,
  lessonId,
  openTestShop,
  type OrderResult,
  paymentFor,
  placeOrder,
  placePaidOrder,
  stockOf,
  testNow,
  type TimesResult,
  tinId,
} from './test-shop.ts';

/** The tool that an answer tells the buyer to call next. */
function toolNamedIn(answer: string): string | undefined {
  return answer.match(/\bcall (\w+)/i)?.[1];
}

test('a buyer who comes back with only the code can finish by doing what each answer says', async (t) => {
  const shop = await openTestShop(t, { secondsUntilReady: 0 });
  const { purchase_code } = await fillCart(shop, { [tinId]: 2, [ebookId]: 1 });

  const noOrderYet = await shop.callAndFail('get_order', { purchase_code });
  assert.equal(toolNamedIn(noOrderYet), 'checkout');
  const noPickupPoint = await shop.callAndFail('checkout', { purchase_code });
  assert.equal(toolNamedIn(noPickupPoint), 'get_cart');
  const cart = await shop.call<CartResult>('get_cart', { purchase_code });
  assert.equal(toolNamedIn(cart.next_step), 'checkout');
  const { pickup_point_id } = cart.pickup_points[0]!;
  const order = await shop.call<OrderResult>('checkout', { purchase_code, pickup_point_id });
  assert.equal(toolNamedIn(order.next_step), 'pay_order');
  await shop.call('pay_order', paymentFor(order));

  // Later, again with only the code: the cart leads to the order, and the order to both products.
  const paidCart = await shop.callAndFail('get_cart', { purchase_code });
  assert.equal(toolNamedIn(paidCart), 'get_order');
  const paidOrder = await shop.call<OrderResult>('get_order', { purchase_code });
  const nextTools = Object.fromEntries(paidOrder.items.map((item) => [item.product_id, toolNamedIn(item.next_action)]));
  assert.deepEqual(nextTools, { [tinId]: 'collect_parcel', [ebookId]: 'get_file' });
  const received = await shop.call<OrderResult>('collect_parcel', { purchase_code });
  assert.equal(received.items.find((item) => item.product_id === tinId)?.status, 'collected');
  await shop.call('get_file', { purchase_code, product_id: ebookId });
});

test('an order says that nothing is left to do only when that is true for every item', async (t) => {
  let now = testNow;
  const shop = await openTestShop(t, { secondsUntilReady: 0, now: () => now });
  const lessonStart = '2027-01-04T15:00:00+01:00';
  const withoutEbook = await placePaidOrder(shop, { [tinId]: 1, [lessonId]: lessonStart });
  const withEbook = await placePaidOrder(shop, { [tinId]: 1, [ebookId]: 1 });
  const nextStepOf = async ({ purchase_code }: OrderResult) =>
    (await shop.call<OrderResult>('get_order', { purchase_code })).next_step;
  for (const { next_step } of [withoutEbook, withEbook]) assert.match(next_step, /^Follow the next_action of each item/);

  for (const { purchase_code } of [withoutEbook, withEbook]) await shop.call('collect_parcel', { purchase_code });
  assert.match(await nextStepOf(withoutEbook), /^Follow the next_action/, 'the lesson is still to come');

  now = new Date('2027-01-04T16:00:00+01:00');
  assert.match(await nextStepOf(withoutEbook), /^Nothing is left to do for this order\. Keep the purchase_code/);
  // The shop cannot know whether the buyer has read the e-book, so get_file stays the next action.
  assert.match(await nextStepOf(withEbook), /^Follow the next_action/);
});

test('when a product sells out before payment, the buyer can still buy the rest', async (t) => {
  const shop = await openTestShop(t);
  const order = await placeOrder(shop, { [bowlId]: 1, [tinId]: 5, [ebookId]: 1 });
  const { purchase_code } = order;
  await shop.db.query('UPDATE products SET stock = 0 WHERE id = $1', [bowlId]);
  await shop.db.query('UPDATE products SET stock = 3 WHERE id = $1', [tinId]);

  const soldOut = await shop.callAndFail('pay_order', paymentFor(order));
  assert.equal(toolNamedIn(soldOut), 'set_quantity');
  await shop.call('set_quantity', { purchase_code, product_id: bowlId, quantity: 0 });
  const cart = await shop.call<CartResult>('set_quantity', { purchase_code, product_id: tinId, quantity: 3 });
  assert.equal(toolNamedIn(cart.next_step), 'checkout');
  const { pickup_point_id } = cart.pickup_points[0]!;
  const smallerOrder = await shop.call<OrderResult>('checkout', { purchase_code, pickup_point_id });
  const paidOrder = await shop.call<OrderResult>('pay_order', paymentFor(smallerOrder));

  assert.equal(paidOrder.status, 'paid');
  assert.equal(paidOrder.total_euro_cents, 3 * 1850 + 490);
  assert.deepEqual([await stockOf(shop, bowlId), await stockOf(shop, tinId)], [0, 0]);
});

test('when a time is taken before payment, the buyer can choose another one, or buy the rest', async (t) => {
  const shop = await openTestShop(t);
  const start = '2027-01-04T15:00:00+01:00';
  const orders = [];
  for (let buyer = 1; buyer <= 3; buyer++) orders.push(await placeOrder(shop, { [lessonId]: start, [ebookId]: 1 }));
  await shop.call('pay_order', paymentFor(orders[0]!));

  // The second buyer chooses another time.
  const { purchase_code } = orders[1]!;
  const taken = await shop.callAndFail('pay_order', paymentFor(orders[1]!));
  assert.equal(toolNamedIn(taken), 'find_times');
  const { times, next_step } = await shop.call<TimesResult>('find_times', { product_id: lessonId });
  assert.equal(toolNamedIn(next_step), 'set_time');
  const cart = await shop.call<CartResult>('set_time', { purchase_code, product_id: lessonId, start: times[0]!.start });
  assert.equal(toolNamedIn(cart.next_step), 'checkout');
  const newOrder = await shop.call<OrderResult>('checkout', { purchase_code });
  const paidOrder = await shop.call<OrderResult>('pay_order', paymentFor(newOrder));
  assert.deepEqual(paidOrder.items.find((item) => item.product_id === lessonId)?.service_time, times[0]);

  // The third buyer removes the service, which the same message also explains.
  assert.match(taken, /set_quantity with quantity 0 to remove the service/);
  const thirdBuyer = { purchase_code: orders[2]!.purchase_code };
  await shop.call('set_quantity', { ...thirdBuyer, product_id: lessonId, quantity: 0 });
  const ebookOrder = await shop.call<OrderResult>('checkout', thirdBuyer);
  assert.equal((await shop.call<OrderResult>('pay_order', paymentFor(ebookOrder))).total_euro_cents, 490);
});
