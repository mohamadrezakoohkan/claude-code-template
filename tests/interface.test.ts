import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test, type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { createContext, runInContext, Script } from 'node:vm';
import { startStandIn } from './interface-stand-in.ts';
import { openPage } from './page-without-browser.ts';
import {
  bowlId,
  type CartResult,
  countRows,
  ebookId,
  fillCart,
  lessonId,
  letTimePass,
  openTestShop,
  type OrderResult,
  paymentFor,
  placeOrder,
  placePaidOrder,
  type TestShop,
  type TimesResult,
  tinId,
  undoWhenTestEnds,
} from './test-shop.ts';

const page = await readFile(new URL('../interface/index.html', import.meta.url), 'utf8');
const guidelines = await readFile(new URL('../interface/DESIGN.md', import.meta.url), 'utf8');
const server = 'host:online-shop';

type CallTool = <Result>(server: string, tool: string, input?: unknown) => Promise<{ payload: Result }>;
type Mcp = { callTool: CallTool };

async function openStandIn(t: TestContext, shop: TestShop): Promise<string> {
  const undoSteps = undoWhenTestEnds(t);
  const standIn = await startStandIn(shop.mcpUrl, 0);
  undoSteps.push(() => standIn.stop());
  return standIn.url;
}

/** Runs what the stand-in adds to the page, as a browser would, and returns what the page gets from it. */
async function useMcp(url: string, search = ''): Promise<Mcp | null> {
  const served = await (await fetch(url + search)).text();
  const added = served.match(/<head><script>(.*?)<\/script>/s)?.[1];
  assert.ok(added, 'the stand-in adds a script before everything else');
  const window = {} as { claude: { use: (name: string) => Promise<Mcp | null> } };
  const fetchFromPage = (path: string, options: RequestInit) => fetch(new URL(path, url), options);
  runInContext(added, createContext({ window, location: { search }, fetch: fetchFromPage, URLSearchParams, setTimeout }));
  return window.claude.use('mcp');
}

test('every tool the page calls exists, and takes the fields the page gives', async (t) => {
  const shop = await openTestShop(t);
  const { tools } = await shop.client.listTools();

  // The page writes each call in full, such as: read('get_cart', { purchase_code: code })
  const calls = [...page.matchAll(/\b(read|change)\('(\w+)'(?:, \{([^}]*)\})?\)/g)];
  for (const [text, kind, name, fields = ''] of calls) {
    const tool = tools.find((tool) => tool.name === name);
    assert.ok(tool, text);
    // Only a tool that changes nothing may be tried again when it fails.
    assert.equal(kind === 'read', tool.annotations?.readOnlyHint, text);
    const given = fields.split(',').map((field) => field.split(':')[0]!.trim()).filter(Boolean);
    const known = Object.keys(tool.inputSchema.properties ?? {});
    assert.deepEqual(given.filter((field) => !known.includes(field)), [], text);
    assert.deepEqual((tool.inputSchema.required ?? []).filter((field) => !given.includes(field)), [], text);
  }

  // Whatever an agent can do, the page can do too.
  assert.deepEqual([...new Set(calls.map((call) => call[2]))].sort(), tools.map((tool) => tool.name).sort());
});

