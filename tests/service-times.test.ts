import assert from 'node:assert/strict';
import { test } from 'node:test';
import { labelOfMoment, labelOfPeriod, toShopTime } from '../backend/delivery/shop-time.ts';
import {
  callAtOnce,
  type CartResult,
  classId,
  consultationId,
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
  type TestShop,
  type TimesResult,
  waitForBlockedRequests,
  whileLocked,
} from './test-shop.ts';

// Unless a test has its own clock, it is Monday 4 January 2027, 09:00.
const monday10 = '2027-01-04T10:00:00+01:00';
const monday15 = '2027-01-04T15:00:00+01:00';
const monday15Label = 'Monday 4 January 2027, 15:00-16:00, Madrid time (UTC+1)';

/** A clock that a test can move. */
function clockAt(time: string) {
  let now = new Date(time);
  return { now: () => now, moveTo: (time: string) => void (now = new Date(time)) };
}

async function freeTimes(shop: TestShop, product_id = classId) {
  return (await shop.call<TimesResult>('find_times', { product_id })).times;
}

/** The first and last free start when it is this time now. */
async function firstAndLastStart(shop: TestShop) {
  const times = await freeTimes(shop);
  return [times[0]?.start, times.at(-1)?.start];
}

test('a service has six times on each of the ten working days in 14 days', async (t) => {
  const shop = await openTestShop(t);
  const starts = (await freeTimes(shop)).map((time) => time.start);

  const days = ['04', '05', '06', '07', '08', '11', '12', '13', '14', '15'];
  const hours = ['10', '11', '12', '13', '14', '15'];
  assert.deepEqual(starts, days.flatMap((day) => hours.map((hour) => `2027-01-${day}T${hour}:00:00+01:00`)));
});

test('only times that have not started are shown, and the 14 days begin with today in the shop', async (t) => {
  const clock = clockAt(monday10);
  const shop = await openTestShop(t, { now: clock.now });

  for (const [now, first, last] of [
    ['2027-01-04T09:59:59.999+01:00', '2027-01-04T10:00:00+01:00', '2027-01-15T15:00:00+01:00'],
    ['2027-01-04T10:00:00+01:00', '2027-01-04T11:00:00+01:00', '2027-01-15T15:00:00+01:00'],
    ['2027-01-08T15:00:00+01:00', '2027-01-11T10:00:00+01:00', '2027-01-21T15:00:00+01:00'],
    ['2027-01-09T12:00:00+01:00', '2027-01-11T10:00:00+01:00', '2027-01-22T15:00:00+01:00'],
    ['2026-12-31T16:00:00+01:00', '2027-01-01T10:00:00+01:00', '2027-01-13T15:00:00+01:00'],
    // Here it is already Tuesday in the shop, but still Monday in UTC.
    ['2027-01-04T23:30:00Z', '2027-01-05T10:00:00+01:00', '2027-01-18T15:00:00+01:00'],
  ] as const) {
    clock.moveTo(now);
    assert.deepEqual(await firstAndLastStart(shop), [first, last], `at ${now}`);
  }
});

test('a buyer reads which day is the last one shown, so later days do not look full', async (t) => {
  const clock = clockAt(monday10);
  const shop = await openTestShop(t, { now: clock.now });

  for (const [now, lastDay] of [
    ['2027-01-04T09:00:00+01:00', 'Sunday 17 January 2027'],
    ['2026-12-31T16:00:00+01:00', 'Wednesday 13 January 2027'],
    // Here it is already Tuesday in the shop, but still Monday in UTC.
    ['2027-01-04T23:30:00Z', 'Monday 18 January 2027'],
    // The clocks change on one of these days.
    ['2027-03-20T23:30:00+01:00', 'Friday 2 April 2027'],
  ] as const) {
    clock.moveTo(now);
    const { last_day_shown } = await shop.call<TimesResult>('find_times', { product_id: classId });
    assert.equal(last_day_shown, lastDay, `at ${now}`);
  }
});

