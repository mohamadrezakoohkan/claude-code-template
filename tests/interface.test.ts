import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test, type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { Script } from 'node:vm';
import { notices } from '../backend/connector/results.ts';
import { openPage } from './page-without-browser.ts';
import { assertForPeople, fault, openShopPage, openStandIn, page, server, type ShopPage, toolError, useMcp } from './shop-page.ts';
import {
  type CartResult,
  classId,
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
  samePaymentId,
  testNow,
  type TestShop,
  type TimesResult,
} from './test-shop.ts';

const guidelines = await readFile(new URL('../interface/DESIGN.md', import.meta.url), 'utf8');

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
  const usedByThePage = new Set(calls.map((call) => call[2]!));
  assert.deepEqual([...usedByThePage].sort(), tools.map((tool) => tool.name).sort());
});

test('the page holds nothing of the stand-in, and loads nothing from elsewhere', async () => {
  // Only as text, for a person who connects an agent: the real address of the shop.
  const startsBackend = await readFile(new URL('../backend/start.ts', import.meta.url), 'utf8');
  const addressForAgents = `http://127.0.0.1:${startsBackend.match(/const port = (\d+)/)![1]}/mcp`;
  assert.ok(page.includes(`element('code', null, '${addressForAgents}')`));

  const rest = page.replace(addressForAgents, '');
  assert.doesNotMatch(rest, /simulate=|127\.0\.0\.1|localhost/);
  assert.deepEqual(rest.match(/https?:\/\/[^\s'"]+/g)?.filter((url) => url !== 'http://www.w3.org/2000/svg'), []);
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
  assert.match(content, /^HOW THIS SHOP WORKS/);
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

test('every general product has a drawing of its own, and no other product has one', async (t) => {
  const shop = await openTestShop(t);
  const { products } = await shop.call<{ products: { product_id: string }[] }>('find_products');
  const drawings = [...page.matchAll(/<symbol id="drawing-(?!of-)([^"]+)"/g)].map(([, productId]) => productId);
  assert.deepEqual(drawings.sort(), products.map((product) => product.product_id).sort());
});

test('a person buys and receives every type of product in the page, and reads nothing that is meant for agents', async (t) => {
  const shop = await openTestShop(t, { secondsUntilReady: 0 });
  const screen = await openShopPage(t, shop);
  await screen.press('door-everything');
  assert.match(screen.text(), /Notebook/);

  screen.type(`quantity-${notebookId}`, '2.5');
  await screen.press(`set-${notebookId}`);
  assert.match(screen.text(), /Type a whole number, 1 or more/);
  screen.type(`quantity-${notebookId}`, '99');
  await screen.press(`set-${notebookId}`);
  assert.match(screen.text(), /"Notebook" has only 25 left\. The cart was not changed\./);
  assertForPeople(screen.text());
  assert.equal(screen.part('code-panel').hidden, true, 'an empty cart has no code to save');

  screen.type(`quantity-${notebookId}`, '1');
  await screen.press(`set-${notebookId}`);
  await screen.press(`set-${ebookId}`);
  await screen.press(`times-${classId}`);
  await screen.press('time-2027-01-05T10:00:00+01:00');
  await screen.press('go-to-cart');
  assert.match(screen.text(), /Tuesday 5 January 2027, 10:00-11:00, Madrid time \(UTC\+1\)/);
  await screen.press('checkout');
  assert.match(screen.text(), /Choose where you want to collect your parcel/);

  // A number that was typed but not saved gives a new total first, and is not ordered unseen.
  screen.choose('point-old-market');
  screen.type(`quantity-${notebookId}`, '2');
  await screen.press('checkout');
  assert.match(screen.part('view-title').textContent, /Your cart/);
  assert.match(screen.part('total').textContent, /€45\.90/);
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
  assert.match(screen.text(), /People and AI agents buy here in the same way/);
  assert.equal(screen.document.activeElement.id, `file-${ebookId}`);
  await screen.press('collect');
  assert.equal(screen.document.activeElement.id, 'collected');
  assert.match(screen.part('announcements').textContent, /You have your parcel/);
});

const productNames = ['E-book', 'Notebook', 'Mug', 'Class, 1 hour', 'Consultation, 1 hour'];

/** Which of all products are on screen. */
function productsOn(screen: { text: () => string }): string[] {
  return productNames.filter((name) => screen.text().includes(name));
}

test('a new buyer starts on the landing page, which names no product and no price, also when the shop does not answer', async (t) => {
  const shop = await openTestShop(t);
  const { products } = await shop.call<{ products: { name: string }[] }>('find_products');
  assert.ok(products.every(({ name }) => productNames.includes(name)), 'this test knows every general product');

  const mcp = await useMcp(await openStandIn(t, shop));
  let letShopAnswer!: () => void;
  const shopAnswers = new Promise<void>((resolve) => (letShopAnswer = resolve));
  const screen = await openPage(page, async (server, tool, input) => {
    await shopAnswers;
    return mcp!.callTool(server, tool, input);
  });
  const landing = screen.text();
  assert.match(landing, /Tax and delivery included.*No account needed/);
  assert.match(landing, /One shop for products, downloads and services\. +One cart, one payment\./);
  for (const words of ['Online Shop', 'Cart', 'Physical products', 'Digital products', 'Services', 'Everything', 'Track an order', 'Your purchases', 'With your eight words or a purchase code', 'Shop with an AI agent', 'Payment is simulated', 'Orders cannot be cancelled']) {
    assert.ok(landing.includes(words), words);
  }
  assert.deepEqual(productsOn(screen), []);
  assert.doesNotMatch(landing, /€|\d|Bioscience|laborator|Labware/);
  assert.equal(screen.has('to-products'), false, 'the doors lead to the products');
  assertForPeople(landing);

  // A door opens at once too, and shows its products when they arrive.
  const opening = screen.press('door-digital');
  assert.match(screen.part('view-title').textContent, /Digital products/);
  assert.deepEqual(productsOn(screen), []);
  letShopAnswer();
  await opening;
  assert.deepEqual(productsOn(screen), ['E-book']);
});

test('when the shop cannot be reached, the landing page says so and stays, and works once the shop is back', async (t) => {
  const shop = await openTestShop(t);
  const { errors, ...screen } = await openShopPage(t, shop, undefined, { find_products: { code: 'server_not_connected' } });
  await sleep(100); // the landing page does not wait for the shop, so it hears later that it cannot be reached
  assert.match(screen.text(), /The shop is not connected[^]*One shop for products/);

  // An empty cart needs nothing from the shop, so it says nothing about whether the shop is back.
  await screen.press('to-cart');
  await screen.press('try-again');
  assert.match(screen.text(), /The shop is not connected/);

  await screen.press('to-landing');
  delete errors.find_products;
  await screen.press('door-physical');
  // No button waits for the products, and on a busy computer they can take a while.
  const deadline = Date.now() + 5000;
  while (productsOn(screen).length === 0 && Date.now() < deadline) await sleep(5);
  assert.equal(screen.has('problem'), false);
  assert.deepEqual(productsOn(screen), ['Notebook', 'Mug']);
});

test('a read that fails late says nothing when the shop has answered something newer', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop, { [ebookId]: 1 });
  type Screen = Awaited<ReturnType<typeof openShopPage>>;
  const newerAnswers: Record<string, (screen: Screen) => Promise<void>> = {
    async 'the products behind a door'(screen) {
      await screen.press('door-physical');
      await screen.press('to-landing');
      await screen.press('door-purchases');
      screen.type('earlier-code', 'purchase_');
    },
    async 'an earlier purchase'(screen) {
      await screen.press('door-purchases');
      screen.type('earlier-code', purchase_code);
      await screen.press('open');
      await screen.press('to-landing');
      await screen.press('door-purchases');
      screen.type('earlier-code', 'purchase_');
    },
    async 'a refusal'(screen) {
      await screen.press('door-purchases');
      screen.type('earlier-code', 'purchase_wrong');
      await screen.press('open');
      screen.type('earlier-code', 'purchase_');
    },
  };
  for (const [newerAnswer, getNewerAnswer] of Object.entries(newerAnswers)) {
    const screen = await openShopPage(t, shop, undefined, {}, true);
    await getNewerAnswer(screen);
    const before = screen.text();
    screen.errorsAfterHold.find_products = { code: 'server_unavailable' };
    screen.firstRead.release();
    await sleep(100);
    assert.equal(screen.has('problem'), false, newerAnswer);
    assert.equal(screen.text(), before, newerAnswer);
    assert.equal(screen.document.activeElement.id, 'earlier-code', newerAnswer);
  }
});

test('a problem that appears by itself leaves the focus in the field, and one after a press takes it', async (t) => {
  const shop = await openTestShop(t);
  const screen = await openShopPage(t, shop, undefined, {}, true);
  await screen.press('door-purchases');
  screen.type('earlier-code', 'purchase_');
  screen.errorsAfterHold.find_products = { code: 'server_unavailable' };
  screen.firstRead.release();
  await sleep(100);
  assert.match(screen.part('problem').textContent, /The shop does not answer/);
  assert.match(screen.part('announcements').textContent, /The shop does not answer/);
  assert.equal(screen.document.activeElement.id, 'earlier-code');
  assert.equal(screen.part('earlier-code').value, 'purchase_');

  // Enter in the field is a press too, and the focus is still in the field then.
  await screen.letTimePass(1);
  screen.errors.get_order = { code: 'server_not_connected' };
  screen.pressAtOnce('open');
  await screen.settle();
  assert.match(screen.part('problem').textContent, /The shop is not connected/);
  assert.equal(screen.document.activeElement.id, 'problem-title');
});

test('when there are no products to show, the page says why, also after an earlier purchase was opened', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop, { [ebookId]: 1 });
  const { errors, ...screen } = await openShopPage(t, shop, undefined, { find_products: { code: 'server_unavailable' } });
  await sleep(100);
  await screen.press('door-purchases');
  screen.type('earlier-code', purchase_code);
  await screen.press('open');
  assert.match(screen.part('view-title').textContent, /Your cart/);
  assert.equal(screen.has('problem'), false, 'the shop has answered');

  await screen.press('to-products');
  assert.match(screen.part('problem').textContent, /The shop does not answer/);
  delete errors.find_products;
  await screen.press('try-again');
  assert.equal(screen.has('problem'), false);
  assert.deepEqual(productsOn(screen), productNames);

  // With products on screen, the same failure takes nothing away: the next press shows what is wrong.
  errors.find_products = { code: 'server_unavailable' };
  await screen.press('to-landing');
  await screen.press('door-everything');
  await sleep(100);
  assert.equal(screen.has('problem'), false);
  assert.deepEqual(productsOn(screen), productNames);
});

test('a problem is gone once the products arrive, also after an earlier purchase was opened', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop, { [ebookId]: 1 });
  for (const opensPurchase of [false, true]) {
    const screen = await openShopPage(t, shop, undefined, {}, true);
    if (opensPurchase) {
      await screen.press('door-purchases');
      screen.type('earlier-code', purchase_code);
      await screen.press('open');
      await screen.press('to-landing');
    }
    screen.errors.find_products = { code: 'server_unavailable' };
    await screen.press('door-everything');
    assert.match(screen.part('problem').textContent, /The shop does not answer/);
    screen.firstRead.release();
    await sleep(100);
    assert.deepEqual(productsOn(screen), productNames);
    assert.equal(screen.has('problem'), false, opensPurchase ? 'after an earlier purchase was opened' : 'without a purchase');
  }
});