test('the page holds nothing of the stand-in, and loads nothing from elsewhere', () => {
  assert.doesNotMatch(page, /simulate=|127\.0\.0\.1|localhost/);
  assert.deepEqual(page.match(/https?:\/\/[^\s'"]+/g)?.filter((url) => url !== 'http://www.w3.org/2000/svg'), []);
});

test('the stand-in carries a purchase from find to receive', async (t) => {
  const shop = await openTestShop(t, { secondsUntilReady: 0 });
  const mcp = await useMcp(await openStandIn(t, shop));
  assert.ok(mcp);
  const call = async <Result>(tool: string, input?: unknown) => (await mcp.callTool<Result>(server, tool, input)).payload;

  const { products } = await call<{ products: { product_id: string; type: string }[] }>('find_products');
  const { purchase_code } = await call<CartResult>('create_cart');
  let cart: CartResult | undefined;
  for (const { product_id, type } of products) {
    if (type === 'service') {
      const { times } = await call<TimesResult>('find_times', { product_id });
      cart = await call<CartResult>('set_time', { purchase_code, product_id, start: times[0]!.start });
    } else {
      cart = await call<CartResult>('set_quantity', { purchase_code, product_id, quantity: 1 });
    }
  }
  const { pickup_point_id } = cart!.pickup_points[0]!;
  const order = await call<OrderResult>('checkout', { purchase_code, pickup_point_id });

  await assert.rejects(call('pay_order', { ...paymentFor(order), simulate_decline: true }), (error: any) => {
    assert.equal(error.code, 'tool_error');
    assert.match(error.message, /^The payment was declined/);
    assert.equal(error.result.isError, true);
    const [message, nextStep] = error.result.content;
    assert.match(message.text, /^The payment was declined\. .*payment\.$/);
    assert.match(nextStep.text, /pay_order/);
    return true;
  });
  assert.equal((await call<OrderResult>('pay_order', paymentFor(order))).status, 'paid');
  const collected = await call<OrderResult>('collect_parcel', { purchase_code });
  assert.ok(collected.parcel?.collected_at);
  const { content } = await call<{ content: string }>('get_file', { purchase_code, product_id: ebookId });
  assert.match(content, /^THE MENDING HOUR/);
});

test('the stand-in fails in the ways the Claude app can', async (t) => {
  const shop = await openTestShop(t);
  const url = await openStandIn(t, shop);
  const codeOf = async (search: string, name = server) => {
    const mcp = await useMcp(url, search);
    return mcp!.callTool(name, 'create_cart').then(() => 'no failure', (error) => error.code);
  };

  assert.equal(await useMcp(url, '?simulate=no-capability'), null);
  assert.equal(await codeOf('?simulate=not-connected'), 'server_not_connected');
  assert.equal(await codeOf('?simulate=needs-approval'), 'approval_required');
  assert.equal(await codeOf('?simulate=unavailable'), 'server_unavailable');
  assert.equal(await codeOf('?simulate=unavailable&tool=pay_order'), 'no failure');
  assert.equal(await codeOf('', 'host:another-shop'), 'server_not_connected');

  // The lost answer comes after the work: the cart exists.
  const countCarts = async () => (await shop.db.query('SELECT 1 FROM carts')).rows.length;
  const before = await countCarts();
  assert.equal(await codeOf('?simulate=lost-answer'), 'server_unavailable');
  assert.equal(await countCarts(), before + 1);
});

test('other websites cannot reach the shop through the stand-in', async (t) => {
  const shop = await openTestShop(t);
  const url = await openStandIn(t, shop);
  const body = JSON.stringify({ server, tool: 'create_cart', input: {} });
  const response = await fetch(`${url}call`, { method: 'POST', headers: { origin: 'https://example.com' }, body });
  assert.equal(response.status, 403);
  assert.equal((await shop.db.query('SELECT 1 FROM carts')).rows.length, 0);
});

/**
 * Opens the page on this shop. A test can hold back the answers of a tool, replace them by an error, or let something
 * else happen in the shop just before a call arrives. It also sees every call of the page.
 */
async function openShopPage(
  t: TestContext,
  shop: TestShop,
  remembered?: { code: string | null; previousCode: string | null },
  errors: Record<string, object> = {},
) {
  const mcp = await useMcp(await openStandIn(t, shop));
  const errorsAfterHold: Record<string, object> = {};
  const held: Record<string, { arrived: () => void; released: Promise<void> }> = {};
  const before: Record<string, () => Promise<unknown>> = {};
  const calls: { tool: string; input: any }[] = [];
  const screen = await openPage(
    page,
    async (server, tool, input) => {
      calls.push({ tool, input });
      if (errors[tool]) throw errors[tool];
      await before[tool]?.();
      const hold = held[tool];
      const answer = await mcp!.callTool(server, tool, input);
      hold?.arrived();
      await hold?.released;
      if (hold && errorsAfterHold[tool]) throw errorsAfterHold[tool];
      return answer;
    },
    remembered,
  );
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
  return { ...screen, errors, errorsAfterHold, before, calls, hold };
}

/** What the Claude app reports when something in the shop is broken, so when the shop did not refuse. */
const fault = toolError('Something went wrong in the shop, not in your request.');

function toolError(...texts: string[]) {
  return { code: 'tool_error', message: texts.join('\n'), result: { isError: true, content: texts.map((text) => ({ type: 'text', text })) } };
}

function assertForPeople(text: string): void {
  assert.doesNotMatch(text.replace(/purchase_[0-9a-f]{32}/g, ''), /[a-z]_[a-z]|\bcall\b|Invalid arguments|undefined|\[object/);
}

test('the script of the page is valid', () => {
  const scripts = [...page.matchAll(/<script>(.*?)<\/script>/gs)];
  assert.equal(scripts.length, 1);
  new Script(scripts[0]![1]!);
});

test('the page uses exactly the colours of the design guidelines', () => {
  const coloursIn = (text: string) => [...new Set(text.match(/#[0-9A-F]{6}\b/g))].sort();
  // The two see-through borders are the only colours the page writes in another way.
  const borders = ['#1F1E1D', '#DEDCD1'];
  assert.deepEqual(coloursIn(guidelines).filter((colour) => !borders.includes(colour)), coloursIn(page));
});

test('a person buys and receives every type of product in the page, and reads nothing that is meant for agents', async (t) => {
  const shop = await openTestShop(t, { secondsUntilReady: 0 });
  const screen = await openShopPage(t, shop);
  assert.match(screen.text(), /Sewing Tin/);

  screen.type(`quantity-${tinId}`, '2.5');
  await screen.press(`set-${tinId}`);
  assert.match(screen.text(), /Type a whole number, 1 or more/);
  screen.type(`quantity-${tinId}`, '99');
  await screen.press(`set-${tinId}`);
  assert.match(screen.text(), /"Sewing Tin" has only 25 left\. The cart was not changed\./);
  assertForPeople(screen.text());
  assert.equal(screen.part('code-panel').hidden, true, 'an empty cart has no code to save');

  screen.type(`quantity-${tinId}`, '1');
  await screen.press(`set-${tinId}`);
  await screen.press(`set-${ebookId}`);
  await screen.press(`times-${lessonId}`);
  await screen.press('time-2027-01-05T10:00:00+01:00');
  await screen.press('go-to-cart');
  assert.match(screen.text(), /Tuesday 5 January 2027, 10:00-11:00, Madrid time \(UTC\+1\)/);
  await screen.press('checkout');
  assert.match(screen.text(), /Choose where you want to collect your parcel/);

  // A number that was typed but not saved gives a new total first, and is not ordered unseen.
  screen.choose('point-old-market');
  screen.type(`quantity-${tinId}`, '2');
  await screen.press('checkout');
  assert.match(screen.part('view-title').textContent, /Your cart/);
  assert.match(screen.part('total').textContent, /€76\.90/);
  await screen.press('checkout');
  assert.match(screen.part('view-title').textContent, /Check and pay/);
  assertForPeople(screen.text());

  await screen.press('pay-declined');
  assert.match(screen.text(), /The payment was declined\. Nothing was charged/);
  assertForPeople(screen.text());
  await screen.press('pay');
  assert.match(screen.part('view-title').textContent, /Your order is paid/);
  assert.doesNotMatch(screen.part('announcements').textContent, /declined/);
  for (const words of ['Digital product', 'Physical product', 'Service', 'Booked', 'Ready']) assert.ok(screen.text().includes(words), words);
  assertForPeople(screen.text());

  await screen.press(`read-${ebookId}`);
  assert.match(screen.text(), /Pick an hour in the week/);
  assert.equal(screen.document.activeElement.id, `file-${ebookId}`);
  await screen.press('collect');
  assert.equal(screen.document.activeElement.id, 'collected');
  assert.match(screen.part('announcements').textContent, /You have your parcel/);
});

test('the second press of a double click never reaches the button that took the place of the first', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop, { [ebookId]: 1 });
  const screen = await openShopPage(t, shop, { code: purchase_code, previousCode: null });

  await screen.press('checkout');
  screen.pressAtOnce('pay');
  screen.pressAtOnce('change-cart');
  await screen.settle();
  assert.match(screen.part('view-title').textContent, /Check and pay/);
  assert.equal(await countRows(shop, 'payments'), 0);

  await screen.press('to-products');
  await screen.press(`remove-${ebookId}`);
  screen.pressAtOnce(`set-${ebookId}`);
  await screen.settle();
  assert.ok(screen.has(`set-${ebookId}`), 'it is not in the cart again');
});

test('a button works at once after the page was drawn again without a change, but not after a change', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop, { [ebookId]: 1 });
  const screen = await openShopPage(t, shop, { code: purchase_code, previousCode: null });

  /** Goes to the products, which are on screen for a second before the shop says how they are now. */
  async function goToProductsAndType(quantity: string) {
    const { arrived, release, letThrough } = screen.hold('find_products');
    await screen.press('to-products');
    await arrived;
    letThrough();
    await screen.letTimePass(1);
    screen.type(`quantity-${tinId}`, quantity);
    release();
    await sleep(100);
  }

  await goToProductsAndType('2');
  screen.pressAtOnce(`set-${tinId}`);
  await screen.settle();
  assert.match(screen.part(`in-cart-${tinId}`).textContent, /In your cart: 2/);

  await screen.press('go-to-cart');
  await shop.db.query('UPDATE products SET stock = 7 WHERE id = $1', [tinId]);
  await goToProductsAndType('3');
  assert.match(screen.part(`product-${tinId}`).textContent, /7 left/);
  screen.pressAtOnce(`set-${tinId}`);
  await screen.settle();
  assert.match(screen.part(`in-cart-${tinId}`).textContent, /In your cart: 2/);
});

test('the second tap of a double tap never changes the pickup point', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop, { [tinId]: 1 });
  await shop.call('checkout', { purchase_code, pickup_point_id: 'old-market' });
  const screen = await openShopPage(t, shop, { code: purchase_code, previousCode: null });

  // On a phone, the pickup points appear where "Change the cart" was.
  await screen.press('change-cart');
  screen.chooseAtOnce('point-north-station');
  await screen.press('checkout');
  assert.match(screen.part('chosen-pickup-point').textContent, /Old Market/);
});

test('a message that is shown again counts as a change, because it may scroll the page', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop, { [tinId]: 1 });
  const screen = await openShopPage(t, shop, { code: purchase_code, previousCode: null });
  await screen.press('checkout');
  await screen.press('checkout');
  assert.match(screen.text(), /Choose where you want to collect/);
  screen.chooseAtOnce('point-north-station');
  assert.equal(screen.part('point-north-station').checked, false);
});