test('the hours and labels stay right when the clocks change', async (t) => {
  const clock = clockAt('2027-03-26T09:00:00+01:00');
  const shop = await openTestShop(t, { now: clock.now });

  for (const { now, before, after } of [
    {
      now: '2027-03-26T09:00:00+01:00',
      before: ['2027-03-26T15:00:00+01:00', 'Friday 26 March 2027, 15:00-16:00, Madrid time (UTC+1)'],
      after: ['2027-03-29T10:00:00+02:00', 'Monday 29 March 2027, 10:00-11:00, Madrid time (UTC+2)'],
    },
    {
      now: '2027-10-29T09:00:00+02:00',
      before: ['2027-10-29T15:00:00+02:00', 'Friday 29 October 2027, 15:00-16:00, Madrid time (UTC+2)'],
      after: ['2027-11-01T10:00:00+01:00', 'Monday 1 November 2027, 10:00-11:00, Madrid time (UTC+1)'],
    },
  ]) {
    clock.moveTo(now);
    const times = await freeTimes(shop);
    assert.equal(times.length, 60);
    assert.deepEqual(times.slice(5, 7).map(({ start, label }) => [start, label]), [before, after]);
    await placePaidOrder(shop, { [classId]: after[0]! });
  }
});

test('moments are written on the clock of the shop, in winter, in summer and at the change', () => {
  const written = (utc: string) => [toShopTime(new Date(utc)), labelOfMoment(new Date(utc))];

  for (const [utc, time, label] of [
    ['2027-01-04T14:00:20Z', '2027-01-04T15:00:20+01:00', 'Monday 4 January 2027, 15:00:20, Madrid time (UTC+1)'],
    ['2027-07-01T22:05:09.040Z', '2027-07-02T00:05:09.040+02:00', 'Friday 2 July 2027, 00:05:09, Madrid time (UTC+2)'],
    ['2027-03-28T00:59:59Z', '2027-03-28T01:59:59+01:00', 'Sunday 28 March 2027, 01:59:59, Madrid time (UTC+1)'],
    ['2027-03-28T01:00:00Z', '2027-03-28T03:00:00+02:00', 'Sunday 28 March 2027, 03:00:00, Madrid time (UTC+2)'],
    // This night has 02:30 twice. The offset tells them apart.
    ['2027-10-31T00:30:00Z', '2027-10-31T02:30:00+02:00', 'Sunday 31 October 2027, 02:30:00, Madrid time (UTC+2)'],
    ['2027-10-31T01:30:00Z', '2027-10-31T02:30:00+01:00', 'Sunday 31 October 2027, 02:30:00, Madrid time (UTC+1)'],
  ] as const) {
    assert.deepEqual(written(utc), [time, label]);
  }
  assert.equal(labelOfPeriod(new Date(monday15), new Date('2027-01-04T16:00:00+01:00')), monday15Label);
});

test('only a time that is offered can be put in the cart', async (t) => {
  const shop = await openTestShop(t);
  const cart = await fillCart(shop, { [classId]: monday15 });
  const { purchase_code } = cart;
  const refusal = (start: unknown, product_id = classId) =>
    shop.callAndFail('set_time', { purchase_code, product_id, start });

  for (const wrong of [
    '2027-01-04T16:00:00+01:00', // after the last hour
    '2027-01-05T09:00:00+01:00', // before the first hour
    '2027-01-05T10:30:00+01:00', // not on the hour
    '2027-01-05T10:00:00.001+01:00',
    '2027-01-05T15:00:00Z', // 16:00 in the shop
    '2027-01-09T10:00:00+01:00', // Saturday
    '2027-01-10T10:00:00+01:00', // Sunday
    '2027-01-18T10:00:00+01:00', // day 15
    '9999-12-31T10:00:00+01:00',
  ]) {
    const message = await refusal(wrong);
    assert.match(message, /is not a time to choose.*from 10:00 to 15:00, Monday to Friday, in the 14 days.*find_times/, wrong);
  }
  for (const past of ['2027-01-04T09:00:00+01:00', '2027-01-01T10:00:00+01:00', '0000-01-01T10:00:00Z']) {
    assert.match(await refusal(past), /has already started.*The cart was not changed.*find_times/, past);
  }
  for (const notATime of ['', 'Monday at three', '2027-01-04T15:00:00', '2027-02-30T15:00:00+01:00', 15, null]) {
    assert.match(await refusal(notATime), /start: [^:]*: The start of a free time from find_times/);
  }
  assert.match(await refusal(monday15, notebookId), /"Notebook" is not a service.*set_quantity/);
  assert.match(await refusal(monday15, 'no-such-product'), /find_products/);
  assert.deepEqual(await shop.call('get_cart', { purchase_code }), cart);

  assert.match(await shop.callAndFail('find_times', { product_id: ebookId }), /is not a service.*set_quantity/);
  assert.match(await shop.callAndFail('find_times', { product_id: 'no-such-product' }), /find_products/);
});