test('after somebody else signed in, a late failure does not offer to try again', async (t) => {
  const shop = await openTestShop(t);
  const screen = await openShopPage(t, shop, undefined, {}, true);
  const doorRead = screen.hold('find_products');
  const opening = screen.press('door-physical');
  await doorRead.arrived;
  screen.errorsAfterHold.find_products = { code: 'user_changed' };
  screen.firstRead.release();
  await opening;
  assert.match(screen.text(), /Someone else signed in/);
  screen.errorsAfterHold.find_products = { code: 'server_unavailable' };
  doorRead.release();
  await sleep(100);
  assert.match(screen.text(), /Someone else signed in/);
  assert.equal(screen.has('try-again'), false);
});

test('after somebody else signed in, products that arrive late do not take that message away', async (t) => {
  const shop = await openTestShop(t);
  const screen = await openShopPage(t, shop, undefined, {}, true);
  screen.errors.find_products = { code: 'user_changed' };
  await screen.press('door-physical');
  assert.match(screen.part('problem').textContent, /Someone else signed in/);
  screen.firstRead.release();
  await sleep(100);
  assert.match(screen.part('problem').textContent, /Someone else signed in/);
  assert.deepEqual(screen.remembered(), { code: null, earlierCodes: [] });
});

test('grey shapes stand where the products will be, and after 10 seconds the page also says that it takes long', async (t) => {
  const shop = await openTestShop(t);
  const slowOnScreen = /This takes longer than usual/;
  for (const opensDoor of ['before', 'after']) {
    const screen = await openShopPage(t, shop, undefined, {}, true);
    const hasGreyShapes = () => screen.document.body.find((part) => part.getAttribute('class')?.startsWith('grey-shape') ?? false) !== null;
    const announced = () => screen.part('announcements').textContent;
    const { release } = screen.hold('find_products');
    let opening = Promise.resolve();
    if (opensDoor === 'before') {
      opening = screen.press('door-digital');
      assert.equal(hasGreyShapes(), true);
      assert.doesNotMatch(screen.text(), slowOnScreen);
      assert.equal(announced(), '');
    }
    const waiting = screen.letTimePass(10);
    if (opensDoor === 'after') {
      assert.equal(hasGreyShapes(), false);
      assert.equal(announced(), '', 'the landing page waits for nothing');
      opening = screen.press('door-digital');
      assert.equal(hasGreyShapes(), true);
    }
    assert.match(screen.text(), slowOnScreen, `the door opens ${opensDoor} the 10 seconds`);
    assert.match(announced(), /takes longer than usual/, `the door opens ${opensDoor} the 10 seconds`);

    screen.firstRead.release();
    release();
    await Promise.all([opening, waiting]);
    assert.equal(hasGreyShapes(), false);
    assert.doesNotMatch(screen.text(), slowOnScreen);
    assert.deepEqual(productsOn(screen), ['E-book']);
    assert.equal(announced(), '', 'a screen reader does not find that it takes long any more');
  }
});

test('when a slow opening ends with a problem, that announcement stays', async (t) => {
  const shop = await openTestShop(t);
  const screen = await openShopPage(t, shop, undefined, {}, true);
  const { release } = screen.hold('find_products');
  const opening = screen.press('door-digital');
  const waiting = screen.letTimePass(10);
  assert.match(screen.part('announcements').textContent, /takes longer than usual/);
  screen.errorsAfterHold.find_products = { code: 'server_unavailable' };
  screen.firstRead.release();
  release();
  await Promise.all([opening, waiting]);
  assert.match(screen.part('announcements').textContent, /The shop does not answer/);
});

test('an older answer never replaces a newer one', async (t) => {
  const shop = await openTestShop(t);
  const screen = await openShopPage(t, shop, undefined, {}, true); // the shop has answered: 25 left
  await shop.db.query('UPDATE products SET stock = 7 WHERE id = $1', [notebookId]);
  await screen.press('door-physical');
  assert.match(screen.part(`product-${notebookId}`).textContent, /7 left/);
  screen.firstRead.release();
  await sleep(100);
  assert.match(screen.part(`product-${notebookId}`).textContent, /7 left/);
});

