import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import type { TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import type { Pool } from 'pg';
import { startConnector } from '../backend/connector/http.ts';
import { connectToDatabase, localDatabase } from '../database/connection.ts';
import { addSampleProducts } from '../database/sample-products.ts';
import { applyTableDefinitions } from '../database/tables.ts';

export const ebookId = 'the-mending-hour';

export type CartResult = {
  cart_code: string;
  items: { product_id: string; product_name: string; price_euro_cents: number }[];
  total_euro_cents: number;
};

export type OrderResult = Omit<CartResult, 'cart_code'> & {
  order_code: string;
  status: 'awaiting_payment' | 'paid';
  downloads: { product_id: string; file_name: string; url: string }[];
};

export type TestShop = {
  /** Direct access to this shop's own database, to change prices or count what was saved. */
  db: Pool;
  client: Client;
  mcpUrl: string;
  /** Calls a tool that must succeed. */
  call: <Result>(tool: string, args?: Record<string, string>) => Promise<Result>;
  /** Calls a tool that must fail, and returns the message the buyer sees. */
  callAndFail: (tool: string, args?: Record<string, string>) => Promise<string>;
};

type ShopOptions = {
  protocol?: 'legacy' | 'auto';
  /** How long the shop waits for its database. Tests of that limit make it short. */
  databaseTimeLimitMs?: number;
};

/**
 * Opens a complete shop for one test: a new database, the real server on a free port, and an MCP
 * client connected over HTTP. Everything is removed when the test ends, whether it passes or not.
 */
export async function openTestShop(t: TestContext, options: ShopOptions = {}): Promise<TestShop> {
  const undoSteps = undoWhenTestEnds(t);
  const db = await createEmptyDatabase(undoSteps, options.databaseTimeLimitMs);
  await applyTableDefinitions(db);
  await addSampleProducts(db);

  const connector = await startConnector(db, 0);
  undoSteps.push(() => connector.stop());

  const client = new Client(
    { name: 'shop-tests', version: '1.0.0' },
    { versionNegotiation: { mode: options.protocol ?? 'legacy' } },
  );
  await client.connect(new StreamableHTTPClientTransport(new URL(connector.mcpUrl)));
  undoSteps.push(() => client.close());

  return {
    db,
    client,
    mcpUrl: connector.mcpUrl,
    async call<Result>(tool: string, args: Record<string, string> = {}) {
      const result = await client.callTool({ name: tool, arguments: args });
      assert.ok(!result.isError, `${tool} failed: ${JSON.stringify(result.content)}`);
      return result.structuredContent as Result;
    },
    async callAndFail(tool, args = {}) {
      const result = await client.callTool({ name: tool, arguments: args });
      assert.equal(result.isError, true, `${tool} should have failed`);
      assert.equal(result.structuredContent, undefined);
      const [message] = result.content;
      assert.equal(message?.type, 'text');
      return message.text;
    },
  };
}

/** Puts the e-book in a new cart. */
export async function fillCart(shop: TestShop): Promise<string> {
  const { cart_code } = await shop.call<CartResult>('create_cart');
  await shop.call('add_to_cart', { cart_code, product_id: ebookId });
  return cart_code;
}

/** Orders the e-book without paying for it. */
export async function placeOrder(shop: TestShop): Promise<OrderResult> {
  return shop.call<OrderResult>('checkout', { cart_code: await fillCart(shop) });
}

type UndoSteps = (() => Promise<unknown>)[];

/** Whatever is added to the returned list is done when the test ends, last step first. */
export function undoWhenTestEnds(t: TestContext): UndoSteps {
  const undoSteps: UndoSteps = [];
  t.after(async () => {
    for (const undo of undoSteps.reverse()) await undo();
  });
  return undoSteps;
}

export async function createEmptyDatabase(undoSteps: UndoSteps, timeLimitMs?: number): Promise<Pool> {
  const databaseName = `shop_test_${randomBytes(8).toString('hex')}`;
  const admin = connectToDatabase(localDatabase.database);
  undoSteps.push(() => admin.end());
  await admin.query(`CREATE DATABASE ${databaseName}`);
  undoSteps.push(() => admin.query(`DROP DATABASE ${databaseName}`));

  const db = connectToDatabase(databaseName, timeLimitMs);
  undoSteps.push(() => db.end());
  return db;
}

/**
 * Sends the same call twice so that both are certainly in progress at once: the row they need is
 * locked until both are waiting for it.
 */
export async function callTwiceAtOnce<Result>(
  shop: TestShop,
  tool: string,
  args: Record<string, string>,
  rowTheyNeed: LockableRow,
): Promise<[Result, Result]> {
  const calls = await whileLocked(shop.db, rowTheyNeed, async () => {
    const twoCalls = [shop.call<Result>(tool, args), shop.call<Result>(tool, args)] as const;
    await waitForBlockedRequests(shop.db, 2);
    return twoCalls;
  });
  return Promise.all(calls);
}

type LockableRow = { table: 'carts' | 'orders'; code: string } | { table: 'products'; id: string };

/** Runs the steps while one row is locked. Every request that needs the row waits until they are done. */
export async function whileLocked<Result>(db: Pool, row: LockableRow, steps: () => Promise<Result>): Promise<Result> {
  const [column, value] = row.table === 'products' ? ['id', row.id] : ['code', row.code];
  const lock = await db.connect();
  try {
    await lock.query('BEGIN');
    await lock.query(`SELECT 1 FROM ${row.table} WHERE ${column} = $1 FOR UPDATE`, [value]);
    return await steps();
  } finally {
    lock.release(true); // closes the connection, which ends the lock
  }
}

/** Waits until exactly this many requests are waiting for something another request has locked. */
export async function waitForBlockedRequests(db: Pool, count: number): Promise<void> {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const blocked = await db.query(
      `SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`,
    );
    if (blocked.rows.length === count) return;
    await sleep(10);
  }
  assert.fail(`There were never exactly ${count} requests waiting at the same time`);
}