test('an arrow key chooses a pickup point, also just after the page changed', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop, { [tinId]: 1 });
  const screen = await openShopPage(t, shop, { code: purchase_code, previousCode: null });
  await screen.press('checkout');
  assert.match(screen.text(), /Choose where you want to collect/);

  // The first key also removes the message, which changes the page. The second one still counts.
  screen.chooseAtOnce('point-harbour-kiosk', 0);
  screen.chooseAtOnce('point-north-station', 0);
  await screen.press('checkout');
  assert.match(screen.part('chosen-pickup-point').textContent, /North Station/);
});

test('what the page said is gone at the next press, whatever is pressed', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop, { [tinId]: 1, [ebookId]: 1 });
  const screen = await openShopPage(t, shop, { code: purchase_code, previousCode: null });
  const announced = () => screen.part('announcements').textContent;

  await screen.press('checkout');
  assert.match(screen.text(), /Choose where you want to collect/);
  screen.choose('point-old-market');
  assert.equal(screen.has('message'), false);
  assert.equal(announced(), '');

  await screen.press('checkout');
  await screen.press('pay-declined');
  assert.match(screen.text(), /The payment was declined/);
  await screen.press('copy-code');
  assert.equal(screen.has('message'), false);
  assert.equal(announced(), 'Copied.');

  await screen.press('pay');
  await screen.press(`read-${ebookId}`);
  await screen.press(`copy-${ebookId}`);
  assert.equal(announced(), 'Copied.');
  await screen.press(`close-${ebookId}`);
  assert.equal(announced(), '');
});