test('a cart that is made while the first read still waits stays as it is when that read ends', async (t) => {
  const shop = await openTestShop(t);
  for (const errors of [{}, { find_products: { code: 'server_unavailable' } }]) {
    const screen = await openShopPage(t, shop, undefined, {}, true);
    await screen.press('door-digital');
    await screen.press(`set-${ebookId}`);
    const before = screen.text();
    const { code } = screen.remembered();
    assert.ok(before.includes(code));

    // The first read began before this cart. Reading the cart now could bring back an older one.
    Object.assign(screen.errorsAfterHold, errors);
    screen.firstRead.release();
    await sleep(100);
    assert.equal(screen.text(), before);
    assert.deepEqual(screen.calls.filter(({ tool }) => tool === 'get_cart' || tool === 'get_order'), []);
    await screen.press('go-to-cart');
    assert.match(screen.part('cart-items').textContent, /E-book/);
    assert.deepEqual(screen.remembered(), { code, earlierCodes: [] });
  }
});

test('the terms on the landing page say the same as the notices of the shop', async (t) => {
  // The page writes these terms itself. When this fails, look at the landing page first, then change this list.
  const wordsOnPage = {
    'Tax and delivery are included in the prices.': 'Tax and delivery included',
    'An order cannot be cancelled once it is paid.': 'Orders cannot be cancelled',
    'The products are examples: no parcel or booking is real, only the files are.': 'No parcel or booking is real',
    'Without an account, a lost purchase code cannot be recovered.': null, // there is no code yet: the page says it beside the code
  };
  assert.deepEqual(notices, Object.keys(wordsOnPage));
  const screen = await openShopPage(t, await openTestShop(t));
  for (const words of Object.values(wordsOnPage)) if (words) assert.ok(screen.text().includes(words), words);
  await screen.press('door-digital');
  await screen.press(`set-${ebookId}`);
  assert.match(screen.part('code-panel').textContent, /Save this: it opens this purchase again\. Without an account it cannot be recovered\./);
});

test('each door shows only the general products of its type, and Everything and the top bar show all of them', async (t) => {
  const shop = await openTestShop(t);
  const screen = await openShopPage(t, shop);
  for (const [door, title, names] of [
    ['physical', 'Physical products', ['Notebook', 'Mug']],
    ['digital', 'Digital products', ['E-book']],
    ['service', 'Services', ['Class, 1 hour', 'Consultation, 1 hour']],
    ['everything', 'Products', productNames],
  ] as const) {
    await screen.press(`door-${door}`);
    assert.equal(screen.part('view-title').textContent, title);
    assert.equal(screen.document.activeElement.id, 'view-title');
    assert.deepEqual(productsOn(screen), names);
    assert.equal(screen.has('see-everything'), door !== 'everything');
    await screen.press('to-landing');
  }

  for (const showsAll of ['see-everything', 'to-products']) {
    await screen.press('door-service');
    assert.equal(screen.part('to-products').getAttribute('aria-current'), null);
    await screen.press(showsAll);
    assert.deepEqual(productsOn(screen), productNames);
    assert.equal(screen.document.activeElement.id, 'view-title', 'the focus goes to the new title');
    assert.equal(screen.part('to-products').getAttribute('aria-current'), 'page');
    await screen.press('to-landing');
  }
  await sleep(100); // the page reads the products again after every door
});

test('a purchase that starts at a door reaches the end, and the door stays open while choosing a time', async (t) => {
  const shop = await openTestShop(t);
  const screen = await openShopPage(t, shop);
  const services = ['Class, 1 hour', 'Consultation, 1 hour'];
  await screen.press('door-service');
  await screen.press(`times-${classId}`);
  await screen.press('back-from-times');
  assert.deepEqual(productsOn(screen), services);
  await screen.press(`times-${classId}`);
  await screen.press('time-2027-01-05T10:00:00+01:00');
  assert.deepEqual(productsOn(screen), services);
  assert.ok(screen.has(`in-cart-${classId}`));
  const { code } = screen.remembered();
  assert.ok(screen.part('code-panel').textContent.includes(code));

  // Moving around loses nothing.
  await screen.press('to-landing');
  assert.ok(screen.part('code-panel').textContent.includes(code));
  await screen.press('door-digital');
  await screen.press(`set-${ebookId}`);
  assert.deepEqual(productsOn(screen), ['E-book']);
  await screen.press('go-to-cart');
  assert.match(screen.text(), /Class, 1 hour/);
  await screen.press('checkout');
  await screen.press('pay');
  assert.match(screen.part('view-title').textContent, /Your order is paid/);
  assert.equal(screen.has('to-landing'), false, 'after payment the name of the shop leads nowhere');
  assert.match(screen.part('shop-name').textContent, /Online Shop/);
  await screen.press(`read-${ebookId}`);
  assert.match(screen.text(), /People and AI agents buy here in the same way/);
  assert.equal((await shop.call<OrderResult>('get_order', { purchase_code: code })).status, 'paid');
});

test('the view of an earlier purchase opens it, and knows the code of the one before', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code: paidCode } = await placePaidOrder(shop, { [ebookId]: 1 });
  const { purchase_code: cartCode } = await fillCart(shop, { [notebookId]: 1 });
  const screen = await openShopPage(t, shop, { code: null, earlierCodes: [paidCode] });
  await screen.press('door-purchases');
  assert.match(screen.part('view-title').textContent, /Your purchases/);
  assert.equal(screen.part('earlier-code').value, paidCode);

  screen.type('earlier-code', '');
  await screen.press('open');
  assert.match(screen.text(), /Type or paste the purchase code here/);
  screen.type('earlier-code', 'purchase_wrong');
  await screen.press('open');
  assert.match(screen.text(), /No cart or order has this purchase code/);
  assertForPeople(screen.text());

  screen.type('earlier-code', cartCode);
  await screen.press('open');
  assert.match(screen.part('view-title').textContent, /Your cart/);
  await screen.press('to-landing');
  await screen.press('door-purchases');
  assert.match(screen.text(), /The purchase that is open now then closes/);
  screen.type('earlier-code', paidCode);
  await screen.press('open');
  assert.match(screen.part('view-title').textContent, /Your order is paid/);
  assert.deepEqual(screen.remembered(), { code: paidCode, earlierCodes: [cartCode] });
});

/** Opens the view of the door "Track an order" and asks for this payment ID. */
async function trackInPage(screen: ShopPage, paymentId: string | null) {
  if (!screen.has('track-id')) {
    if (!screen.has('door-track')) await screen.press('to-landing');
    await screen.press('door-track');
  }
  screen.type('track-id', paymentId!);
  await screen.press('track');
}

test('anybody tracks an order with its payment ID, and sees no price and no purchase code', async (t) => {
  const shop = await openTestShop(t);
  const order = await placePaidOrder(shop, { [ebookId]: 1, [notebookId]: 2, [classId]: '2027-01-04T15:00:00+01:00' });
  await shop.db.query(`UPDATE payments SET paid_at = '2026-12-01T12:00:00Z'`);
  const screen = await openShopPage(t, shop);
  const announced = () => screen.part('announcements').textContent;
  await screen.press('door-track');
  assert.equal(screen.part('view-title').textContent, 'Track an order');
  assert.equal(screen.document.activeElement.id, 'view-title');

  await screen.press('track');
  assert.match(screen.part('track-order').textContent, /Type or paste the payment ID here\./);
  await trackInPage(screen, order.purchase_code);
  assert.match(screen.part('track-order').textContent, /No paid order has this payment ID\. Check it and try again\./);
  assert.equal(screen.part('track-id').getAttribute('aria-invalid'), 'true');
  assertForPeople(screen.text());

  // The parcel comes first, then the file, then the service.
  await trackInPage(screen, order.payment_id!.toLowerCase());
  assert.equal(screen.has('message'), false);
  const words = screen.part('main').textContent.replace(/\s+/g, ' ');
  assert.match(
    words,
    new RegExp(
      [
        `Paid Tuesday 1 December 2026, 13:00:00, Madrid time \\(UTC\\+1\\) Payment ID ${order.payment_id}`,
        'Parcel Ready Notebook Physical product · 2 pieces',
        'Ready to collect Tuesday 1 December 2026, 13:01:00, Madrid time \\(UTC\\+1\\) Collect it with the purchase code\\.',
        'Pickup point North Station 12 Lantern Street, next to the station entrance',
        'E-book Digital product Ready Open it with the purchase code\\.',
        'Class, 1 hour Service Monday 4 January 2027, 15:00-16:00, Madrid time \\(UTC\\+1\\) Classroom, 8 Main Street, first floor Booked Go there at that time with the purchase code\\.$',
      ].join(' '),
    ),
  );
  assert.doesNotMatch(words, /€|purchase_|\bYour\b/);
  assertForPeople(screen.text());
  // As with every button that stays, the focus stays too, and a screen reader hears what came.
  assert.equal(screen.document.activeElement.id, 'track');
  assert.equal(
    announced(),
    'The order is found. Parcel: Ready. E-book: Ready. Class, 1 hour: Booked. Paid on Tuesday 1 December 2026, 13:00:00, Madrid time (UTC+1)',
  );
});

