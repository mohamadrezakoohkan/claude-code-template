import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  classId,
  consultationId,
  countRows,
  ebookId,
  letTimePass,
  notebookId,
  openTestShop,
  type OrderResult,
  paymentFor,
  placeOrder,
  placePaidOrder,
  samePaymentId,
  type TestShop,
  testNow,
  type TrackingResult,
} from './test-shop.ts';

const classStart = '2027-01-04T15:00:00+01:00';
const everyType = { [ebookId]: 1, [notebookId]: 2, [classId]: classStart };

const track = ({ call }: TestShop, payment_id: string | null) => call<TrackingResult>('track_order', { payment_id });

test('a payment ID shows what was bought, how far it is, and where and when it is received, but no price or purchase code', async (t) => {
  const shop = await openTestShop(t);
  const order = await placePaidOrder(shop, everyType);
  const { payment_id, purchase_code } = order;
  await shop.db.query(`UPDATE payments SET paid_at = '2026-12-01T12:00:00Z'`);

  // The whole answer is written here. So this fails when anything is added to it: is that safe for anybody to see?
  assert.deepEqual(await track(shop, payment_id), {
    payment_id,
    time_zone: 'Europe/Madrid',
    paid_at: '2026-12-01T13:00:00+01:00',
    paid_at_label: 'Tuesday 1 December 2026, 13:00:00, Madrid time (UTC+1)',
    items: [
      {
        product_id: classId,
        product_name: 'Class, 1 hour',
        type: 'service',
        quantity: 1,
        status: 'booked',
        service_time: { start: classStart, time_zone: 'Europe/Madrid', label: 'Monday 4 January 2027, 15:00-16:00, Madrid time (UTC+1)' },
        service_place: 'Classroom, 8 Main Street, first floor',
      },
      { product_id: ebookId, product_name: 'E-book', type: 'digital', quantity: 1, status: 'ready_to_download', service_time: null, service_place: null },
      { product_id: notebookId, product_name: 'Notebook', type: 'physical', quantity: 2, status: 'ready_for_pickup', service_time: null, service_place: null },
    ],
    pickup_point: { pickup_point_id: 'north-station', name: 'North Station', address: '12 Lantern Street, next to the station entrance' },
    parcel: {
      time_zone: 'Europe/Madrid',
      ready_at: '2026-12-01T13:01:00+01:00',
      ready_at_label: 'Tuesday 1 December 2026, 13:01:00, Madrid time (UTC+1)',
      ready_in_seconds: 0,
      collected_at: null,
      collected_at_label: null,
    },
  });
  // Also not in the part of the answer that these tests do not read.
  const wholeAnswer = JSON.stringify(await shop.client.callTool({ name: 'track_order', arguments: { payment_id } }));
  assert.ok(!wholeAnswer.includes(purchase_code));
});

test('tracking always says the same as the order: on its way, ready and collected, booked and finished', async (t) => {
  let now = testNow;
  const shop = await openTestShop(t, { now: () => now });
  const orders = [
    await placePaidOrder(shop, everyType),
    await placePaidOrder(shop, { [ebookId]: 1 }),
    await placePaidOrder(shop, { [notebookId]: 1 }),
    await placePaidOrder(shop, { [consultationId]: classStart }),
  ];
  /** Tracks every order, and gives the statuses of each. */
  async function trackAll() {
    const statuses: string[][] = [];
    for (const { purchase_code, payment_id } of orders) {
      const tracked = await track(shop, payment_id);
      const order = await shop.call<OrderResult>('get_order', { purchase_code });
      statuses.push(tracked.items.map((item) => item.status));
      assert.deepEqual(statuses.at(-1), order.items.map((item) => item.status));
      assert.deepEqual(tracked.items.map((item) => item.service_time), order.items.map((item) => item.service_time));
      assert.deepEqual(tracked.pickup_point, order.pickup_point);
      // The order was asked a moment later, so only the seconds that count down may differ.
      const { ready_in_seconds = null } = order.parcel ?? {};
      assert.deepEqual(tracked.parcel && { ...tracked.parcel, ready_in_seconds }, order.parcel);
    }
    return statuses;
  }

  assert.deepEqual(await trackAll(), [['booked', 'ready_to_download', 'on_its_way'], ['ready_to_download'], ['on_its_way'], ['booked']]);
  await letTimePass(shop, 60);
  assert.deepEqual(await trackAll(), [['booked', 'ready_to_download', 'ready_for_pickup'], ['ready_to_download'], ['ready_for_pickup'], ['booked']]);
  await shop.call('collect_parcel', { purchase_code: orders[0]!.purchase_code });
  now = new Date('2027-01-04T16:00:00+01:00');
  assert.deepEqual(await trackAll(), [['finished', 'ready_to_download', 'collected'], ['ready_to_download'], ['ready_for_pickup'], ['finished']]);
});