test('set_quantity removes a service, and otherwise leads to its times', async (t) => {
  const shop = await openTestShop(t);
  const cart = await fillCart(shop, { [classId]: monday15, [ebookId]: 1 });
  const { purchase_code } = cart;
  const set = { purchase_code, product_id: classId };

  for (const quantity of [1, 2]) {
    const message = await shop.callAndFail('set_quantity', { ...set, quantity });
    assert.match(message, /is a service, so it needs a time.*find_times.*set_time.*0.*removes/);
  }
  assert.deepEqual(await shop.call('get_cart', { purchase_code }), cart);

  const smallerCart = await shop.call<CartResult>('set_quantity', { ...set, quantity: 0 });
  assert.deepEqual(smallerCart.items.map((item) => item.product_id), [ebookId]);
});

test('another time replaces the first one and needs a new checkout, but repeating a call does not', async (t) => {
  const shop = await openTestShop(t);
  const order = await placeOrder(shop, { [classId]: monday10 });
  const { purchase_code } = order;
  const setTime = (start: string) =>
    shop.call<CartResult>('set_time', { purchase_code, product_id: classId, start });

  await setTime(monday10);
  await setTime('2027-01-04T09:00:00Z'); // the same moment, written differently
  assert.deepEqual(await shop.call('get_order', { purchase_code }), order);

  const cart = await setTime(monday15);
  assert.deepEqual(cart.items.map((item) => item.service_time?.label), [monday15Label]);
  assert.match(await shop.callAndFail('pay_order', paymentFor(order)), /cart changed.*checkout again/);
  const outdated = await shop.call<OrderResult>('get_order', { purchase_code });
  assert.equal(outdated.items[0]!.service_time?.start, monday10, 'the order keeps the time that was checked out');

  const newOrder = await shop.call<OrderResult>('checkout', { purchase_code });
  const paidOrder = await shop.call<OrderResult>('pay_order', paymentFor(newOrder));
  assert.equal(paidOrder.items[0]!.service_time?.start, monday15);
  assert.match(await shop.callAndFail('set_time', { purchase_code, product_id: classId, start: monday10 }), /already paid/);

  // Only the time that was paid for is taken.
  const starts = (await freeTimes(shop)).map((time) => time.start);
  assert.deepEqual([starts.includes(monday10), starts.includes(monday15)], [true, false]);
});

test('two payments at once for the same time: one succeeds, the other is not charged', async (t) => {
  const shop = await openTestShop(t);
  const contents = { [classId]: monday15, [notebookId]: 2 };
  const orders = [await placeOrder(shop, contents), await placeOrder(shop, contents)];

  const payments = await callAtOnce<OrderResult>(
    shop,
    { table: 'products', id: classId },
    orders.map((order) => ({ tool: 'pay_order', args: paymentFor(order) })),
  );

  assert.equal(payments.filter((payment) => payment.result?.status === 'paid').length, 1);
  const refused = payments.findIndex((payment) => payment.refusal);
  const message = payments[refused]!.refusal!;
  assert.ok(message.includes(`"Class, 1 hour" on ${monday15Label} is taken by another buyer. Nothing was charged`), message);
  assert.match(message, /find_times.*set_time.*checkout and pay_order/);
  assert.equal(await countRows(shop, 'payments'), 1);
  assert.equal(await countRows(shop, 'booked_times'), 1);
  assert.equal(await stockOf(shop, notebookId), 23, 'the refused payment took no notebooks');
  const { purchase_code } = orders[refused]!;
  assert.deepEqual(await shop.call('get_order', { purchase_code }), orders[refused]);
});

