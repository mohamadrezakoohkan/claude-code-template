import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BuyerError } from '../backend/buyer-error.ts';
import { getFile } from '../backend/delivery/digital-files.ts';
import { checkout } from '../backend/orders/orders.ts';
import {
  type CartResult,
  countRows,
  ebookId,
  fillCart,
  letTimePass,
  mugId,
  notebookId,
  openTestShop,
  type OrderResult,
  paymentFor,
  placeOrder,
  placePaidOrder,
  testNow,
} from './test-shop.ts';

test('a parcel is ready 60 seconds after payment, and not earlier', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code, parcel } = await placePaidOrder(shop, { [notebookId]: 1 });
  const getOrder = () => shop.call<OrderResult>('get_order', { purchase_code });

  const payments = await shop.db.query<{ paid_at: Date }>('SELECT paid_at FROM payments');
  assert.equal(Date.parse(parcel!.ready_at) - payments.rows[0]!.paid_at.getTime(), 60_000);
  assert.match(parcel!.ready_at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{3})?\+0[12]:00$/, 'a time shows its offset');

  await letTimePass(shop, 50);
  const early = await getOrder();
  assert.equal(early.items[0]!.status, 'on_its_way');
  const message = await shop.callAndFail('collect_parcel', { purchase_code });
  assert.ok(message.includes(early.parcel!.ready_at_label), message);
  // The seconds left go down by themselves. Everything else must be the same.
  const later = await getOrder();
  later.parcel!.ready_in_seconds = early.parcel!.ready_in_seconds;
  assert.deepEqual(later, early, 'collecting too early changes nothing');

  await letTimePass(shop, 10);
  assert.equal((await getOrder()).items[0]!.status, 'ready_for_pickup');
});

test('a buyer hears before paying how long the parcel takes, and nothing to hear before paying is left after it', async (t) => {
  const shop = await openTestShop(t, { secondsUntilReady: 45 });
  const parcelNotice = 'The parcel is ready at the pickup point 45 seconds after payment.';

  const order = await placeOrder(shop, { [notebookId]: 1, [ebookId]: 1 });
  assert.equal(order.notices.at(-1), parcelNotice);
  const { purchase_code } = order;
  assert.deepEqual((await shop.call<OrderResult>('get_order', { purchase_code })).notices, order.notices);
  const ebookOrder = await placeOrder(shop, { [ebookId]: 1 });
  assert.deepEqual(ebookOrder.notices, order.notices.slice(0, -1), 'without a parcel, only the other notices');
  assert.equal(ebookOrder.notices.length, 4);

  const paidOrder = await shop.call<OrderResult>('pay_order', paymentFor(order));
  assert.deepEqual(paidOrder.notices, []);
  assert.deepEqual((await shop.call<OrderResult>('get_order', { purchase_code })).notices, []);
});

test('a buyer without a clock hears how many seconds are left until the parcel is ready', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await placePaidOrder(shop, { [notebookId]: 1 });
  await letTimePass(shop, 49.5);
  const { parcel, items } = await shop.call<OrderResult>('get_order', { purchase_code });
  assert.match(items[0]!.next_action, /ready_in_seconds.*collect_parcel/);

  /** The whole seconds left right now, rounded up, by the clock of the database, which the shop uses too. */
  const secondsLeft = async () => {
    const { rows } = await shop.db.query<{ now: Date }>('SELECT now()');
    return Math.ceil((Date.parse(parcel!.ready_at) - rows[0]!.now.getTime()) / 1000);
  };
  // Looking before and after each answer keeps this exact, however slow the computer is.
  const before = await secondsLeft();
  const early = await shop.call<OrderResult>('get_order', { purchase_code });
  const refusal = await shop.callAndFail('collect_parcel', { purchase_code });
  const after = await secondsLeft();
  const secondsInRefusal = Number(refusal.match(/Seconds until it is ready: (\d+) /)?.[1]);
  for (const seconds of [early.parcel!.ready_in_seconds, secondsInRefusal]) {
    assert.ok(seconds <= before && seconds >= after, `${seconds} is not from ${after} to ${before}`);
  }

  await letTimePass(shop, 100);
  assert.equal((await shop.call<OrderResult>('get_order', { purchase_code })).parcel!.ready_in_seconds, 0);
  assert.equal((await shop.call<OrderResult>('collect_parcel', { purchase_code })).parcel!.ready_in_seconds, 0);
});

test('the database itself refuses to record an unpaid parcel as collected', async (t) => {
  const shop = await openTestShop(t);
  await placeOrder(shop, { [notebookId]: 1 });
  await assert.rejects(
    shop.db.query('INSERT INTO collected_parcels (order_id) SELECT id FROM orders'),
    /violates foreign key/,
  );
});