test('choosing a pickup point also ends what the page announced before', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop, { [tinId]: 1 });
  const screen = await openShopPage(t, shop, { code: purchase_code, previousCode: null });
  screen.type(`quantity-${tinId}`, '2');
  await screen.press(`set-${tinId}`);
  assert.equal(screen.part('announcements').textContent, 'Sewing Tin is in the cart.');
  screen.choose('point-old-market');
  assert.equal(screen.part('announcements').textContent, '');
});

test('what the page announces after a long wait stays, and only the waiting is gone', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop, { [ebookId]: 1 });
  const screen = await openShopPage(t, shop, { code: purchase_code, previousCode: null });
  const announced = () => screen.part('announcements').textContent;

  async function pressAndWaitLong(id: string, tool: string) {
    const { arrived, release, letThrough } = screen.hold(tool);
    const pressing = screen.press(id);
    await arrived;
    letThrough();
    const waiting = screen.letTimePass(6);
    assert.match(screen.part('message').textContent, /Still waiting for the shop/);
    assert.match(announced(), /Still waiting for the shop/);
    release();
    await Promise.all([pressing, waiting]);
    assert.equal(screen.has('message'), false);
  }

  await screen.press('to-products');
  await pressAndWaitLong(`set-${tinId}`, 'set_quantity');
  assert.equal(announced(), 'Sewing Tin is in the cart.');

  // A checkout announces nothing: the focus goes to the title of the next view.
  await screen.press('go-to-cart');
  screen.choose('point-old-market');
  await pressAndWaitLong('checkout', 'checkout');
  assert.match(screen.part('view-title').textContent, /Check and pay/);
  assert.equal(announced(), '');
});