test('the page shows each status of a tracked order, and the newest order in place of the one before', async (t) => {
  let now = testNow;
  const shop = await openTestShop(t, { now: () => now });
  const parcel = await placePaidOrder(shop, { [notebookId]: 1 });
  const booking = await placePaidOrder(shop, { [classId]: '2027-01-04T10:00:00+01:00' });
  const screen = await openShopPage(t, shop);

  await trackInPage(screen, parcel.payment_id);
  assert.match(screen.part('announcements').textContent, /^The order is found\. Parcel: On its way\. Paid on /);
  assert.match(screen.part('parcel').textContent, /On its way[^]*Ready to collect/);
  assert.doesNotMatch(screen.part('parcel').textContent, /purchase code|pieces|Collected/);
  await letTimePass(shop, 61);
  await shop.call('collect_parcel', { purchase_code: parcel.purchase_code });
  await screen.press('track');
  assert.match(screen.part('announcements').textContent, /^The order is found\. Parcel: Collected\. Paid on /);
  const { collected_at_label } = (await shop.call<OrderResult>('get_order', { purchase_code: parcel.purchase_code })).parcel!;
  assert.ok(screen.part('parcel').textContent.includes(collected_at_label!));
  assert.doesNotMatch(screen.part('parcel').textContent, /On its way|Ready|purchase code/);

  await trackInPage(screen, booking.payment_id);
  assert.equal(screen.has('parcel'), false);
  assert.match(screen.part(`item-${classId}`).textContent, /Booked/);
  now = new Date('2027-01-04T11:00:00+01:00');
  await screen.press('track');
  assert.match(screen.part(`item-${classId}`).textContent, /Finished/);
  assert.doesNotMatch(screen.part(`item-${classId}`).textContent, /purchase code/);
});

/** Asks for this payment ID, and looks at the page twice before the shop answers: at once, and when it takes long. */
async function lookWhileTracking(screen: ShopPage, paymentId: string, look: (when: string) => void) {
  const { arrived, release, letThrough } = screen.hold('track_order');
  const tracking = trackInPage(screen, paymentId);
  look(`at once: ${paymentId}`);
  await arrived;
  letThrough();
  const waiting = screen.letTimePass(6);
  assert.match(screen.part('message').textContent, /Still waiting for the shop/);
  look(`after 6 seconds: ${paymentId}`);
  release();
  await Promise.all([tracking, waiting]);
}

const cannotAsk = [fault, { code: 'server_unavailable' }, { code: 'server_not_connected' }];

test('a tracked order goes away as soon as another one is asked for, whatever the shop then answers', async (t) => {
  const shop = await openTestShop(t);
  const { payment_id } = await placePaidOrder(shop);
  const { payment_id: otherId } = await placePaidOrder(shop);
  const screen = await openShopPage(t, shop);
  const assertGone = (when: string) => assert.equal(screen.has('tracked'), false, when);

  await trackInPage(screen, payment_id);
  await lookWhileTracking(screen, otherId!, assertGone);
  assert.ok(screen.part('tracked').textContent.includes(otherId!), 'the result shows the ID it belongs to');
  await trackInPage(screen, 'nonsense');
  assertGone('after a refusal');
  await trackInPage(screen, payment_id);
  await trackInPage(screen, '');
  assertGone('after an empty field');

  for (const error of cannotAsk) {
    delete screen.errorsAfterHold.track_order;
    await trackInPage(screen, payment_id);
    screen.errorsAfterHold.track_order = error;
    await lookWhileTracking(screen, otherId!, assertGone);
    assertGone(error.code);
  }

  // The view is empty again for whoever comes back to it.
  delete screen.errorsAfterHold.track_order;
  await trackInPage(screen, payment_id);
  await screen.press('to-landing');
  await screen.press('door-track');
  assert.equal(screen.has('tracked'), false);
  assert.equal(screen.part('track-id').value, '');
});

test('a tracked order stays while the same one is asked for again, however its ID is typed and also when that fails', async (t) => {
  const shop = await openTestShop(t);
  await placePaidOrder(shop, { [notebookId]: 1 });
  await shop.db.query('UPDATE payments SET payment_id = $1', [samePaymentId.id]);
  const screen = await openShopPage(t, shop);
  await trackInPage(screen, samePaymentId.id);
  const parcel = screen.part('parcel');
  const assertStays = (when: string) => {
    assert.ok(screen.has('parcel') && screen.part('parcel') === parcel, when); // the same part: it was never away
    assert.match(parcel.textContent, /On its way/, when);
  };

  for (const typed of samePaymentId.spellings) {
    await lookWhileTracking(screen, typed, assertStays);
    assertStays(`after the answer: ${typed}`);
    assert.equal(screen.has('message'), false, 'the shop knows this spelling too');
  }
  for (const error of cannotAsk) {
    screen.errorsAfterHold.track_order = error;
    await lookWhileTracking(screen, samePaymentId.spellings[0]!, assertStays);
    assertStays(`after ${error.code}`);
  }

  // Only when the shop says that it does not know the order, it goes.
  screen.errorsAfterHold.track_order = toolError('No paid order has this payment ID.', 'Check it.');
  await lookWhileTracking(screen, samePaymentId.id, assertStays);
  assert.equal(screen.has('tracked'), false);
});

test('tracking touches neither the open purchase nor what the browser remembers', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code: code } = await fillCart(shop, { [notebookId]: 1 });
  const { payment_id, purchase_code: earlierCode } = await placePaidOrder(shop);
  const screen = await openShopPage(t, shop, { code, earlierCodes: [earlierCode] });
  const { purchase } = screen.state();

  // While the shop is asked, no other view can open. So the answer never arrives in one.
  await screen.press('to-landing');
  await screen.press('door-track');
  screen.type('track-id', payment_id!);
  const { arrived, release } = screen.hold('track_order');
  const tracking = screen.press('track');
  await arrived;
  const waiting = screen.letTimePass(1);
  screen.pressAtOnce('to-cart');
  assert.equal(screen.part('view-title').textContent, 'Track an order');
  release();
  await Promise.all([tracking, waiting]);
  assert.equal(screen.has('tracked'), true);

  assert.deepEqual(screen.state().purchase, purchase);
  assert.deepEqual(screen.remembered(), { code, earlierCodes: [earlierCode] });
  await screen.press('to-cart');
  assert.match(screen.part('cart-items').textContent, /Notebook/);
});

test('a paid order shows its payment ID to copy, and that ID tracks it', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code: code } = await placeOrder(shop, { [ebookId]: 1 });
  const screen = await openShopPage(t, shop, { code, earlierCodes: [] });
  assert.equal(screen.has('payment-id'), false, 'not before it is paid');
  await screen.press('pay');
  const paymentId = screen.part('payment-id').textContent;
  assert.equal(paymentId, (await shop.call<OrderResult>('get_order', { purchase_code: code })).payment_id);
  assert.match(screen.text(), /It shows what you bought, how far it is, and where and when you receive it/);
  await screen.press('copy-payment-id');
  assert.match(screen.part('copy-payment-id').textContent, /Copied/);

  await screen.press('new-purchase');
  await trackInPage(screen, paymentId);
  assert.match(screen.part(`item-${ebookId}`).textContent, /E-book/);
});