test('collecting a parcel again returns the first collected_at', async (t) => {
  const shop = await openTestShop(t, { secondsUntilReady: 0 });
  const { purchase_code } = await placePaidOrder(shop, { [notebookId]: 1, [mugId]: 1 });
  const collect = { tool: 'collect_parcel', args: { purchase_code } };

  const [first, second] = await Promise.all([
    shop.call<OrderResult>(collect.tool, collect.args),
    shop.call<OrderResult>(collect.tool, collect.args),
  ]);
  assert.ok(first.parcel!.collected_at);
  assert.deepEqual(second, first);
  assert.deepEqual(await shop.call(collect.tool, collect.args), first);
});

test('only a paid order with a physical product has a parcel', async (t) => {
  const shop = await openTestShop(t, { secondsUntilReady: 0 });
  const unpaidOrder = await placeOrder(shop, { [notebookId]: 1 });
  const ebookOrder = await placePaidOrder(shop, { [ebookId]: 1 });

  assert.equal(unpaidOrder.parcel, null);
  const { purchase_code } = unpaidOrder;
  assert.match(await shop.callAndFail('collect_parcel', { purchase_code }), /not paid/);
  const message = await shop.callAndFail('collect_parcel', { purchase_code: ebookOrder.purchase_code });
  assert.match(message, /no physical product/);
});

test('get_file only gives files from a paid order', async (t) => {
  const shop = await openTestShop(t);
  const unpaidOrder = await placeOrder(shop, { [ebookId]: 1 });
  const notebookOrder = await placePaidOrder(shop, { [notebookId]: 1 });
  const ebookOrder = await placePaidOrder(shop, { [ebookId]: 1 });

  // Each refusal gives only the reason that applies.
  for (const { order, product_id, reason } of [
    { order: unpaidOrder, product_id: ebookId, reason: 'no file to get yet: this order is not paid.' },
    { order: unpaidOrder, product_id: notebookId, reason: 'no file to get: this order does not hold this product.' },
    { order: notebookOrder, product_id: ebookId, reason: 'no file to get: this order does not hold this product.' },
    { order: notebookOrder, product_id: notebookId, reason: 'no file to get: "Notebook" is not a digital product.' },
    { order: ebookOrder, product_id: 'none', reason: 'no file to get: this order does not hold this product.' },
  ]) {
    const { purchase_code } = order;
    const message = await shop.callAndFail('get_file', { purchase_code, product_id });
    assert.ok(message.startsWith(`There is ${reason} Call get_order`), message);
    // The rule is in the shop itself, not in the tool.
    await assert.rejects(getFile(shop.db, purchase_code, product_id), BuyerError);
  }
});

test('checkout asks for a pickup point only when there is something to pick up', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code, pickup_points } = await fillCart(shop, { [ebookId]: 1, [notebookId]: 1 });
  const storedPickupPoints = async () => (await shop.db.query('SELECT pickup_point_id FROM orders')).rows;

  assert.equal(new Set(pickup_points.map((point) => point.pickup_point_id)).size, 3);
  assert.match(await shop.callAndFail('checkout', { purchase_code }), /needs a pickup point.*get_cart/);
  const unknown = await shop.callAndFail('checkout', { purchase_code, pickup_point_id: 'my-home' });
  for (const point of pickup_points) assert.ok(unknown.includes(point.pickup_point_id), unknown);
  assert.deepEqual(await storedPickupPoints(), []);

  // The last checkout decides.
  for (const point of pickup_points) {
    const { pickup_point_id } = point;
    const order = await shop.call<OrderResult>('checkout', { purchase_code, pickup_point_id });
    assert.deepEqual(order.pickup_point, point);
    assert.deepEqual(await storedPickupPoints(), [{ pickup_point_id }]);
  }

  // Without the physical product, a pickup point is refused and the old one is forgotten.
  const cart = await shop.call<CartResult>('set_quantity', { purchase_code, product_id: notebookId, quantity: 0 });
  assert.deepEqual(cart.pickup_points, []);
  const message = await shop.callAndFail('checkout', { purchase_code, pickup_point_id: 'old-market' });
  assert.match(message, /no physical product.*without pickup_point_id/);
  const order = await shop.call<OrderResult>('checkout', { purchase_code });
  assert.equal(order.pickup_point, null);
  assert.deepEqual(await storedPickupPoints(), [{ pickup_point_id: null }]);
});

test('checkout itself refuses a pickup point that does not exist, whoever calls it', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop, { [notebookId]: 1 });
  const { purchase_code: ebookCart } = await fillCart(shop, { [ebookId]: 1 });

  // The checkout tool only lets known pickup points through, so this calls the function behind it.
  for (const unknown of ['my-home', '']) {
    await assert.rejects(checkout(shop.db, purchase_code, unknown, () => testNow), (error) => {
      assert.ok(error instanceof BuyerError);
      assert.equal(error.message, 'The shop does not have this pickup point.');
      assert.match(error.nextStep, /get_cart.*checkout/);
      return true;
    });
    await assert.rejects(checkout(shop.db, ebookCart, unknown, () => testNow), /no physical product/);
  }
  assert.equal(await countRows(shop, 'orders'), 0);
});