test('an order has no payment ID until it is paid, and then always the same one', async (t) => {
  const shop = await openTestShop(t);
  const order = await placeOrder(shop);
  const { purchase_code } = order;
  assert.equal(order.payment_id, null);
  await shop.callAndFail('pay_order', { ...paymentFor(order), simulate_decline: true });
  assert.equal((await shop.call<OrderResult>('get_order', { purchase_code })).payment_id, null);

  const { payment_id } = await shop.call<OrderResult>('pay_order', paymentFor(order));
  assert.match(payment_id!, /^PAY(-[0-9A-HJKMNP-TV-Z]{4}){4}$/);
  assert.equal((await shop.call<OrderResult>('pay_order', paymentFor(order))).payment_id, payment_id);
  assert.equal((await shop.call<OrderResult>('get_order', { purchase_code })).payment_id, payment_id);
});

test('a payment ID works however somebody types it', async (t) => {
  const shop = await openTestShop(t);
  await placePaidOrder(shop);
  await shop.db.query('UPDATE payments SET payment_id = $1', [samePaymentId.id]);
  const tracked = await track(shop, samePaymentId.id);
  for (const typed of samePaymentId.spellings) assert.deepEqual(await track(shop, typed), tracked, typed);
});

test('every wrong payment ID gets the same answer', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code, payment_id } = await placePaidOrder(shop);
  const unpaid = await placeOrder(shop);
  const log = t.mock.method(console, 'error', () => {});
  const almostTheId = payment_id!.slice(0, -1) + (payment_id!.endsWith('0') ? '2' : '0');
  for (const wrongId of [
    '',
    ' ',
    'nonsense',
    almostTheId,
    payment_id!.slice(0, -1),
    `${payment_id}0`,
    payment_id!.slice(4), // without PAY
    `${payment_id!.slice(0, -1)}*`,
    `${payment_id} ${payment_id}`,
    `My payment ID is ${payment_id}.`,
    `${payment_id}' OR 'a' = 'a`,
    '\0',
    'PAY-%%%%-____-%%%%-____',
    purchase_code,
    unpaid.purchase_code,
    '\u{1F381}\uD800',
    'PAY-'.repeat(500_000),
  ]) {
    const { isError, content } = await shop.client.callTool({ name: 'track_order', arguments: { payment_id: wrongId } });
    assert.equal(isError, true);
    assert.deepEqual(
      content.map((block) => (block.type === 'text' ? block.text : block.type)),
      [
        'No paid order has this payment ID. Check it and try again.',
        'pay_order and get_order show the payment_id of a paid order. It looks like PAY-7K3M-9QTX-2BHD-W5RN.',
      ],
      wrongId.slice(0, 50),
    );
  }
  assert.equal(log.mock.callCount(), 0, 'a mistake of the buyer is not a fault in the shop');
});

test('nobody can guess a payment ID, and no two payments share one', async (t) => {
  const shop = await openTestShop(t);
  const { rows } = await shop.db.query<{ id: string }>('SELECT new_payment_id() AS id FROM generate_series(1, 5000)');
  const ids = rows.map(({ id }) => id.replaceAll('-', '').slice(3));
  assert.equal(new Set(ids).size, 5000);
  // With a fixed bit, some characters would never appear at its place.
  for (let place = 0; place < 16; place++) {
    assert.equal([...new Set(ids.map((id) => id[place]))].sort().join(''), '0123456789ABCDEFGHJKMNPQRSTVWXYZ', `place ${place}`);
  }

  // The database itself refuses an ID that is taken, and a payment without one.
  const { payment_id } = await placePaidOrder(shop);
  await placePaidOrder(shop);
  assert.equal(await countRows(shop, 'payments'), 2);
  await assert.rejects(shop.db.query('UPDATE payments SET payment_id = $1', [payment_id]), /unique constraint/);
  await assert.rejects(shop.db.query('UPDATE payments SET payment_id = NULL'), /not-null constraint/);
});
