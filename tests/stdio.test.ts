// The shop as the Claude app starts it: a program of its own, which talks over stdin and stdout.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import type { Pool } from 'pg';
import { connectToDatabase, localDatabase } from '../database/connection.ts';
import {
  classId,
  createEmptyDatabase,
  ebookId,
  letTimePass,
  mugId,
  notebookId,
  openTestShop,
  type OrderResult,
  paymentFor,
  placeOrder,
  stockOf,
  type TimesResult,
  toolCallsOf,
  type UndoSteps,
  undoWhenTestEnds,
} from './test-shop.ts';

const startFile = fileURLToPath(new URL('../backend/start-stdio.ts', import.meta.url));

/**
 * Starts the shop on this test database, in the way the Claude app does: from an unrelated folder, and with a PATH
 * that finds no program.
 */
async function openStdioShop(undoSteps: UndoSteps, db: Pool) {
  const program = spawn(process.execPath, [startFile, db.options.database!], {
    cwd: tmpdir(),
    env: { PATH: '/nowhere' },
  });
  const exit = once(program, 'exit');
  undoSteps.push(async () => {
    program.kill('SIGKILL');
    await exit;
  });

  let stdout = '';
  let stderr = '';
  program.stdout.on('data', (text) => (stdout += text));
  program.stderr.on('data', (text) => (stderr += text));

  // Made for the other side, but it does what a client needs: read messages from one stream and write to another.
  // The one made for clients starts the program itself, and hides its exit code and what it writes.
  const client = new Client({ name: 'shop-tests', version: '1.0.0' });
  await client.connect(new StdioServerTransport(program.stdout, program.stdin));

  return {
    ...toolCallsOf(client),
    /** Waits until the program has written this for people. */
    async waitUntilItSays(words: RegExp) {
      const deadline = Date.now() + 10_000;
      while (!words.test(stderr)) {
        assert.ok(Date.now() < deadline, `The shop never said ${words}. It said: ${stderr}`);
        await sleep(20);
      }
    },
    /** Closes stdin, as the Claude app does when it quits, and checks how the program ends. */
    async closeAndCheck() {
      program.stdin.end();
      // The MCP client library kills a program that has not ended after two seconds.
      const ending = await Promise.race([exit, sleep(2000, 'still running', { ref: false })]);
      assert.deepEqual(ending, [0, null], stderr);
      for (const line of stdout.trimEnd().split('\n')) assert.equal(JSON.parse(line).jsonrpc, '2.0', line);
    },
  };
}

test('a buyer gets all three types of product from the shop that the Claude app starts', async (t) => {
  // The shop over HTTP runs at the same time, on the same database.
  const httpShop = await openTestShop(t, { now: () => new Date() });
  const shop = await openStdioShop(httpShop.undoSteps, httpShop.db);

  const { products } = await shop.call<{ products: { product_id: string }[] }>('find_products');
  assert.equal(products.length, 5);
  const { times } = await shop.call<TimesResult>('find_times', { product_id: classId });
  const classTime = times.at(-1)!;
  const order = await placeOrder(shop, { [ebookId]: 1, [notebookId]: 2, [classId]: classTime.start });
  const { purchase_code } = order;
  assert.equal(order.total_euro_cents, 490 + 2 * 650 + 2800);

  const paidOrder = await shop.call<OrderResult>('pay_order', paymentFor(order));
  assert.equal(paidOrder.status, 'paid');
  assert.deepEqual(paidOrder.downloads, [], 'nothing here can serve a link');

  assert.match(await shop.callAndFail('collect_parcel', { purchase_code }), /still on its way/);
  await letTimePass(httpShop, 60);
  await shop.call('collect_parcel', { purchase_code });

  const file = await shop.call<{ content: string }>('get_file', { purchase_code, product_id: ebookId });
  assert.equal(file.content, await readFile(new URL('../database/sample-ebook.txt', import.meta.url), 'utf8'));

  const received = await shop.call<OrderResult>('get_order', { purchase_code });
  const statuses = Object.fromEntries(received.items.map((item) => [item.product_id, item.status]));
  assert.deepEqual(statuses, { [ebookId]: 'ready_to_download', [notebookId]: 'collected', [classId]: 'booked' });
  assert.deepEqual(received.items.find((item) => item.product_id === classId)?.service_time, classTime);

  // Over HTTP it is the same order, there with a link that works.
  const { downloads, ...sameOrder } = await httpShop.call<OrderResult>('get_order', { purchase_code });
  assert.deepEqual({ ...sameOrder, downloads: [] }, received);
  assert.equal((await fetch(downloads[0]!.url)).status, 200);

  await shop.closeAndCheck();
});

test('two copies sell the last product only once, and one goes on when the other ends', async (t) => {
  const httpShop = await openTestShop(t);
  const first = await openStdioShop(httpShop.undoSteps, httpShop.db);
  const second = await openStdioShop(httpShop.undoSteps, httpShop.db);
  const [firstOrder, secondOrder] = await Promise.all([first, second].map((shop) => placeOrder(shop, { [mugId]: 1 })));

  const payments = await Promise.all([
    first.attempt<OrderResult>('pay_order', paymentFor(firstOrder!)),
    second.attempt<OrderResult>('pay_order', paymentFor(secondOrder!)),
  ]);
  assert.equal(payments.filter(({ result }) => result?.status === 'paid').length, 1);
  assert.equal(await stockOf(httpShop, mugId), 0);

  await first.closeAndCheck();
  await second.call('find_products');
  await second.closeAndCheck();
});

test('the shop opens without its database, and works whenever the database is there', async (t) => {
  const undoSteps = undoWhenTestEnds(t);
  const db = await createEmptyDatabase(undoSteps);
  const databaseName = db.options.database!;
  const admin = connectToDatabase(localDatabase.database);
  undoSteps.push(() => admin.end());

  // Every test uses the same database server, so it cannot be stopped. Refusing connections looks the same to the shop.
  async function takeDatabaseAway() {
    await admin.query(`ALTER DATABASE ${databaseName} ALLOW_CONNECTIONS false`);
    await admin.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1', [databaseName]);
  }
  const bringDatabaseBack = () => admin.query(`ALTER DATABASE ${databaseName} ALLOW_CONNECTIONS true`);

  await takeDatabaseAway();
  const shop = await openStdioShop(undoSteps, db);
  assert.match(await shop.callAndFail('find_products'), /safe to try the same call again/);
  await shop.waitUntilItSays(/cannot use its database.*\n.*"colima start" and then "npm run dev"/);
  const shopThatOnlyWaits = await openStdioShop(undoSteps, db);
  await shopThatOnlyWaits.closeAndCheck();

  await bringDatabaseBack();
  await shop.waitUntilItSays(/The shop is open\./);
  await shop.call('find_products');

  await takeDatabaseAway();
  assert.match(await shop.callAndFail('find_products'), /safe to try the same call again/);
  await bringDatabaseBack();
  await shop.call('find_products');
  await shop.closeAndCheck();
});