test('a quantity that the shop refuses at the checkout is explained below its own field', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop, { [tinId]: 1 });
  const screen = await openShopPage(t, shop, { code: purchase_code, previousCode: null });
  screen.type(`quantity-${tinId}`, '99');
  await screen.press('checkout');
  assert.match(screen.part(`form-${tinId}`).textContent, /"Sewing Tin" has only 25 left/);
  assert.equal(screen.part(`quantity-${tinId}`).getAttribute('aria-invalid'), 'true');
});

test('typing 0 for the only product and checking out shows the empty cart, without a word about a total', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop, { [tinId]: 1 });
  const screen = await openShopPage(t, shop, { code: purchase_code, previousCode: null });
  screen.type(`quantity-${tinId}`, '0');
  await screen.press('checkout');
  assert.match(screen.part('view-title').textContent, /Your cart is empty/);
  assert.equal(screen.has('message'), false);
  assert.equal(screen.part('announcements').textContent, 'It is not in the cart any more.');
});

test('a quantity typed while the one before is being saved gives its own total before the checkout', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop, { [tinId]: 1 });
  const screen = await openShopPage(t, shop, { code: purchase_code, previousCode: null });
  screen.choose('point-old-market');
  screen.type(`quantity-${tinId}`, '4');
  const { arrived, release } = screen.hold('set_quantity');
  const saving = screen.press(`set-${tinId}`);
  await arrived;
  screen.type(`quantity-${tinId}`, '5');
  release();
  await saving;

  await screen.press('checkout');
  assert.match(screen.part('view-title').textContent, /Your cart/);
  const { items, total_euro_cents } = await shop.call<CartResult>('get_cart', { purchase_code });
  assert.equal(items[0]!.quantity, 5);
  assert.ok(screen.part('total').textContent.includes(`€${(total_euro_cents / 100).toFixed(2)}`));
});

test('the same quantity written in another way is no change', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop, { [tinId]: 1 });
  const screen = await openShopPage(t, shop, { code: purchase_code, previousCode: null });
  screen.choose('point-old-market');
  screen.type(`quantity-${tinId}`, '01');
  await screen.press('checkout');
  assert.match(screen.part('view-title').textContent, /Check and pay/);
});

