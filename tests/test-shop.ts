import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import type { TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { type CallToolResult, Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import type { Pool } from 'pg';
import { startConnector } from '../backend/connector/http.ts';
import { connectToDatabase, localDatabase } from '../database/connection.ts';
import { addSampleProducts } from '../database/sample-products.ts';
import { applyTableDefinitions } from '../database/tables.ts';

// The sample products. The shop starts with 25 notebooks and a single mug.
export const ebookId = 'e-book';
export const notebookId = 'notebook';
export const mugId = 'mug';
export const classId = 'class';
export const consultationId = 'consultation';

/** What time it is in every test that does not bring its own clock: Monday 4 January 2027, 09:00 in the shop. */
export const testNow = new Date('2027-01-04T09:00:00+01:00');

/** A payment ID, and ways to type it that all mean the same. */
export const samePaymentId = {
  id: 'PAY-7K3M-0QT1-2BHD-W5RN',
  spellings: [
    'pay-7k3m-0qt1-2bhd-w5rn',
    'PAY7K3M0QT12BHDW5RN',
    '  PAY 7K3M 0QT1 2BHD W5RN\n',
    'P-A-Y7K3-M0Q-T12BHD - W5RN',
    'PAY–7K3M—0QT1‑2BHD−W5RN', // the dashes that other programs make of a "-"
    'PAY-7K3M-OQTI-2BHD-W5RN',
    'pay-7k3m-oqtl-2bhd-w5rn',
    'PAY-7K3M-0QT1-2BHD-W5RN.',
    '“PAY-7K3M-0QT1-2BHD-W5RN”',
    '\u2060PAY-7K3M-\u200B0QT1-2BHD-W5RN\uFEFF', // characters that nobody sees, which chat apps add
    'PAY-7K3M-0QT1-2BHD-W5RN\0',
  ],
};

export type ServiceTime = { start: string; time_zone: string; label: string };

export type TimesResult = {
  product_id: string;
  product_name: string;
  service_place: string;
  times: ServiceTime[];
  last_day_shown: string;
  next_step: string;
};

export type Item = {
  product_id: string;
  product_name: string;
  type: 'digital' | 'physical' | 'service';
  quantity: number;
  price_euro_cents: number;
  service_time: ServiceTime | null;
  service_place: string | null;
};

type PickupPoint = { pickup_point_id: string; name: string; address: string };

export type CartResult = {
  purchase_code: string;
  items: Item[];
  total_euro_cents: number;
  pickup_points: PickupPoint[];
  next_step: string;
};

type Parcel = {
  time_zone: string;
  ready_at: string;
  ready_at_label: string;
  ready_in_seconds: number;
  collected_at: string | null;
  collected_at_label: string | null;
};

export type OrderResult = {
  purchase_code: string;
  checkout_number: number;
  status: 'awaiting_payment' | 'paid';
  payment_id: string | null;
  cart_has_changed: boolean;
  items: (Item & { status: string; next_action: string })[];
  total_euro_cents: number;
  pickup_point: PickupPoint | null;
  parcel: Parcel | null;
  downloads: { product_id: string; file_name: string; url: string }[];
  notices: string[];
  next_step: string;
};

export type TrackingResult = {
  payment_id: string;
  time_zone: string;
  paid_at: string;
  paid_at_label: string;
  items: (Omit<Item, 'price_euro_cents'> & { status: string })[];
  pickup_point: PickupPoint | null;
  parcel: Parcel | null;
};

/** The list of an account. */
export type PurchasesResult = {
  purchases: {
    purchase_code: string;
    items: { product_name: string; quantity: number }[];
    total_euro_cents: number;
    paid_at_label: string | null;
    can_replace_code: boolean;
  }[];
  next_step: string;
};

export type CodeResult = { purchase_code: string; next_step: string };

/** Either the result of a tool, or the message the buyer sees when it is refused. */
type Attempt<Result> = { result: Result; refusal?: undefined } | { result?: undefined; refusal: string };

/** The ways in which a test calls the tools of a shop. */
export type ToolCalls = {
  /** Calls a tool that may succeed or be refused. */
  attempt: <Result>(tool: string, args?: Record<string, unknown>) => Promise<Attempt<Result>>;
  /** Calls a tool that must succeed. */
  call: <Result>(tool: string, args?: Record<string, unknown>) => Promise<Result>;
  /** Calls a tool that must fail, and returns the message the buyer sees. */
  callAndFail: (tool: string, args?: Record<string, unknown>) => Promise<string>;
};

export type TestShop = ToolCalls & {
  /** Direct access to this shop's own database, to change prices or count what was saved. */
  db: Pool;
  client: Client;
  mcpUrl: string;
  /** For what a test itself starts on this shop's database: it must end before the database is removed. */
  undoSteps: UndoSteps;
};

type ShopOptions = {
  protocol?: 'legacy' | 'auto';
  /** How long the shop waits for its database. Tests of that limit make it short. */
  databaseTimeLimitMs?: number;
  /**
   * How long after payment a parcel is ready. Without it, as long as in the real shop.
   * With 0, two answers about the same order are equal: no seconds count down.
   */
  secondsUntilReady?: number;
  /** The clock that decides which times of a service have started. Without it, it is always testNow. */
  now?: () => Date;
  /** Fills the database before the shop starts, as if an older version of the shop had used it. */
  prepareDatabase?: (db: Pool) => Promise<void>;
};

/**
 * Opens a complete shop for one test: a new database, the real server on a free port, and an MCP
 * client connected over HTTP. Everything is removed when the test ends, whether it passes or not.
 */
export async function openTestShop(t: TestContext, options: ShopOptions = {}): Promise<TestShop> {
  const undoSteps = undoWhenTestEnds(t);
  const db = await createEmptyDatabase(undoSteps, options.databaseTimeLimitMs);
  await options.prepareDatabase?.(db);
  await applyTableDefinitions(db);
  await addSampleProducts(db);

  const connector = await startConnector(db, 0, options.secondsUntilReady, options.now ?? (() => testNow));
  undoSteps.push(() => connector.stop());

  const client = new Client(
    { name: 'shop-tests', version: '1.0.0' },
    { versionNegotiation: { mode: options.protocol ?? 'legacy' } },
  );
  await client.connect(new StreamableHTTPClientTransport(new URL(connector.mcpUrl)));
  undoSteps.push(() => client.close());

  return { db, client, mcpUrl: connector.mcpUrl, undoSteps, ...toolCallsOf(client) };
}

export function toolCallsOf(client: Client): ToolCalls {
  async function attempt<Result>(tool: string, args: Record<string, unknown> = {}): Promise<Attempt<Result>> {
    const answer = await client.callTool({ name: tool, arguments: args });
    if (!answer.isError) return { result: answer.structuredContent as Result };
    return { refusal: readFailure(answer) };
  }

  return {
    attempt,
    async call<Result>(tool: string, args?: Record<string, unknown>) {
      const { result, refusal } = await attempt<Result>(tool, args);
      assert.equal(refusal, undefined, `${tool} should have succeeded`);
      return result as Result;
    },
    async callAndFail(tool, args) {
      const { refusal } = await attempt(tool, args);
      assert.ok(refusal, `${tool} should have failed`);
      return refusal;
    },
  };
}

/**
 * Returns everything a failed call says. A refusal has two texts: what happened, in words for a person, and the next
 * step for an agent. Every failure in every test is checked here.
 */
function readFailure({ content, structuredContent }: CallToolResult): string {
  assert.equal(structuredContent, undefined, 'it would not match the outputSchema, and then some clients lose the whole answer');
  const texts = content.map((block) => (block.type === 'text' ? block.text : assert.fail('a failure is only text')));
  if (texts.length === 2) assert.doesNotMatch(texts[0]!, /[a-z]_[a-z]|\bcall\b/i, 'a person reads this, so it names no tool or field');
  return texts.join(' ');
}

/** What to buy, as { product_id: quantity }. For a service, as { product_id: start of its time }. */
type Contents = Record<string, number | string>;

/** Makes a new cart that holds these products. With the words of an account, it is started in that account. */
export async function fillCart(
  shop: ToolCalls,
  contents: Contents = { [ebookId]: 1 },
  account_words?: string,
): Promise<CartResult> {
  let cart = await shop.call<CartResult>('create_cart', { account_words });
  const { purchase_code } = cart;
  for (const [product_id, content] of Object.entries(contents)) {
    cart =
      typeof content === 'number'
        ? await shop.call<CartResult>('set_quantity', { purchase_code, product_id, quantity: content })
        : await shop.call<CartResult>('set_time', { purchase_code, product_id, start: content });
  }
  return cart;
}

/** Orders these products without paying for them, at the first pickup point if one is needed. */
export async function placeOrder(shop: ToolCalls, contents?: Contents, account_words?: string): Promise<OrderResult> {
  const { purchase_code, pickup_points } = await fillCart(shop, contents, account_words);
  const pickup_point_id = pickup_points[0]?.pickup_point_id;
  return shop.call<OrderResult>('checkout', { purchase_code, pickup_point_id });
}

/** What pay_order needs to pay for what this order shows. */
export function paymentFor(order: OrderResult) {
  return { purchase_code: order.purchase_code, checkout_number: order.checkout_number };
}

export async function placePaidOrder(shop: TestShop, contents?: Contents, account_words?: string): Promise<OrderResult> {
  return shop.call<OrderResult>('pay_order', paymentFor(await placeOrder(shop, contents, account_words)));
}

export async function stockOf(shop: TestShop, productId: string): Promise<number> {
  return (await shop.db.query('SELECT stock FROM products WHERE id = $1', [productId])).rows[0].stock;
}

export async function countRows(
  shop: TestShop,
  table: 'carts' | 'orders' | 'order_items' | 'payments' | 'booked_times' | 'account_purchases' | 'replaced_codes',
): Promise<number> {
  return (await shop.db.query(`SELECT 1 FROM ${table}`)).rows.length;
}

/** Makes every payment look older, so that a test does not have to wait. A parcel's ready_at moves along. */
export async function letTimePass(shop: TestShop, seconds: number): Promise<void> {
  await shop.db.query('UPDATE payments SET paid_at = paid_at - make_interval(secs => $1)', [seconds]);
}

export type UndoSteps = (() => Promise<unknown>)[];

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
 * Sends calls so that all of them are in progress at once. The row they need is locked, so each call
 * arrives while the ones before it are still waiting. A call that does not wait simply finishes.
 */
export async function callAtOnce<Result>(
  shop: TestShop,
  rowTheyNeed: LockableRow,
  calls: { tool: string; args: Record<string, unknown> }[],
): Promise<Attempt<Result>[]> {
  const attempts: Promise<Attempt<Result>>[] = [];
  await whileLocked(shop.db, rowTheyNeed, async () => {
    for (const { tool, args } of calls) {
      const attempt = shop.attempt<Result>(tool, args);
      attempts.push(attempt);
      await Promise.race([waitForBlockedRequests(shop.db, attempts.length), attempt]);
    }
  });
  return Promise.all(attempts);
}

type LockableRow = { table: 'carts'; code: string } | { table: 'products' | 'accounts'; id: string };

/** Runs the steps while one row is locked. Every request that needs the row waits until they are done. */
export async function whileLocked<Result>(db: Pool, row: LockableRow, steps: () => Promise<Result>): Promise<Result> {
  const [column, value] = row.table === 'carts' ? ['code', row.code] : ['id', row.id];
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
