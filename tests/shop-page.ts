// The shop page without a browser, on a shop of its own: what the tests of the page share.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import type { TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { createContext, runInContext } from 'node:vm';
import { startStandIn } from './interface-stand-in.ts';
import { type Browser, openPage } from './page-without-browser.ts';
import { type TestShop, undoWhenTestEnds } from './test-shop.ts';

export const page = await readFile(new URL('../interface/index.html', import.meta.url), 'utf8');
export const server = 'host:online-shop';

type CallTool = <Result>(server: string, tool: string, input?: unknown) => Promise<{ payload: Result }>;
type Mcp = { callTool: CallTool };

export async function openStandIn(t: TestContext, shop: TestShop): Promise<string> {
  const undoSteps = undoWhenTestEnds(t);
  const standIn = await startStandIn(shop.mcpUrl, 0);
  undoSteps.push(() => standIn.stop());
  return standIn.url;
}

/** Runs what the stand-in adds to the page, as a browser would, and returns what the page gets from it. */
export async function useMcp(url: string, search = ''): Promise<Mcp | null> {
  const served = await (await fetch(url + search)).text();
  const added = served.match(/<head><script>(.*?)<\/script>/s)?.[1];
  assert.ok(added, 'the stand-in adds a script before everything else');
  const window = {} as { claude: { use: (name: string) => Promise<Mcp | null> } };
  const fetchFromPage = (path: string, options: RequestInit) => fetch(new URL(path, url), options);
  runInContext(added, createContext({ window, location: { search }, fetch: fetchFromPage, URLSearchParams, setTimeout }));
  return window.claude.use('mcp');
}

/**
 * Opens the page on this shop. A test can hold back the answers of a tool, replace them by an error, or let something
 * else happen in the shop just before a call arrives. It also sees every call of the page. With holdsFirstRead, the
 * products that the page asks for when it opens stay back until firstRead.release(). "hot" is what a page gets that the
 * Claude app reloads.
 */
export async function openShopPage(
  t: TestContext,
  shop: TestShop,
  remembered?: { code: string | null; earlierCodes: string[] } | Browser,
  errors: Record<string, object> = {},
  holdsFirstRead = false,
  hot?: object,
) {
  const mcp = await useMcp(await openStandIn(t, shop));
  const errorsAfterHold: Record<string, object> = {};
  const held: Record<string, { arrived: () => void; released: Promise<void> }> = {};
  const before: Record<string, () => Promise<unknown>> = {};
  const calls: { tool: string; input: any; isAnswered?: true }[] = [];
  const firstRead = hold('find_products');
  if (!holdsFirstRead) firstRead.letThrough();
  const screen = await openPage(
    page,
    async (server, tool, input) => {
      const call: (typeof calls)[number] = { tool, input };
      calls.push(call);
      try {
        if (errors[tool]) throw errors[tool];
        await before[tool]?.();
        const hold = held[tool];
        const answer = await mcp!.callTool(server, tool, input);
        hold?.arrived();
        await hold?.released;
        if (hold && errorsAfterHold[tool]) throw errorsAfterHold[tool];
        return answer;
      } finally {
        call.isAnswered = true;
      }
    },
    remembered,
    hot,
  );
  if (holdsFirstRead) {
    await firstRead.arrived;
    firstRead.letThrough();
  }
  /**
   * Holds back every answer of this tool until release() is called. The shop has given the first one, but the page
   * does not have it yet, once "arrived" is done. After letThrough(), only the answers held so far stay back.
   */
  function hold(tool: string) {
    let release!: () => void;
    let arrive!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    const arrived = new Promise<void>((resolve) => (arrive = resolve));
    held[tool] = { arrived: arrive, released };
    return { arrived, release, letThrough: () => void delete held[tool] };
  }
  return { ...screen, errors, errorsAfterHold, before, calls, hold, firstRead };
}

/** Waits for what the page reads without a button, such as the products again after a door. */
export async function finishReading(screen: ShopPage): Promise<void> {
  const deadline = Date.now() + 5000;
  while (screen.calls.some((call) => !call.isAnswered) && Date.now() < deadline) await sleep(5);
  await sleep(5); // so that the page has drawn it
}

/** What the Claude app reports when something in the shop is broken, so when the shop did not refuse. */
export const fault = toolError('Something went wrong in the shop, not in your request.');

export function toolError(...texts: string[]) {
  return { code: 'tool_error', message: texts.join('\n'), result: { isError: true, content: texts.map((text) => ({ type: 'text', text })) } };
}

export function assertForPeople(text: string): void {
  assert.doesNotMatch(text.replace(/purchase_[0-9a-f]{32}/g, ''), /[a-z]_[a-z]|\bcall\b|Invalid arguments|undefined|\[object/);
}

export type ShopPage = Awaited<ReturnType<typeof openShopPage>>;