test('drawing the page again never touches the field that somebody is typing in', async (t) => {
  const shop = await openTestShop(t);
  const screen = await openShopPage(t, shop);
  for (const id of [`quantity-${tinId}`, 'earlier-code']) {
    const { release } = screen.hold('set_quantity');
    const adding = screen.press(screen.has(`set-${ebookId}`) ? `set-${ebookId}` : `remove-${ebookId}`);
    screen.type(id, '1');
    const field = screen.part(id);
    release();
    await adding;
    // Not assert.equal: when it fails, it would print the whole page.
    assert.ok(screen.part(id) === field, 'the same field');
    assert.ok(screen.document.activeElement === field, 'the focus stays');
    assert.equal(field.value, '1');
  }
});

test('a late answer never brings back a purchase that the buyer has left', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await placePaidOrder(shop, { [tinId]: 1 });
  for (const { arrivesAs, errors } of [
    { arrivesAs: 'an answer', errors: {} },
    { arrivesAs: 'a fault', errors: { get_order: { code: 'server_unavailable' } } },
  ]) {
    const screen = await openShopPage(t, shop, { code: purchase_code, previousCode: null });
    assert.match(screen.text(), /On its way/);

    const { arrived, release, letThrough } = screen.hold('get_order');
    Object.assign(screen.errorsAfterHold, errors);
    await screen.letTimePass(61); // the page now asks by itself whether the parcel is ready
    await arrived; // without this, the test could pass because the page never asked
    letThrough();
    await screen.press('new-purchase');
    const before = screen.text();
    release();
    await sleep(100);

    assert.equal(screen.text(), before, `${arrivesAs} changes nothing on screen`);
    assert.match(screen.part('view-title').textContent, /Products/);
    assert.equal(screen.has('to-cart'), false, 'the new purchase has no cart yet');
    assert.equal(screen.part('announcements').textContent, '', 'nothing is read aloud about the old parcel');
    assert.equal(screen.part('code-panel').hidden, true);
    assert.deepEqual(screen.remembered(), { code: null, previousCode: purchase_code });
  }
});

test('a late look at the parcel never undoes that the buyer has collected it', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await placePaidOrder(shop, { [tinId]: 1, [ebookId]: 1 });
  const screen = await openShopPage(t, shop, { code: purchase_code, previousCode: null });

  const { arrived, release, letThrough } = screen.hold('get_order');
  await screen.letTimePass(61); // the page asks by itself, and the shop answers: still on its way
  await arrived;
  letThrough();
  await letTimePass(shop, 61);
  await screen.press(`read-${ebookId}`); // draws the page again, which now offers to check
  await screen.press('check-parcel');
  await screen.press('collect');
  assert.match(screen.part('parcel').textContent, /Collected on/);
  release();
  await sleep(100);
  assert.match(screen.part('parcel').textContent, /Collected on/);
  assert.doesNotMatch(screen.text(), /On its way/);
});

test('a late failure of the look at the parcel says nothing when the buyer has collected it', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await placePaidOrder(shop, { [tinId]: 1, [ebookId]: 1 });
  const screen = await openShopPage(t, shop, { code: purchase_code, previousCode: null });

  const { arrived, release, letThrough } = screen.hold('get_order');
  screen.errorsAfterHold.get_order = { code: 'server_unavailable' };
  await screen.letTimePass(61); // the page asks by itself
  await arrived;
  letThrough();
  await letTimePass(shop, 61);
  await screen.press(`read-${ebookId}`); // draws the page again, which now offers to check
  await screen.press('check-parcel');
  await screen.press('collect');
  release();
  await sleep(100);
  assert.match(screen.part('parcel').textContent, /Collected on/);
  assert.equal(screen.has('message'), false);
  assert.match(screen.part('announcements').textContent, /You have your parcel/);
});

