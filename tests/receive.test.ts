import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  bowlId,
  type CartResult,
  ebookId,
  fillCart,
  openTestShop,
  type OrderResult,
  placeOrder,
  placePaidOrder,
  type TestShop,
  tinId,
} from './test-shop.ts';

/** Makes every payment look older, so that a test does not have to wait. */
async function letTimePass(shop: TestShop, seconds: number): Promise<void> {
  await shop.db.query('UPDATE payments SET paid_at = paid_at - make_interval(secs => $1)', [seconds]);
}

test('a parcel is ready 60 seconds after payment, and not earlier', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code, parcel } = await placePaidOrder(shop, { [tinId]: 1 });
  const getOrder = () => shop.call<OrderResult>('get_order', { purchase_code });

  const payments = await shop.db.query<{ paid_at: Date }>('SELECT paid_at FROM payments');
  assert.equal(Date.parse(parcel!.ready_at) - payments.rows[0]!.paid_at.getTime(), 60_000);
  assert.match(parcel!.ready_at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/, 'a time shows its offset: Z is UTC');

  await letTimePass(shop, 50);
  const early = await getOrder();
  assert.equal(early.items[0]!.status, 'on_its_way');
  const message = await shop.callAndFail('collect_parcel', { purchase_code });
  assert.ok(message.includes(early.parcel!.ready_at), message);
  assert.deepEqual(await getOrder(), early, 'collecting too early changes nothing');

  await letTimePass(shop, 10);
  assert.equal((await getOrder()).items[0]!.status, 'ready_for_pickup');
});

test('collecting a parcel again returns the first collected_at', async (t) => {
  const shop = await openTestShop(t, { secondsUntilReady: 0 });
  const { purchase_code } = await placePaidOrder(shop, { [tinId]: 1, [bowlId]: 1 });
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
  const unpaidOrder = await placeOrder(shop, { [tinId]: 1 });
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
  const tinOrder = await placePaidOrder(shop, { [tinId]: 1 });
  const ebookOrder = await placePaidOrder(shop, { [ebookId]: 1 });

  for (const { purchase_code, product_id } of [
    { purchase_code: unpaidOrder.purchase_code, product_id: ebookId },
    { purchase_code: tinOrder.purchase_code, product_id: ebookId },
    { purchase_code: tinOrder.purchase_code, product_id: tinId },
    { purchase_code: ebookOrder.purchase_code, product_id: 'no-such-product' },
  ]) {
    assert.match(await shop.callAndFail('get_file', { purchase_code, product_id }), /no file to get.*get_order/);
  }
});

test('checkout asks for a pickup point only when there is something to pick up', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code, pickup_points } = await fillCart(shop, { [ebookId]: 1, [tinId]: 1 });
  const storedPickupPoints = async () => (await shop.db.query('SELECT pickup_point_id FROM orders')).rows;

  assert.equal(new Set(pickup_points.map((point) => point.pickup_point_id)).size, 3);
  assert.match(await shop.callAndFail('checkout', { purchase_code }), /needs a pickup_point_id.*get_cart/);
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
  const cart = await shop.call<CartResult>('set_quantity', { purchase_code, product_id: tinId, quantity: 0 });
  assert.deepEqual(cart.pickup_points, []);
  const message = await shop.callAndFail('checkout', { purchase_code, pickup_point_id: 'old-market' });
  assert.match(message, /no physical product.*without pickup_point_id/);
  const order = await shop.call<OrderResult>('checkout', { purchase_code });
  assert.equal(order.pickup_point, null);
  assert.deepEqual(await storedPickupPoints(), [{ pickup_point_id: null }]);
});