test('a buyer who comes back skips the landing page', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code: withCart } = await fillCart(shop, { [ebookId]: 1 });
  const { purchase_code: withOrder } = await placeOrder(shop, { [ebookId]: 1 });
  const { purchase_code: withPaidOrder } = await placePaidOrder(shop, { [ebookId]: 1 });
  for (const [code, title] of [[withCart, 'Your cart'], [withOrder, 'Check and pay'], [withPaidOrder, 'Your order is paid']] as const) {
    const screen = await openShopPage(t, shop, { code, earlierCodes: [] });
    assert.equal(screen.part('view-title').textContent, title);
    assert.equal(screen.part('terms-bar').hidden, true);
  }
});

test('a new version of the page keeps the buyer at the same door', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code: code } = await fillCart(shop, { [ebookId]: 1 });
  const mcp = await useMcp(await openStandIn(t, shop));
  for (const purchase of [{ code: null }, { code }]) {
    let snapshot!: () => object;
    const hot = { data: { ...purchase, view: 'products', productType: 'service' }, snapshot: (take: () => object) => (snapshot = take) };
    const screen = await openPage(page, mcp!.callTool, {}, hot);
    assert.equal(screen.part('view-title').textContent, 'Services');
    await screen.press(`times-${classId}`);
    assert.deepEqual({ ...snapshot() }, { ...purchase, view: 'products', productType: 'service', areaId: null, productId: null });
  }
});

test('the view about agents says how to connect one, and nothing that is meant for the agent', async (t) => {
  const shop = await openTestShop(t);
  const screen = await openShopPage(t, shop);
  await screen.press('door-agent');
  assert.match(screen.part('view-title').textContent, /Shop with an AI agent/);
  assert.match(screen.text(), /Show me what the online shop sells/);
  assert.match(screen.text(), /while\s+npm run dev\s+runs there/);
  assert.match(screen.text(), /Whoever has the code can use both, and whoever has your eight words can use all your purchases\. Share them only/);
  assertForPeople(screen.text());
  await screen.press('to-products');
  assert.deepEqual(productsOn(screen), productNames);
});

test('the second press of a double click never reaches the button that took the place of the first', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop, { [ebookId]: 1 });
  const screen = await openShopPage(t, shop, { code: purchase_code, earlierCodes: [] });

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
  const screen = await openShopPage(t, shop, { code: purchase_code, earlierCodes: [] });

  /** Goes to the products, which are on screen for a second before the shop says how they are now. */
  async function goToProductsAndType(quantity: string) {
    const { arrived, release, letThrough } = screen.hold('find_products');
    await screen.press('to-products');
    await arrived;
    letThrough();
    await screen.letTimePass(1);
    screen.type(`quantity-${notebookId}`, quantity);
    release();
    await sleep(100);
  }

  await goToProductsAndType('2');
  screen.pressAtOnce(`set-${notebookId}`);
  await screen.settle();
  assert.match(screen.part(`in-cart-${notebookId}`).textContent, /In your cart: 2/);

  await screen.press('go-to-cart');
  await shop.db.query('UPDATE products SET stock = 7 WHERE id = $1', [notebookId]);
  await goToProductsAndType('3');
  assert.match(screen.part(`product-${notebookId}`).textContent, /7 left/);
  screen.pressAtOnce(`set-${notebookId}`);
  await screen.settle();
  assert.match(screen.part(`in-cart-${notebookId}`).textContent, /In your cart: 2/);
});

test('the second tap of a double tap never changes the pickup point', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop, { [notebookId]: 1 });
  await shop.call('checkout', { purchase_code, pickup_point_id: 'old-market' });
  const screen = await openShopPage(t, shop, { code: purchase_code, earlierCodes: [] });

  // On a phone, the pickup points appear where "Change the cart" was.
  await screen.press('change-cart');
  screen.chooseAtOnce('point-north-station');
  await screen.press('checkout');
  assert.match(screen.part('chosen-pickup-point').textContent, /Old Market/);
});

test('a message that is shown again counts as a change, because it may scroll the page', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop, { [notebookId]: 1 });
  const screen = await openShopPage(t, shop, { code: purchase_code, earlierCodes: [] });
  await screen.press('checkout');
  await screen.press('checkout');
  assert.match(screen.text(), /Choose where you want to collect/);
  screen.chooseAtOnce('point-north-station');
  assert.equal(screen.part('point-north-station').checked, false);
});

test('an arrow key chooses a pickup point, also just after the page changed', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop, { [notebookId]: 1 });
  const screen = await openShopPage(t, shop, { code: purchase_code, earlierCodes: [] });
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
  const { purchase_code } = await fillCart(shop, { [notebookId]: 1, [ebookId]: 1 });
  const screen = await openShopPage(t, shop, { code: purchase_code, earlierCodes: [] });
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
  const { purchase_code } = await fillCart(shop, { [notebookId]: 1 });
  const screen = await openShopPage(t, shop, { code: purchase_code, earlierCodes: [] });
  screen.type(`quantity-${notebookId}`, '2');
  await screen.press(`set-${notebookId}`);
  assert.equal(screen.part('announcements').textContent, 'Notebook is in the cart.');
  screen.choose('point-old-market');
  assert.equal(screen.part('announcements').textContent, '');
});

test('what the page announces after a long wait stays, and only the waiting is gone', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop, { [ebookId]: 1 });
  const screen = await openShopPage(t, shop, { code: purchase_code, earlierCodes: [] });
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
  await pressAndWaitLong(`set-${notebookId}`, 'set_quantity');
  assert.equal(announced(), 'Notebook is in the cart.');

  // A checkout announces nothing: the focus goes to the title of the next view.
  await screen.press('go-to-cart');
  screen.choose('point-old-market');
  await pressAndWaitLong('checkout', 'checkout');
  assert.match(screen.part('view-title').textContent, /Check and pay/);
  assert.equal(announced(), '');
});

test('a quantity that the shop refuses at the checkout is explained below its own field', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop, { [notebookId]: 1 });
  const screen = await openShopPage(t, shop, { code: purchase_code, earlierCodes: [] });
  screen.type(`quantity-${notebookId}`, '99');
  await screen.press('checkout');
  assert.match(screen.part(`form-${notebookId}`).textContent, /"Notebook" has only 25 left/);
  assert.equal(screen.part(`quantity-${notebookId}`).getAttribute('aria-invalid'), 'true');
});

test('"Change time" works for a service that is in the cart and no longer for sale', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop, { [classId]: '2027-01-04T10:00:00+01:00' });
  await shop.db.query('UPDATE products SET is_for_sale = false');
  const screen = await openShopPage(t, shop, { code: purchase_code, earlierCodes: [] });
  await screen.press(`times-${classId}`);
  await screen.press('time-2027-01-05T10:00:00+01:00');
  assert.match(screen.part('view-title').textContent, /Your cart/);
  assert.match(screen.part('cart-items').textContent, /Tuesday 5 January 2027, 10:00-11:00/);
  await screen.press('checkout');
  assert.match(screen.part('view-title').textContent, /Check and pay/);
});

test('a quantity typed for a product that is no longer for sale is saved, and then the checkout goes on', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop, { [notebookId]: 2 });
  await shop.db.query('UPDATE products SET is_for_sale = false');
  const screen = await openShopPage(t, shop, { code: purchase_code, earlierCodes: [] });
  screen.choose('point-old-market');
  screen.type(`quantity-${notebookId}`, '1');
  await screen.press('checkout'); // saves the quantity, and shows the new total first
  assert.match(screen.part('total').textContent, /€6\.50/);
  await screen.press('checkout');
  assert.match(screen.part('view-title').textContent, /Check and pay/);
});