test('a fault in the shop keeps the remembered codes, and only a refusal drops the wrong one', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code: code } = await fillCart(shop, { [ebookId]: 1 });
  const { purchase_code: previousCode } = await placePaidOrder(shop);
  const { errors, ...screen } = await openShopPage(t, shop, { code, previousCode }, { get_order: fault, get_cart: fault });
  assert.match(screen.text(), /The shop has a problem/);
  assert.deepEqual(screen.remembered(), { code, previousCode });
  delete errors.get_order;
  delete errors.get_cart;
  await screen.press('try-again');
  assert.match(screen.part('view-title').textContent, /Your cart/);

  // The same fault while the page is open: what was on screen stays.
  errors.set_quantity = errors.get_order = errors.get_cart = fault;
  await screen.press(`remove-${ebookId}`);
  assert.match(screen.text(), /The shop has a problem[^]*Your cart/);
  assert.deepEqual(screen.remembered(), { code, previousCode });
  delete errors.set_quantity;
  delete errors.get_order;
  delete errors.get_cart;
  await screen.press('try-again');
  assert.equal(screen.has('problem'), false);
  assert.ok(screen.text().includes(code));

  const wrong = await openShopPage(t, shop, { code: 'purchase_wrong', previousCode });
  assert.match(wrong.text(), /cannot be opened again\. No cart or order has this purchase code/);
  assert.deepEqual(wrong.remembered(), { code: null, previousCode });
});

test('when somebody else signs in, nothing of the purchase stays on the page', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code: code } = await fillCart(shop, { [ebookId]: 1 });
  const screen = await openShopPage(t, shop, { code, previousCode: null });
  screen.errors.checkout = { code: 'user_changed', message: '' };
  await screen.press('checkout');
  assert.match(screen.text(), /Someone else signed in/);
  assert.ok(!screen.text().includes(code));
  assert.equal(screen.has('try-again'), false);
  assert.deepEqual(screen.remembered(), { code: null, previousCode: null });
});

test('a cart without an order opens, also when the Claude app does not pass on why the order was refused', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code: code } = await fillCart(shop, { [ebookId]: 1 });
  const screen = await openShopPage(t, shop, { code, previousCode: null }, { get_order: { code: 'tool_error', message: 'Refused' } });
  assert.match(screen.part('view-title').textContent, /Your cart/);
  assert.equal(screen.has('problem'), false);
});

test('the code stays when an agent pays while the page opens the purchase', async (t) => {
  const shop = await openTestShop(t);
  const order = await placeOrder(shop, { [ebookId]: 1 });
  const remembered = { code: order.purchase_code, previousCode: null };
  const { errors, before, ...screen } = await openShopPage(t, shop, remembered, { find_products: { code: 'server_unavailable' } });
  delete errors.find_products;
  before.get_cart = () => shop.call('pay_order', paymentFor(order));
  await screen.press('try-again');
  assert.match(screen.part('view-title').textContent, /Your order is paid/);
  assert.deepEqual(screen.remembered(), remembered);
});

test('the code stays when the shop no longer offers the service whose times are on screen', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code: code } = await fillCart(shop, { [ebookId]: 1 });
  const { errors, ...screen } = await openShopPage(t, shop, { code, previousCode: null });
  await screen.press('to-products');
  await screen.press(`times-${lessonId}`);
  errors.set_time = { code: 'server_not_connected' };
  await screen.press('time-2027-01-05T10:00:00+01:00');
  assert.match(screen.text(), /The shop is not connected/);

  errors.find_times = toolError('The shop does not have this product.', 'Call find_products to see the product_id of every product.');
  await screen.press('try-again');
  assert.match(screen.part('view-title').textContent, /Products/);
  assert.equal(screen.has('problem'), false);
  assert.deepEqual(screen.remembered(), { code, previousCode: null });
  assert.ok(screen.text().includes(code));
});

