import assert from 'node:assert/strict';
import type { Socket } from 'node:net';
import { test } from 'node:test';
import type { PoolClient } from 'pg';
import { fillCart, notebookId, openTestShop, type OrderResult, paymentFor, placeOrder, stockOf, waitForBlockedRequests, whileLocked } from './test-shop.ts';

test('a payment that waits too long gives up, and does not go through later', async (t) => {
  const shop = await openTestShop(t, { databaseTimeLimitMs: 1000 });
  const order = await placeOrder(shop, { [notebookId]: 1 });
  const { purchase_code } = order;
  t.mock.method(console, 'error', () => {}); // giving up is meant to be logged

  const message = await whileLocked(shop.db, { table: 'products', id: notebookId }, () =>
    shop.callAndFail('pay_order', paymentFor(order)),
  );

  assert.match(message, /safe to try the same call again/);
  await waitForBlockedRequests(shop.db, 0);
  assert.equal((await shop.call<OrderResult>('get_order', { purchase_code })).status, 'awaiting_payment');
  assert.equal(await stockOf(shop, notebookId), 25);
  assert.equal((await shop.call<OrderResult>('pay_order', paymentFor(order))).status, 'paid');
});

test('a checkout gives up when the database stops answering, and can be tried again', async (t) => {
  const shop = await openTestShop(t, { databaseTimeLimitMs: 1000 });
  const { purchase_code } = await fillCart(shop);
  t.mock.method(console, 'error', () => {}); // giving up is meant to be logged

  // To the shop, a connection whose answers are never read looks the same as a stuck database.
  const stuckSockets: Socket[] = [];
  const stopAnswers = (client: PoolClient) => {
    const { stream } = (client as unknown as { connection: { stream: Socket } }).connection;
    stuckSockets.push(stream.pause());
  };
  const allowAnswers = () => {
    shop.db.off('acquire', stopAnswers);
    for (const socket of stuckSockets) socket.resume();
  };
  shop.db.on('acquire', stopAnswers);
  // A shop that never gives up gets its answers after all, so that this test fails instead of hanging.
  const lastResort = setTimeout(allowAnswers, 5000);
  const message = await shop.callAndFail('checkout', { purchase_code });
  clearTimeout(lastResort);
  allowAnswers();

  assert.match(message, /safe to try the same call again/);
  assert.equal((await shop.db.query('SELECT 1 FROM orders')).rows.length, 0);
  assert.equal((await shop.call<OrderResult>('checkout', { purchase_code })).status, 'awaiting_payment');
});