test('typing 0 for the only product and checking out shows the empty cart, without a word about a total', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop, { [notebookId]: 1 });
  const screen = await openShopPage(t, shop, { code: purchase_code, earlierCodes: [] });
  screen.type(`quantity-${notebookId}`, '0');
  await screen.press('checkout');
  assert.match(screen.part('view-title').textContent, /Your cart is empty/);
  assert.equal(screen.has('message'), false);
  assert.equal(screen.part('announcements').textContent, 'It is not in the cart any more.');
});

test('a quantity typed while the one before is being saved gives its own total before the checkout', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop, { [notebookId]: 1 });
  const screen = await openShopPage(t, shop, { code: purchase_code, earlierCodes: [] });
  screen.choose('point-old-market');
  screen.type(`quantity-${notebookId}`, '4');
  const { arrived, release } = screen.hold('set_quantity');
  const saving = screen.press(`set-${notebookId}`);
  await arrived;
  screen.type(`quantity-${notebookId}`, '5');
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
  const { purchase_code } = await fillCart(shop, { [notebookId]: 1 });
  const screen = await openShopPage(t, shop, { code: purchase_code, earlierCodes: [] });
  screen.choose('point-old-market');
  screen.type(`quantity-${notebookId}`, '01');
  await screen.press('checkout');
  assert.match(screen.part('view-title').textContent, /Check and pay/);
});

test('drawing the page again never touches the field that somebody is typing in', async (t) => {
  const shop = await openTestShop(t);
  const screen = await openShopPage(t, shop);
  async function typeWhileDrawing(id: string, tool: string, pressButton: () => Promise<void>) {
    const { release } = screen.hold(tool);
    const pressing = pressButton();
    screen.type(id, '1');
    const field = screen.part(id);
    release();
    await pressing;
    // Not assert.equal: when it fails, it would print the whole page.
    assert.ok(screen.part(id) === field, 'the same field');
    assert.ok(screen.document.activeElement === field, 'the focus stays');
    assert.equal(field.value, '1');
  }

  await screen.press('door-everything');
  await typeWhileDrawing(`quantity-${notebookId}`, 'set_quantity', () => screen.press(`set-${ebookId}`));
  await screen.press('to-landing');
  await screen.press('door-purchases');
  await typeWhileDrawing('earlier-code', 'get_order', async () => {
    screen.type('earlier-code', 'purchase_wrong');
    await screen.press('open');
  });
});

test('a late answer never brings back a purchase that the buyer has left', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await placePaidOrder(shop, { [notebookId]: 1 });
  for (const { arrivesAs, errors } of [
    { arrivesAs: 'an answer', errors: {} },
    { arrivesAs: 'a fault', errors: { get_order: { code: 'server_unavailable' } } },
  ]) {
    const screen = await openShopPage(t, shop, { code: purchase_code, earlierCodes: [] });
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
    assert.match(screen.part('view-title').textContent, /One shop for/);
    assert.equal(screen.part('announcements').textContent, '', 'nothing is read aloud about the old parcel');
    assert.equal(screen.part('code-panel').hidden, true);
    assert.deepEqual(screen.remembered(), { code: null, earlierCodes: [purchase_code] });
    await screen.press('to-cart');
    assert.match(screen.part('view-title').textContent, /Your cart is empty/, 'the new purchase has nothing in its cart yet');
  }
});

test('a late look at the parcel never undoes that the buyer has collected it', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await placePaidOrder(shop, { [notebookId]: 1, [ebookId]: 1 });
  const screen = await openShopPage(t, shop, { code: purchase_code, earlierCodes: [] });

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
  const { purchase_code } = await placePaidOrder(shop, { [notebookId]: 1, [ebookId]: 1 });
  const screen = await openShopPage(t, shop, { code: purchase_code, earlierCodes: [] });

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
  const { purchase_code: earlierCode } = await placePaidOrder(shop);
  const { errors, ...screen } = await openShopPage(t, shop, { code, earlierCodes: [earlierCode] }, { get_order: fault, get_cart: fault });
  assert.match(screen.text(), /The shop has a problem/);
  assert.deepEqual(screen.remembered(), { code, earlierCodes: [earlierCode] });
  delete errors.get_order;
  delete errors.get_cart;
  await screen.press('try-again');
  assert.match(screen.part('view-title').textContent, /Your cart/);

  // The same fault while the page is open: what was on screen stays.
  errors.set_quantity = errors.get_order = errors.get_cart = fault;
  await screen.press(`remove-${ebookId}`);
  assert.match(screen.text(), /The shop has a problem[^]*Your cart/);
  assert.deepEqual(screen.remembered(), { code, earlierCodes: [earlierCode] });
  delete errors.set_quantity;
  delete errors.get_order;
  delete errors.get_cart;
  await screen.press('try-again');
  assert.equal(screen.has('problem'), false);
  assert.ok(screen.text().includes(code));

  const wrong = await openShopPage(t, shop, { code: 'purchase_wrong', earlierCodes: [earlierCode] });
  assert.match(wrong.text(), /The purchase that was open here is closed: its code does not work any more\. No cart or order has this purchase code\. The code that does not work is in the field below\./);
  assert.deepEqual(wrong.remembered(), { code: null, earlierCodes: [earlierCode] });
  assert.equal(wrong.part('earlier-code').value, 'purchase_wrong', 'the code is in the field where it can be corrected');
});

test('when somebody else signs in, nothing of the purchase stays on the page', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code: code } = await fillCart(shop, { [ebookId]: 1 });
  const screen = await openShopPage(t, shop, { code, earlierCodes: [] });
  screen.errors.checkout = { code: 'user_changed', message: '' };
  await screen.press('checkout');
  assert.match(screen.text(), /Someone else signed in/);
  assert.ok(!screen.text().includes(code));
  assert.equal(screen.has('try-again'), false);
  assert.deepEqual(screen.remembered(), { code: null, earlierCodes: [] });
});

type LateAnswer = {
  /** The tool whose answer is late. */
  tool: string;
  /** Makes the purchase that is open. Without it, the buyer looks at the products and has no purchase. */
  makePurchase?: (shop: TestShop) => Promise<{ purchase_code: string }>;
  getReady?: (screen: ShopPage, shop: TestShop) => Promise<unknown>;
  ask: (screen: ShopPage) => Promise<void>;
};

const firstTime = 'time-2027-01-05T10:00:00+01:00';

async function loseConnection(screen: ShopPage, tool: string, button: string) {
  screen.errors[tool] = { code: 'server_not_connected' };
  await screen.press(button);
  delete screen.errors[tool];
}

async function typeEarlierCode(screen: ShopPage, code: string) {
  await screen.press('to-landing');
  await screen.press('door-purchases');
  screen.type('earlier-code', code);
}

/** Shows the list of a new account. What is open in the page is in it. */
async function signInToNewAccount(screen: ShopPage, shop: TestShop) {
  const { account_words } = await shop.call<{ account_words: string }>('create_account');
  await screen.press('to-landing');
  await screen.press('door-purchases');
  screen.type('words', account_words);
  await screen.press('sign-in');
}