test('many payments at once never sell a time twice', async (t) => {
  const shop = await openTestShop(t);
  const orders = await Promise.all(
    Array.from({ length: 30 }, (_, buyer) =>
      placeOrder(shop, { [classId]: buyer % 2 ? monday10 : monday15, [consultationId]: buyer % 3 ? monday10 : monday15 }),
    ),
  );

  const payments = await Promise.all(orders.map((order) => shop.attempt<OrderResult>('pay_order', paymentFor(order))));

  for (const { refusal } of payments) if (refusal) assert.match(refusal, /is taken by another buyer/);
  const paid = payments.filter((payment) => payment.result).length;
  assert.ok(paid === 1 || paid === 2, `${paid} orders were paid`);
  assert.equal(await countRows(shop, 'payments'), paid);
  assert.equal(await countRows(shop, 'booked_times'), 2 * paid);
});

test('two orders with the same services in opposite order can be paid at once', async (t) => {
  const shop = await openTestShop(t);
  const firstOrder = await placeOrder(shop, { [classId]: monday10, [consultationId]: monday10 });
  // An order lists its products by the name they had at checkout, so a new name turns the order around.
  await shop.db.query(`UPDATE products SET name = 'A consultation' WHERE id = $1`, [consultationId]);
  const secondOrder = await placeOrder(shop, { [classId]: monday15, [consultationId]: monday15 });
  const productsOf = (order: OrderResult) => order.items.map((item) => item.product_id);
  assert.deepEqual(productsOf(firstOrder), productsOf(secondOrder).toReversed());

  // As for stock: if the payments started with different services, each would wait for the other.
  const payments = await whileLocked(shop.db, { table: 'products', id: classId }, () =>
    whileLocked(shop.db, { table: 'products', id: consultationId }, async () => {
      const bothPayments = [firstOrder, secondOrder].map((order) =>
        shop.attempt<OrderResult>('pay_order', paymentFor(order)),
      );
      await waitForBlockedRequests(shop.db, 2);
      return bothPayments;
    }),
  );
  for (const payment of await Promise.all(payments)) assert.equal(payment.result?.status, 'paid');
});

test('two mixed carts with the same products in opposite order can be paid at once', async (t) => {
  const shop = await openTestShop(t);
  const firstOrder = await placeOrder(shop, { [classId]: monday10, [notebookId]: 1 });
  // A new name turns the order around, as in the test above.
  await shop.db.query(`UPDATE products SET name = 'A notebook' WHERE id = $1`, [notebookId]);
  const secondOrder = await placeOrder(shop, { [classId]: monday15, [notebookId]: 1 });
  const productsOf = (order: OrderResult) => order.items.map((item) => item.product_id);
  assert.deepEqual(productsOf(firstOrder), productsOf(secondOrder).toReversed());

  // If one payment started with the notebook and the other with the class, each would wait for the other.
  const payments = await whileLocked(shop.db, { table: 'products', id: classId }, () =>
    whileLocked(shop.db, { table: 'products', id: notebookId }, async () => {
      const bothPayments = [firstOrder, secondOrder].map((order) =>
        shop.attempt<OrderResult>('pay_order', paymentFor(order)),
      );
      await waitForBlockedRequests(shop.db, 2);
      return bothPayments;
    }),
  );
  for (const payment of await Promise.all(payments)) assert.equal(payment.result?.status, 'paid');
  assert.deepEqual([await stockOf(shop, notebookId), await countRows(shop, 'booked_times')], [23, 2]);
});