test('a refused checkout keeps the pickup point that the buyer chose last', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code: code } = await fillCart(shop, { [bowlId]: 1 });
  const screen = await openShopPage(t, shop, { code, previousCode: null });
  screen.choose('point-old-market');
  await screen.press('checkout');
  await screen.press('change-cart');

  screen.choose('point-north-station');
  await shop.db.query('UPDATE products SET stock = 0 WHERE id = $1', [bowlId]);
  await screen.press('checkout');
  assert.match(screen.part('view-title').textContent, /Your cart/);
  assert.equal(screen.part('point-north-station').checked, true);
  await shop.db.query('UPDATE products SET stock = 1 WHERE id = $1', [bowlId]);
  await screen.press('checkout');
  assert.equal((await shop.call<OrderResult>('get_order', { purchase_code: code })).pickup_point?.pickup_point_id, 'north-station');

  // A buyer who comes back has chosen nothing on this page yet, and finds the choice of the last checkout.
  const later = await openShopPage(t, shop, { code, previousCode: null });
  await later.press('change-cart');
  assert.equal(later.part('point-north-station').checked, true);
});

test('typing during a checkout does not change the quantities that were there at the press', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code: code } = await fillCart(shop, { [bowlId]: 1, [tinId]: 1 });
  await shop.db.query('UPDATE products SET stock = 9 WHERE id = $1', [bowlId]);
  const screen = await openShopPage(t, shop, { code, previousCode: null });
  screen.type(`quantity-${bowlId}`, '3');
  screen.type(`quantity-${tinId}`, '4');
  const { release } = screen.hold('set_quantity');
  const checkingOut = screen.press('checkout');
  // The cart is sorted by name, so the bowl is saved first and the tin waits.
  screen.type(`quantity-${tinId}`, '');
  release();
  await checkingOut;
  const { items } = await shop.call<CartResult>('get_cart', { purchase_code: code });
  assert.deepEqual(items.map((item) => [item.product_id, item.quantity]), [[bowlId, 3], [tinId, 4]]);
});

test('trying a declined payment shows the order when an agent has already paid it', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code: code } = await fillCart(shop, { [ebookId]: 1 });
  const screen = await openShopPage(t, shop, { code, previousCode: null });
  await screen.press('checkout');
  await shop.call('pay_order', paymentFor(await shop.call<OrderResult>('get_order', { purchase_code: code })));
  await screen.press('pay-declined');
  assert.match(screen.part('view-title').textContent, /Your order is paid/);
});

test('at the end of the countdown the page asks once, and waits for the answer', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code: code } = await placePaidOrder(shop, { [tinId]: 1 });
  const screen = await openShopPage(t, shop, { code, previousCode: null });
  const countRequests = () => screen.calls.filter(({ tool }) => tool === 'get_order').length;
  const before = countRequests();
  const { release } = screen.hold('get_order');
  await screen.letTimePass(61);
  for (let second = 0; second < 3; second++) await screen.letTimePass(1);
  assert.equal(countRequests(), before + 1);

  // The shop says that the parcel is still on its way, so the page counts down again and then asks again.
  release();
  await sleep(100);
  assert.ok(screen.has('countdown'));
  await screen.letTimePass(61);
  assert.equal(countRequests(), before + 2);
});

test('going to the products also notices that somebody else signed in', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code: code } = await fillCart(shop, { [ebookId]: 1 });
  const { errors, ...screen } = await openShopPage(t, shop, { code, previousCode: null });
  errors.find_products = { code: 'user_changed' };
  await screen.press('to-products');
  assert.match(screen.text(), /Someone else signed in/);
  assert.ok(!screen.text().includes(code));
  assert.deepEqual(screen.remembered(), { code: null, previousCode: null });
});

test('for a status that the page does not know, it shows the status and nothing that is meant for agents', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code: code } = await placePaidOrder(shop, { [ebookId]: 1 });
  const mcp = await useMcp(await openStandIn(t, shop));
  const callNewerShop = async (server: string, tool: string, input: unknown) => {
    const answer = await mcp!.callTool<OrderResult>(server, tool, input);
    if (tool === 'get_order') answer.payload.items[0]!.status = 'waiting_for_print';
    return answer;
  };
  const screen = await openPage(page, callNewerShop, { code, previousCode: null });
  assert.match(screen.text(), /Waiting for print/);
  assertForPeople(screen.text());
});