/** Everything that asks the shop something, by a button or by itself. */
const lateAnswers: Record<string, LateAnswer> = {
  'the products': { tool: 'find_products', ask: (screen) => screen.press('to-products') },
  'the page of a product': { tool: 'get_product', ask: (screen) => screen.press(`details-${notebookId}`) },
  'the times of a service': { tool: 'find_times', ask: (screen) => screen.press(`times-${classId}`) },
  'a new cart': { tool: 'create_cart', ask: (screen) => screen.press(`set-${ebookId}`) },
  'adding a product': { tool: 'set_quantity', ask: (screen) => screen.press(`set-${ebookId}`) },
  'choosing a time': {
    tool: 'set_time',
    getReady: (screen) => screen.press(`times-${classId}`),
    ask: (screen) => screen.press(firstTime),
  },
  'changing a quantity': {
    tool: 'set_quantity',
    makePurchase: (shop) => fillCart(shop, { [notebookId]: 1 }),
    getReady: async (screen) => screen.type(`quantity-${notebookId}`, '2'),
    ask: (screen) => screen.press(`set-${notebookId}`),
  },
  'removing a product': { tool: 'set_quantity', makePurchase: fillCart, ask: (screen) => screen.press(`remove-${ebookId}`) },
  'a typed quantity that is saved at the checkout': {
    tool: 'set_quantity',
    makePurchase: (shop) => fillCart(shop, { [notebookId]: 1 }),
    getReady: async (screen) => screen.type(`quantity-${notebookId}`, '2'),
    ask: (screen) => screen.press('checkout'),
  },
  'checking out': { tool: 'checkout', makePurchase: fillCart, ask: (screen) => screen.press('checkout') },
  paying: { tool: 'pay_order', makePurchase: placeOrder, ask: (screen) => screen.press('pay') },
  'a declined payment': {
    tool: 'pay_order',
    makePurchase: placeOrder,
    // An agent has paid already. So the shop can also answer without a refusal.
    getReady: async (screen, shop) => shop.call('pay_order', paymentFor(await shop.call<OrderResult>('get_order', { purchase_code: screen.remembered().code }))),
    ask: (screen) => screen.press('pay-declined'),
  },
  'opening an earlier order': {
    tool: 'get_order',
    getReady: async (screen, shop) => typeEarlierCode(screen, (await placePaidOrder(shop)).purchase_code),
    ask: (screen) => screen.press('open'),
  },
  'opening an earlier cart': {
    tool: 'get_cart',
    getReady: async (screen, shop) => typeEarlierCode(screen, (await fillCart(shop)).purchase_code),
    ask: (screen) => screen.press('open'),
  },
  'tracking an order': {
    tool: 'track_order',
    async getReady(screen, shop) {
      const { payment_id } = await placePaidOrder(shop);
      await trackInPage(screen, payment_id); // so an order is on screen already
    },
    ask: (screen) => screen.press('track'),
  },
  'getting the first words': {
    tool: 'create_account',
    async getReady(screen) {
      await screen.press('to-landing');
      await screen.press('door-purchases');
    },
    ask: (screen) => screen.press('get-words'),
  },
  'saving the purchase in a new account': {
    tool: 'save_purchase',
    makePurchase: placePaidOrder,
    ask: (screen) => screen.press('get-words'),
  },
  'signing in': {
    tool: 'get_purchases',
    async getReady(screen, shop) {
      await signInToNewAccount(screen, shop);
      const { words } = screen.browser.account();
      await screen.press('sign-out');
      screen.type('words', words);
    },
    ask: (screen) => screen.press('sign-in'),
  },
  'the list of the account': {
    tool: 'get_purchases',
    makePurchase: fillCart,
    async getReady(screen, shop) {
      await signInToNewAccount(screen, shop);
      await screen.press('to-landing');
    },
    ask: (screen) => screen.press('door-purchases'),
  },
  'a new cart in the account': {
    tool: 'create_cart',
    async getReady(screen, shop) {
      await signInToNewAccount(screen, shop);
      await screen.press('to-landing');
      await screen.press('door-digital');
    },
    ask: (screen) => screen.press(`set-${ebookId}`),
  },
  'getting new words': { tool: 'create_account', makePurchase: fillCart, getReady: signInToNewAccount, ask: (screen) => screen.press('get-new-words') },
  'replacing the words': {
    tool: 'replace_words',
    makePurchase: fillCart,
    async getReady(screen, shop) {
      await signInToNewAccount(screen, shop);
      await screen.press('get-new-words');
    },
    ask: (screen) => screen.press('words-saved'),
  },
  'getting a new code for a purchase': {
    tool: 'replace_code',
    async getReady(screen, shop) {
      const { account_words } = await shop.call<{ account_words: string }>('create_account');
      await placePaidOrder(shop, undefined, account_words);
      await screen.press('to-landing');
      await screen.press('door-purchases');
      screen.type('words', account_words);
      await screen.press('sign-in');
      await screen.press(`new-code-${screen.state().list[0].purchase_code}`); // which only warns
    },
    ask: (screen) => screen.press(`new-code-${screen.state().list[0].purchase_code}`),
  },
  'reading a file': { tool: 'get_file', makePurchase: placePaidOrder, ask: (screen) => screen.press(`read-${ebookId}`) },
  'collecting a parcel': {
    tool: 'collect_parcel',
    async makePurchase(shop) {
      const order = await placePaidOrder(shop, { [notebookId]: 1 });
      await letTimePass(shop, 61);
      return order;
    },
    ask: (screen) => screen.press('collect'),
  },
  'the page that looks at the parcel by itself': {
    tool: 'get_order',
    makePurchase: (shop) => placePaidOrder(shop, { [notebookId]: 1 }),
    ask: (screen) => screen.letTimePass(61),
  },
  'checking the parcel': {
    tool: 'get_order',
    makePurchase: (shop) => placePaidOrder(shop, { [notebookId]: 1, [ebookId]: 1 }),
    async getReady(screen) {
      const { arrived } = screen.hold('get_order');
      await screen.letTimePass(61); // the page asks by itself, and gets no answer
      await arrived;
      await screen.press(`read-${ebookId}`); // draws the page again, which now offers to check
    },
    ask: (screen) => screen.press('check-parcel'),
  },
  'trying again': {
    tool: 'get_cart',
    makePurchase: fillCart,
    getReady: (screen) => loseConnection(screen, 'checkout', 'checkout'),
    ask: (screen) => screen.press('try-again'),
  },
  'trying again while choosing a time': {
    tool: 'find_times',
    async getReady(screen) {
      await screen.press(`times-${classId}`);
      await loseConnection(screen, 'set_time', firstTime);
    },
    ask: (screen) => screen.press('try-again'),
  },
};

/** How the late answer can end. Without an error, the shop did what was asked. */
const lateEndings: Record<string, object | undefined> = {
  'an answer': undefined,
  'a refusal': toolError('This is not possible.', 'Call another tool.'),
  'a fault': { code: 'server_unavailable' },
  'a lost connection': { code: 'server_not_connected' },
};

function assertNothingLeft(screen: ShopPage, when: string): void {
  assert.match(screen.text(), /^\s*Online Shop\s+Someone else signed in\s+Reload this page to continue\.\s*$/, when);
  assert.equal(screen.part('announcements').textContent, 'Someone else signed in. Reload this page to continue.', when);
  assert.deepEqual(screen.remembered(), { code: null, earlierCodes: [] }, when);
  assert.doesNotMatch(screen.browser.text(), /purchase_|[a-z]+ [a-z]+/, `${when}, in the browser`);
  assert.doesNotMatch(JSON.stringify(screen.state()), /purchase_[0-9a-f]{32}/, `${when}, in the page`);
  const { view, purchase, productId, product, times, tracked, typed, message, account, list, listProblem } = screen.state();
  const emptyPurchase = { code: null, isStarted: false, cart: null, order: null, pickupPointId: null, files: {}, parcelReadyAt: null };
  assert.deepEqual(
    { view, purchase, productId, product, times, tracked, typed, message, account, list, listProblem },
    { view: 'waiting', purchase: emptyPurchase, productId: null, product: null, times: null, tracked: null, typed: {}, message: null, account: null, list: null, listProblem: null },
    when,
  );
}

/** Opens a page where two answers are on their way: an older one for the products, and this one. */
async function waitForTwoAnswers(t: TestContext, shop: TestShop, { tool, makePurchase, getReady, ask }: LateAnswer) {
  const screen = await openShopPage(t, shop);
  await screen.press('door-everything');
  const products = screen.hold('find_products');
  await screen.press('to-products');
  await products.arrived;
  products.letThrough();
  if (makePurchase) {
    await typeEarlierCode(screen, (await makePurchase(shop)).purchase_code);
    await screen.press('open');
  }
  await getReady?.(screen, shop);
  const late = screen.hold(tool);
  const asking = ask(screen);
  await late.arrived;
  return { screen, products, late, asking };
}