test('a missing product leaves the time free, and a payment that fails halfway does too', async (t) => {
  const shop = await openTestShop(t);
  const order = await placeOrder(shop, { [classId]: monday15, [notebookId]: 2 });
  await shop.db.query('UPDATE products SET stock = 1 WHERE id = $1', [notebookId]);
  assert.match(await shop.callAndFail('pay_order', paymentFor(order)), /"Notebook" has 1 left/);
  assert.equal(await countRows(shop, 'booked_times'), 0);

  await shop.db.query('UPDATE products SET stock = 2 WHERE id = $1', [notebookId]);
  t.mock.method(console, 'error', () => {}); // the failure below is meant to be logged
  await shop.db.query('ALTER TABLE booked_times ADD CONSTRAINT always_fails CHECK (false)');
  assert.match(await shop.callAndFail('pay_order', paymentFor(order)), /safe to try the same call again/);
  assert.deepEqual([await countRows(shop, 'payments'), await stockOf(shop, notebookId)], [0, 2]);

  await shop.db.query('ALTER TABLE booked_times DROP CONSTRAINT always_fails');
  assert.equal((await shop.call<OrderResult>('pay_order', paymentFor(order))).status, 'paid');
  assert.deepEqual([await countRows(shop, 'booked_times'), await stockOf(shop, notebookId)], [1, 0]);
});

test('checkout refuses times that are taken or have started, and names each of them', async (t) => {
  const clock = clockAt('2027-01-04T09:00:00+01:00');
  const shop = await openTestShop(t, { now: clock.now });
  const { purchase_code } = await fillCart(shop, { [classId]: monday15, [consultationId]: monday10 });
  await placePaidOrder(shop, { [classId]: monday15 });
  clock.moveTo(monday10);

  const message = await shop.callAndFail('checkout', { purchase_code });

  assert.ok(message.includes(`"Class, 1 hour" on ${monday15Label} is taken by another buyer`), message);
  assert.match(message, /"Consultation, 1 hour" on Monday 4 January 2027, 10:00-11:00, .* has already started/);
  assert.equal(await countRows(shop, 'orders'), 1);
  const taken = await shop.callAndFail('set_time', { purchase_code, product_id: classId, start: monday15 });
  assert.match(taken, /is taken by another buyer. The cart was not changed/);
});

test('a service that is no longer for sale moves to another time when its own has started or is taken, and is paid', async (t) => {
  const clock = clockAt('2027-01-04T09:00:00+01:00');
  const shop = await openTestShop(t, { now: clock.now });
  const carts = [await fillCart(shop, { [classId]: monday10 }), await fillCart(shop, { [classId]: monday15 })];
  await placePaidOrder(shop, { [classId]: monday15 });
  await shop.db.query('UPDATE products SET is_for_sale = false');
  clock.moveTo(monday10);

  for (const { purchase_code } of carts) {
    const refusal = await shop.callAndFail('checkout', { purchase_code });
    assert.match(refusal, /(has already started|is taken by another buyer)\. .*find_times.*set_time/);
    const again = await shop.callAndFail('set_time', { purchase_code, product_id: classId, start: monday15 });
    assert.match(again, /is taken by another buyer/);

    const { start } = (await freeTimes(shop))[0]!;
    await shop.call('set_time', { purchase_code, product_id: classId, start });
    const order = await shop.call<OrderResult>('checkout', { purchase_code });
    const { items } = await shop.call<OrderResult>('pay_order', paymentFor(order));
    assert.deepEqual([items[0]!.status, items[0]!.service_time?.start], ['booked', start]);
  }
});