for (const [name, lateAnswer] of Object.entries(lateAnswers)) {
  test(`after somebody else signed in, nothing comes back with a late answer: ${name}`, async (t) => {
    const shop = await openTestShop(t);
    const { tool } = lateAnswer;
    const endLate = Object.entries(lateEndings).map(async ([ending, error]) => {
      const { screen, products, late, asking } = await waitForTwoAnswers(t, shop, lateAnswer);
      screen.errorsAfterHold.find_products = { code: 'user_changed' };
      products.release();
      await sleep(100);
      assertNothingLeft(screen, `before ${ending}`);

      delete screen.errorsAfterHold.find_products;
      if (error) screen.errorsAfterHold[tool] = error;
      late.release();
      await asking;
      await sleep(100);
      assertNothingLeft(screen, `after ${ending}`);
      await screen.letTimePass(11); // by then the page says of whatever still waits that it takes long
      assertNothingLeft(screen, `long after ${ending}`);
    });
    const endJustBefore = async () => {
      const { screen, products, late, asking } = await waitForTwoAnswers(t, shop, lateAnswer);
      screen.errorsAfterHold.find_products = { code: 'user_changed' };
      late.release();
      products.release();
      await asking;
      await sleep(100);
      assertNothingLeft(screen, 'after an answer that came just before');
    };
    await Promise.all([...endLate, endJustBefore()]);
  });
}

test('after somebody else signed in, the purchase goes too when the shop never answered this page', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop);
  const unavailable = { code: 'server_unavailable' };
  const screen = await openShopPage(t, shop, { code: purchase_code, earlierCodes: [] }, { find_products: unavailable, get_order: unavailable });
  screen.errors.find_products = { code: 'user_changed' };
  await screen.press('try-again');
  await sleep(100);
  assertNothingLeft(screen, 'after trying again');
});

test('after somebody else signed in, a read that waits to try again asks the shop nothing more', async (t) => {
  const shop = await openTestShop(t);
  const { screen, products, late, asking } = await waitForTwoAnswers(t, shop, lateAnswers['opening an earlier order']!);
  screen.errorsAfterHold.get_order = { code: 'server_unavailable', retryable: true, retryAfterMs: 1000 };
  late.release();
  await sleep(100); // the page now waits a second to try again
  const callsBefore = screen.calls.length;
  screen.errorsAfterHold.find_products = { code: 'user_changed' };
  products.release();
  await asking;
  assertNothingLeft(screen, 'before the second try');

  await screen.letTimePass(2);
  await sleep(100);
  assert.deepEqual(screen.calls.slice(callsBefore), []);
  assertNothingLeft(screen, 'after the second try');
});

test('the late answers above cover every tool that the page calls', () => {
  const called = [...page.matchAll(/\b(?:read|change)\('(\w+)'/g)].map((call) => call[1]);
  assert.deepEqual([...new Set(Object.values(lateAnswers).map(({ tool }) => tool))].sort(), [...new Set(called)].sort());
});

test('a cart without an order opens, also when the Claude app does not pass on why the order was refused', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code: code } = await fillCart(shop, { [ebookId]: 1 });
  const screen = await openShopPage(t, shop, { code, earlierCodes: [] }, { get_order: { code: 'tool_error', message: 'Refused' } });
  assert.match(screen.part('view-title').textContent, /Your cart/);
  assert.equal(screen.has('problem'), false);
});

test('the code stays when an agent pays while the page opens the purchase', async (t) => {
  const shop = await openTestShop(t);
  const order = await placeOrder(shop, { [ebookId]: 1 });
  const remembered = { code: order.purchase_code, earlierCodes: [] };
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
  const { errors, ...screen } = await openShopPage(t, shop, { code, earlierCodes: [] });
  await screen.press('to-products');
  await screen.press(`times-${classId}`);
  errors.set_time = { code: 'server_not_connected' };
  await screen.press('time-2027-01-05T10:00:00+01:00');
  assert.match(screen.text(), /The shop is not connected/);

  errors.find_times = toolError('The shop does not have this product.', 'Call find_products with an area_id to find the product_id of a product.');
  await screen.press('try-again');
  assert.match(screen.part('view-title').textContent, /Products/);
  assert.equal(screen.has('problem'), false);
  assert.deepEqual(screen.remembered(), { code, earlierCodes: [] });
  assert.ok(screen.text().includes(code));
});

test('a refused checkout keeps the pickup point that the buyer chose last', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code: code } = await fillCart(shop, { [mugId]: 1 });
  const screen = await openShopPage(t, shop, { code, earlierCodes: [] });
  screen.choose('point-old-market');
  await screen.press('checkout');
  await screen.press('change-cart');

  screen.choose('point-north-station');
  await shop.db.query('UPDATE products SET stock = 0 WHERE id = $1', [mugId]);
  await screen.press('checkout');
  assert.match(screen.part('view-title').textContent, /Your cart/);
  assert.equal(screen.part('point-north-station').checked, true);
  await shop.db.query('UPDATE products SET stock = 1 WHERE id = $1', [mugId]);
  await screen.press('checkout');
  assert.equal((await shop.call<OrderResult>('get_order', { purchase_code: code })).pickup_point?.pickup_point_id, 'north-station');

  // A buyer who comes back has chosen nothing on this page yet, and finds the choice of the last checkout.
  const later = await openShopPage(t, shop, { code, earlierCodes: [] });
  await later.press('change-cart');
  assert.equal(later.part('point-north-station').checked, true);
});

test('typing during a checkout does not change the quantities that were there at the press', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code: code } = await fillCart(shop, { [mugId]: 1, [notebookId]: 1 });
  await shop.db.query('UPDATE products SET stock = 9 WHERE id = $1', [mugId]);
  const screen = await openShopPage(t, shop, { code, earlierCodes: [] });
  screen.type(`quantity-${mugId}`, '3');
  screen.type(`quantity-${notebookId}`, '4');
  const { release } = screen.hold('set_quantity');
  const checkingOut = screen.press('checkout');
  // The cart is sorted by name, so the mug is saved first and the notebook waits.
  screen.type(`quantity-${notebookId}`, '');
  release();
  await checkingOut;
  const { items } = await shop.call<CartResult>('get_cart', { purchase_code: code });
  assert.deepEqual(items.map((item) => [item.product_id, item.quantity]), [[mugId, 3], [notebookId, 4]]);
});

test('trying a declined payment shows the order when an agent has already paid it', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code: code } = await fillCart(shop, { [ebookId]: 1 });
  const screen = await openShopPage(t, shop, { code, earlierCodes: [] });
  await screen.press('checkout');
  await shop.call('pay_order', paymentFor(await shop.call<OrderResult>('get_order', { purchase_code: code })));
  await screen.press('pay-declined');
  assert.match(screen.part('view-title').textContent, /Your order is paid/);
});

test('at the end of the countdown the page asks once, and waits for the answer', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code: code } = await placePaidOrder(shop, { [notebookId]: 1 });
  const screen = await openShopPage(t, shop, { code, earlierCodes: [] });
  const countRequests = () => screen.calls.filter(({ tool }) => tool === 'get_order').length;
  const before = countRequests();
  const { arrived, release } = screen.hold('get_order');
  await screen.letTimePass(61);
  for (let second = 0; second < 3; second++) await screen.letTimePass(1);
  assert.equal(countRequests(), before + 1);
  await arrived;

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
  const { errors, ...screen } = await openShopPage(t, shop, { code, earlierCodes: [] });
  errors.find_products = { code: 'user_changed' };
  await screen.press('to-products');
  await sleep(100); // no button waits for this answer
  assert.match(screen.text(), /Someone else signed in/);
  assert.ok(!screen.text().includes(code));
  assert.deepEqual(screen.remembered(), { code: null, earlierCodes: [] });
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
  const screen = await openPage(page, callNewerShop, { code, earlierCodes: [] });
  assert.match(screen.text(), /Waiting for print/);
  assertForPeople(screen.text());
});