test('a time that starts between checkout and payment is refused, even while the payment is busy', async (t) => {
  const clock = clockAt('2027-01-04T14:59:59+01:00');
  const shop = await openTestShop(t, { now: clock.now });
  const order = await placeOrder(shop, { [classId]: monday15, [notebookId]: 1 });

  const [payment] = await whileLocked(shop.db, { table: 'products', id: classId }, async () => {
    const busyPayment = shop.attempt<OrderResult>('pay_order', paymentFor(order));
    await waitForBlockedRequests(shop.db, 1);
    clock.moveTo(monday15);
    return [busyPayment];
  });

  for (const message of [(await payment)?.refusal ?? '', await shop.callAndFail('pay_order', paymentFor(order))]) {
    assert.ok(message.includes(`"Class, 1 hour" on ${monday15Label} has already started. Nothing was charged`), message);
  }
  assert.deepEqual([await countRows(shop, 'payments'), await stockOf(shop, notebookId)], [0, 25]);
});

test('repeating a payment books once and shows the same, also after the time has started', async (t) => {
  const clock = clockAt('2027-01-04T09:00:00+01:00');
  const shop = await openTestShop(t, { now: clock.now });
  const order = await placeOrder(shop, { [classId]: monday15 });
  const payment = { tool: 'pay_order', args: paymentFor(order) };

  const [first, second] = await callAtOnce<OrderResult>(
    shop,
    { table: 'carts', code: order.purchase_code },
    [payment, payment],
  );
  assert.equal(first!.result?.status, 'paid');
  assert.deepEqual(second, first);

  clock.moveTo('2027-01-04T15:30:00+01:00');
  assert.deepEqual(await shop.call('pay_order', payment.args), first!.result);
  assert.equal(await countRows(shop, 'booked_times'), 1);
});

test('a service is booked until its hour is over, and then finished', async (t) => {
  const clock = clockAt('2027-01-04T09:00:00+01:00');
  const shop = await openTestShop(t, { now: clock.now });
  const { purchase_code } = await placePaidOrder(shop, { [classId]: monday15, [consultationId]: '2027-01-05T10:00:00+01:00' });
  const classAt = async (time: string) => {
    clock.moveTo(time);
    const { items } = await shop.call<OrderResult>('get_order', { purchase_code });
    assert.equal(items.find((item) => item.product_id === consultationId)?.status, 'booked', 'each service has its own time');
    return items.find((item) => item.product_id === classId)!;
  };

  assert.equal((await classAt('2027-01-04T15:30:00+01:00')).status, 'booked');
  assert.equal((await classAt('2027-01-04T15:59:59.999+01:00')).status, 'booked');
  const finished = await classAt('2027-01-04T16:00:00+01:00');
  assert.equal(finished.status, 'finished');
  assert.equal(finished.next_action, 'Nothing: the time of this service has passed.');
  assert.equal(finished.service_time?.label, monday15Label);
});

test('each service has its own times, and one without free times says so', async (t) => {
  const shop = await openTestShop(t);
  await placePaidOrder(shop, { [classId]: monday15 });
  assert.equal((await freeTimes(shop, consultationId)).length, 60);

  const { product_id, times } = await shop.call<TimesResult>('find_times', { product_id: consultationId });
  await Promise.all(times.map((time) => placePaidOrder(shop, { [product_id]: time.start })));
  const full = await shop.call<TimesResult>('find_times', { product_id });
  assert.deepEqual(full.times, []);
  assert.match(full.next_step, /Every time is taken.*find_products/);
});

test('the database itself refuses a second buyer for a time, and a time for an unpaid order', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await placePaidOrder(shop, { [classId]: monday15 });
  await placePaidOrder(shop, { [classId]: monday10 });
  await assert.rejects(shop.db.query('UPDATE booked_times SET service_start = $1', [monday15]), /violates unique/);

  await placeOrder(shop, { [consultationId]: monday15 });
  await assert.rejects(
    shop.db.query(
      `INSERT INTO booked_times SELECT product_id, service_start, order_id FROM order_items WHERE product_id = $1`,
      [consultationId],
    ),
    /violates foreign key/,
  );
  assert.equal((await shop.call<OrderResult>('get_order', { purchase_code })).items[0]!.service_time?.start, monday15);
});
