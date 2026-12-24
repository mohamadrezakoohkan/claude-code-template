// The account in the page: nobody is locked out, nothing comes back after signing out, and buying never depends on it.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { Browser, type CallTool, openPage } from './page-without-browser.ts';
import { assertForPeople, fault, openShopPage, page, openStandIn, type ShopPage, toolError, useMcp } from './shop-page.ts';
import {
  type CartResult,
  countRows,
  ebookId,
  fillCart,
  letTimePass,
  mugId,
  notebookId,
  openTestShop,
  paymentFor,
  placeOrder,
  placePaidOrder,
  type PurchasesResult,
  type TestShop,
} from './test-shop.ts';

const signedOutByItself = /This browser is signed out: its words do not open an account any more\. Sign in with your newest words\./;
const accountFails = /The account does not work right now\. Wait a moment, then try again\. You can buy without it\./;

/** Makes an account in the shop, with these purchases in it, and returns its words. */
async function createAccount(shop: TestShop, ...codes: string[]): Promise<string> {
  const { account_words } = await shop.call<{ account_words: string }>('create_account');
  for (const purchase_code of codes) await shop.call('save_purchase', { account_words, purchase_code });
  return account_words;
}

async function codesIn(shop: TestShop, account_words: string): Promise<string[]> {
  const { purchases } = await shop.call<PurchasesResult>('get_purchases', { account_words });
  return purchases.map((purchase) => purchase.purchase_code).sort();
}

type Screen = Omit<ShopPage, 'errors' | 'before'>;

/** Opens a page with a purchase that is open, or without one. */
function openWith(t: TestContext, shop: TestShop, code: string | null = null) {
  return openShopPage(t, shop, new Browser({ code, earlierCodes: [] }));
}

/** Goes to "Your purchases", and waits until its list is as it is now. */
async function showPurchases(screen: Screen) {
  if (screen.has('your-purchases')) await screen.press('your-purchases');
  else {
    await screen.press(screen.has('new-purchase') ? 'new-purchase' : 'to-landing');
    await screen.press('door-purchases');
  }
  await waitForList(screen);
}

/** The page shows the list that it has at once, and then again as it is now. No button waits for that. */
async function waitForList(screen: Screen) {
  await waitUntil(screen, ({ listRead }) => listRead === null);
}

async function waitUntil(screen: Screen, isDone: (state: any) => boolean) {
  const deadline = Date.now() + 5000;
  while (!isDone(screen.state())) {
    if (Date.now() > deadline) throw new Error(`The page is not done:\n${screen.text()}`);
    await sleep(5);
  }
}

async function openByCode(screen: Screen, code: string) {
  await showPurchases(screen);
  screen.type('earlier-code', code);
  await screen.press('open');
}

/** Signs in with these words, as somebody types them. */
async function signIn(screen: Screen, words: string) {
  await showPurchases(screen);
  screen.type('words', words);
  await screen.press('sign-in');
  assert.match(screen.part('signed-in').textContent, /You are signed in, also after you close this page/);
}

/** Waits until every tab has heard what another one changed, has asked Claude whose tab it is, and is done with it. */
async function hearOtherTabs(...tabs: Screen[]) {
  await sleep(20);
  for (const tab of tabs) {
    await tab.settle();
    // Every read counts, not only the newest one: the tab looks at the account again after each of them.
    await waitUntil(tab, () => tab.calls.every(({ tool, isAnswered }) => tool !== 'find_products' || isAnswered));
    await waitForList(tab);
  }
}

function wordsOn(screen: Screen): string {
  return screen.part('account-words').textContent.match(/[a-z]+/g)!.join(' ');
}

function titleOf(screen: Screen): string {
  return screen.part('view-title').textContent;
}

/** While the words are on screen, the purchase code is not: a buyer could save the wrong one of the two. */
function assertOneSecret(screen: Screen) {
  assert.equal(screen.has('account-words'), true);
  assert.equal(screen.part('code-panel').hidden, true);
  assert.doesNotMatch(screen.text(), /purchase_/);
}

function assertForgotten(screen: Screen, secrets: string[], when: string) {
  const known = { screen: screen.text(), page: JSON.stringify(screen.state()), browser: screen.browser.text() };
  for (const [place, text] of Object.entries(known)) {
    for (const secret of secrets) assert.ok(!text.includes(secret), `${when}, in the ${place}`);
  }
}

/** Nothing on the screen, in the page or in the browser tells what is in the account, or opens it. */
function assertSignedOut(screen: Screen, words: string, codes: string[], when: string) {
  assertForgotten(screen, [words, ...codes], when);
  assert.equal(screen.state().account, null, when);
  assert.equal(screen.browser.account(), null, when);
}

test('the first words are shown once they open every purchase of the browser, and again after a reload until the buyer chose', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code: code } = await placePaidOrder(shop);
  const { purchase_code: earlierCode } = await fillCart(shop, { [notebookId]: 2 });
  const captions = {
    'words-saved': /Your eight words open this purchase too\./,
    'no-words': /Save this: it opens this purchase again\. Without an account it cannot be recovered\./, // nobody has the words
  };
  for (const [choice, caption] of Object.entries(captions)) {
    const screen = await openShopPage(t, shop, new Browser({ code, earlierCodes: [earlierCode] }));
    assert.match(screen.text(), /Eight words open all your purchases, so you need no codes\./);
    const lastSave = screen.hold('save_purchase');
    const getting = screen.press('get-words');
    await lastSave.arrived;
    assert.equal(screen.has('account-words'), false, 'not before the shop has said that the purchases are in the account');
    assert.equal(screen.browser.account(), null);
    lastSave.release();
    await getting;

    const words = wordsOn(screen);
    assert.match(words, /^([a-z]+ ){7}[a-z]+$/);
    assert.match(screen.text(), /Write these words down, in this order\./);
    assertOneSecret(screen);
    assert.deepEqual(await codesIn(shop, words), [code, earlierCode].sort());

    const reopened = await openShopPage(t, shop, screen.browser);
    assert.equal(wordsOn(reopened), words);
    assertOneSecret(reopened);
    await reopened.press(choice);
    assert.match(titleOf(reopened), /Your order is paid/, 'the buyer goes on where they were');
    assert.match(reopened.part('code-panel').textContent, caption);
    assert.ok(reopened.part('code-panel').textContent.includes(code));
    assert.match(reopened.text(), /This order is in your purchases\.[^]*This one stays in your purchases\./);
    assert.doesNotMatch(reopened.text(), /Get eight words|Save the code/);

    const later = await openShopPage(t, shop, screen.browser);
    assert.match(titleOf(later), /Your order is paid/, 'nobody sees these words again');
    assert.match(later.part('code-panel').textContent, caption, 'also after a reload');
    await later.press('your-purchases');
    assert.match(later.text(), /Notebook, 2 pieces\s+€13\.00\s+Not paid yet\s+Open[^]*E-book\s+€4\.90\s+Paid\s+\w+day \d/);
    assertForPeople(later.text());
  }
});

test('leaving the words while the shop cannot be reached leads to the card that says why, and "Try again" to the purchase', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code: code } = await placePaidOrder(shop);
  for (const choice of ['words-saved', 'no-words']) {
    const screen = await openShopPage(t, shop, new Browser({ code, earlierCodes: [] }));
    await screen.press('get-words');
    const reasons = ['find_products', 'get_order', 'get_cart', 'get_purchases'].map((tool) => [tool, { code: 'server_not_connected' }]);
    const reopened = await openShopPage(t, shop, screen.browser, Object.fromEntries(reasons));
    assert.equal(wordsOn(reopened), wordsOn(screen));
    assert.match(reopened.part('problem').textContent, /The shop is not connected/);
    await reopened.press(choice); // the page does not know yet what the purchase holds, so it has nothing else to show
    assert.equal(reopened.has('account-words'), false);
    assert.equal(reopened.document.activeElement.id, 'problem-title');
    for (const tool of Object.keys(reopened.errors)) delete reopened.errors[tool];
    await reopened.press('try-again');
    assert.match(titleOf(reopened), /Your order is paid/);
    assert.equal(reopened.has('problem'), false);
  }
});

test('without an answer of the shop there are no first words, and pressing again gives them', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await placePaidOrder(shop);
  const { errors, ...screen } = await openWith(t, shop, purchase_code);
  for (const tool of ['create_account', 'save_purchase']) {
    for (const error of [fault, { code: 'server_unavailable' }, { code: 'bad_request' }]) {
      errors[tool] = error;
      await screen.press('get-words');
      assert.match(screen.text(), accountFails);
      assert.doesNotMatch(screen.text(), /looked again/);
      assert.equal(screen.has('account-words'), false);
      assert.equal(screen.browser.account(), null);
      delete errors[tool];
    }
  }
  await screen.press('get-words');
  assert.deepEqual(await codesIn(shop, wordsOn(screen)), [purchase_code]);
});

test('new words wait until the buyer has them, and the old ones work until then', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop);
  const oldWords = await createAccount(shop, purchase_code);
  const screen = await openWith(t, shop);
  await signIn(screen, oldWords);

  await screen.press('get-new-words');
  const unused = wordsOn(screen);
  assert.match(screen.text(), /Your old words work until you press the button\. After that only these do\. A purchase code that somebody already has keeps working\. Your purchases show where you can get a new one\./);
  const reopened = await openShopPage(t, shop, screen.browser);
  assert.equal(wordsOn(reopened), unused, 'they come back after a reload');
  await reopened.press('no-words');
  assert.ok(!screen.browser.text().includes(unused));
  assert.deepEqual(await codesIn(shop, oldWords), [purchase_code]);

  await reopened.press('get-new-words');
  const newWords = wordsOn(reopened);
  assert.notEqual(newWords, unused);
  await reopened.press('words-saved');
  assert.match(titleOf(reopened), /Your purchases/);
  assert.match(reopened.part('purchases').textContent, /E-book/);
  assert.ok(!screen.browser.text().includes(oldWords));
  assert.deepEqual(await codesIn(shop, newWords), [purchase_code]);
  assert.match(await shop.callAndFail('get_purchases', { account_words: oldWords }), /do not open an account/);
});

test('when the answer to replacing the words gets lost, both sets stay in the browser until pressing again succeeds', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop);
  const oldWords = await createAccount(shop, purchase_code);
  const screen = await openWith(t, shop);
  await signIn(screen, oldWords);
  await screen.press('get-new-words');
  const newWords = wordsOn(screen);
  const { arrived, release } = screen.hold('replace_words');
  screen.errorsAfterHold.replace_words = { code: 'server_unavailable' };
  const saving = screen.press('words-saved');
  await arrived;
  release();
  await saving;
  assert.match(screen.text(), accountFails);
  assert.match(await shop.callAndFail('get_purchases', { account_words: oldWords }), /do not open/, 'the shop did it');
  screen.errors.replace_words = { code: 'approval_required' };
  await screen.press('words-saved');
  assert.match(screen.text(), /this time it was not allowed/);
  assert.equal(screen.has('no-words'), false, 'the try before may have worked');

  // Buying goes on meanwhile. The old words fail there, but the new ones are not thrown away for that.
  const later = await openShopPage(t, shop, screen.browser);
  assert.equal(wordsOn(later), newWords);
  assert.equal(later.has('no-words'), false, 'the old words may be gone, so nobody can keep them');
  await later.press('to-products');
  await later.press(`set-${ebookId}`);
  assert.match(later.part('code-panel').textContent, /Save this/);
  assert.doesNotMatch(later.text(), signedOutByItself);
  const { words, wordsToSave } = screen.browser.account();
  assert.deepEqual([words, wordsToSave], [oldWords, newWords]);

  const { code } = later.remembered();
  await showPurchases(later);
  assert.equal(wordsOn(later), newWords, 'the buyer finishes this before anything else');
  await later.press('words-saved');
  assert.equal(screen.browser.account().words, newWords);
  await showPurchases(later);
  assert.deepEqual(await codesIn(shop, newWords), [purchase_code, code].sort(), 'what was bought meanwhile joined');
});

test('a refusal of the new words changes nothing, and the old ones can stay', async (t) => {
  const shop = await openTestShop(t);
  const oldWords = await createAccount(shop, (await fillCart(shop)).purchase_code);
  const { errors, ...screen } = await openWith(t, shop);
  await signIn(screen, oldWords);
  await screen.press('get-new-words');
  errors.replace_words = { code: 'approval_required' };
  await screen.press('words-saved');
  assert.equal(screen.has('no-words'), true, 'nothing was sent');
  errors.replace_words = toolError('This is refused.', 'Call another tool.');
  await screen.press('words-saved');
  assert.match(screen.text(), /This is refused\./);
  await screen.press('no-words');
  assert.equal(screen.browser.account().words, oldWords);
  assert.match(screen.part('purchases').textContent, /E-book/);
});

test('signing in: the shop reads what was typed, and what is in the browser joins and stays open', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code: earlier } = await placePaidOrder(shop);
  const { purchase_code: open } = await fillCart(shop, { [notebookId]: 1 });
  const words = await createAccount(shop, earlier);
  const screen = await openShopPage(t, shop, new Browser({ code: open, earlierCodes: ['purchase_unknown'] }));
  await showPurchases(screen);
  assert.match(screen.text(), /2 purchases of this browser join your account\./);

  screen.type('words', ' ');
  await screen.pressEnter('words');
  assert.match(screen.text(), /Type all eight words\./);
  assert.equal(screen.calls.filter(({ tool }) => tool === 'get_purchases').length, 0);
  for (const wrong of [words.split(' ').reverse().join(' '), 'one two three', `${words} more`]) {
    screen.type('words', wrong);
    await screen.press('sign-in');
    assert.match(screen.text(), /These words do not open an account\./);
    assertForPeople(screen.text());
    assert.equal(screen.part('words').value, wrong, 'the buyer can correct them');
    assert.equal(screen.browser.account(), null);
  }

  screen.type('words', words.split(' ').map((word, index) => `${index + 1}. ${word.toUpperCase()},`).join('\n'));
  await screen.pressEnter('words');
  assert.equal(screen.document.activeElement.id, 'signed-in');
  assert.deepEqual(await codesIn(shop, words), [earlier, open].sort());
  assert.equal(screen.state().purchase.code, open, 'it stays open');
  assert.deepEqual(screen.state().typed, {}, 'the page keeps nothing that was typed');
  await screen.press('to-cart');
  assert.match(screen.text(), /Your eight words open this purchase too\.[^]*Your cart[^]*Notebook/);
});

test('what is bought while signed in is in the account from the start, and a purchase opened by its code joins', async (t) => {
  const shop = await openTestShop(t);
  const words = await createAccount(shop);
  const screen = await openWith(t, shop);
  await signIn(screen, words);
  assert.match(screen.text(), /Nothing here yet\. What you buy now comes here by itself\./);
  await screen.press('to-products');
  await screen.press(`set-${ebookId}`);
  const { code } = screen.remembered();
  assert.deepEqual(await codesIn(shop, words), [code]);
  assert.match(screen.part('code-panel').textContent, /Your eight words open this purchase too\./);
  await screen.press('go-to-cart');
  await screen.press('checkout');
  await screen.press('pay');
  await screen.press('your-purchases');
  assert.equal(screen.part('earlier-code').value, '', 'it is in the list, so nobody has to open it by its code');

  const { purchase_code: given } = await placePaidOrder(shop, { [notebookId]: 1 });
  assert.match(screen.text(), /Open one purchase[^]*It joins this list\./);
  screen.type('earlier-code', given);
  const joining = screen.hold('save_purchase');
  await screen.press('open');
  assert.match(screen.text(), /Save this: it opens this purchase again\.[^]*Your order is paid/, 'it is open before it has joined');
  await joining.arrived;
  joining.letThrough();
  joining.release();
  await waitForList(screen);
  assert.match(screen.text(), /Your eight words open this purchase too\.[^]*Your order is paid/);
  await screen.press('your-purchases');
  assert.deepEqual(await codesIn(shop, words), [code, given].sort());
  await screen.press(`open-${code}`);
  assert.match(screen.text(), /Your order is paid[^]*E-book/);
});

test('when the words were replaced elsewhere, only the words go: buying goes on, and the open purchase stays', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code: open } = await fillCart(shop, { [notebookId]: 1 });
  const { purchase_code: paid } = await placePaidOrder(shop);
  const words = await createAccount(shop);
  const cart = await openWith(t, shop, open);
  const [order, newCart, refusedCart] = [await openWith(t, shop), await openWith(t, shop), await openWith(t, shop)];
  for (const screen of [cart, order, newCart, refusedCart]) await signIn(screen, words);
  await openByCode(order, paid);
  await waitForList(order);
  await order.press('your-purchases');
  await order.press(`open-${paid}`);
  await newCart.press('to-landing');
  await shop.call('replace_words', { old_words: words, new_words: await createAccount(shop) });

  // A cart that is there already does not need the words, not even to add something and pay.
  await cart.press('to-products');
  await cart.press(`set-${ebookId}`);
  assert.equal(cart.state().purchase.code, open);
  assert.equal((await shop.call<CartResult>('get_cart', { purchase_code: open })).items.length, 2);
  await showPurchases(cart);
  assert.match(cart.text(), signedOutByItself);
  assert.match(cart.part('announcements').textContent, signedOutByItself);
  assert.equal(cart.has('sign-in'), true);
  assert.equal(cart.remembered().code, open);
  assert.match(cart.part('code-panel').textContent, /Save this: it opens this purchase again\./, 'now the code is what counts');

  // A new cart is made without the account.
  await newCart.press('door-digital');
  await newCart.press(`set-${ebookId}`);
  assert.match(newCart.part('code-panel').textContent, /Save this/);
  assert.equal(newCart.browser.account().words, null);
  assert.equal((await shop.call<CartResult>('get_cart', { purchase_code: newCart.remembered().code })).items.length, 1);

  // Also when what comes right after it is refused. Then the buyer reads that first.
  await refusedCart.press('to-products');
  refusedCart.type(`quantity-${notebookId}`, '99');
  await refusedCart.press(`set-${notebookId}`);
  assert.match(refusedCart.text(), /has only 25 left/);
  assert.equal(refusedCart.browser.account().words, null);

  // The sign-in card says what happened, in every tab and after a reload, until the buyer signs in.
  for (const tab of [newCart, await openShopPage(t, shop, newCart.browser)]) {
    await showPurchases(tab);
    assert.match(tab.text(), new RegExp(`Sign in ${signedOutByItself.source} In the order you wrote them down`), 'before anything else');
  }
  // The list of a paid order says it too. The order itself stays in the browser, because the account may not be there.
  await showPurchases(order);
  assert.match(order.text(), signedOutByItself);
});

const inTheOtherTab: Record<string, { tool: string; view: string; getReady: (screen: ShopPage) => Promise<void>; ask: (screen: ShopPage) => Promise<void> }> = {
  'is paying': {
    tool: 'pay_order',
    view: 'landing',
    getReady: async (screen) => screen.press('checkout'),
    ask: (screen) => screen.press('pay'),
  },
  'waits for the list': { tool: 'get_purchases', view: 'purchases', getReady: async (screen) => screen.press('to-landing'), ask: (screen) => screen.press('door-purchases') },
  'gets new words': { tool: 'create_account', view: 'purchases', getReady: showPurchases, ask: (screen) => screen.press('get-new-words') },
  'opens a purchase of the list': { tool: 'get_cart', view: 'cart', getReady: showPurchases, ask: (screen) => screen.press(`open-${screen.remembered().code}`) },
  'makes a new cart': {
    tool: 'create_cart',
    view: 'products',
    async getReady(screen) {
      await screen.press('checkout');
      await screen.press('pay');
      await screen.press('new-purchase');
      await screen.press('door-digital');
    },
    ask: (screen) => screen.press(`set-${ebookId}`),
  },
};

for (const [name, { tool, view, getReady, ask }] of Object.entries(inTheOtherTab)) {
  test(`signing out while another tab ${name}: nothing of the account comes back in any tab`, async (t) => {
    const shop = await openTestShop(t);
    const { purchase_code } = await fillCart(shop);
    const words = await createAccount(shop, purchase_code, (await placePaidOrder(shop)).purchase_code);
    const busy = await openWith(t, shop, purchase_code);
    await signIn(busy, words);
    await busy.press('to-cart');
    const other = await openShopPage(t, shop, busy.browser);
    await getReady(busy);
    const { arrived, release } = busy.hold(tool);
    const asking = ask(busy);
    await arrived;

    await showPurchases(other);
    await other.press('sign-out');
    const codes = await codesIn(shop, words);
    assertSignedOut(other, words, codes, 'at once');
    assert.match(titleOf(other), /Your purchases/);
    await hearOtherTabs();
    release();
    await asking;
    await hearOtherTabs(busy, other);
    for (const [when, tab] of Object.entries({ 'in the busy tab': busy, 'in the other tab': other })) assertSignedOut(tab, words, await codesIn(shop, words), when);
    const { code } = busy.state().purchase;
    assert.equal(busy.state().view, view);
    assert.equal(code, null);
    // Its next press does not bring anything back either.
    if (busy.has('to-landing')) await busy.press('to-landing');
    assertSignedOut(busy, words, codes, 'later');
  });
}

test('signing out while another tab does several things at once: the browser forgets the purchase before the last one too', async (t) => {
  const shop = await openTestShop(t);
  await shop.db.query('UPDATE products SET stock = 9 WHERE id = $1', [mugId]);
  const { purchase_code } = await fillCart(shop, { [mugId]: 1, [notebookId]: 1 });
  const words = await createAccount(shop, purchase_code);
  const busy = await openWith(t, shop, purchase_code);
  await signIn(busy, words);
  await busy.press('to-cart');
  const other = await openShopPage(t, shop, busy.browser);
  busy.type(`quantity-${mugId}`, '2');
  busy.type(`quantity-${notebookId}`, '2');
  const first = busy.hold('set_quantity');
  const checkingOut = busy.press('checkout');
  await first.arrived;
  await showPurchases(other);
  await other.press('sign-out');

  const second = busy.hold('set_quantity');
  first.release();
  await second.arrived;
  assert.ok(!busy.browser.text().includes(purchase_code), 'also when this tab closes now');
  second.release();
  await checkingOut;
  assertSignedOut(busy, words, [purchase_code], 'at the end');
  assert.equal((await shop.call<CartResult>('get_cart', { purchase_code })).total_euro_cents, 2 * 1200 + 2 * 650, 'what the buyer asked for is done');
});

test('signing out never removes a purchase that is not known to be in the account', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code: own } = await fillCart(shop, { [notebookId]: 1 });
  const first = await openWith(t, shop);
  const second = await openShopPage(t, shop, first.browser);
  await signIn(first, await createAccount(shop, (await fillCart(shop)).purchase_code));
  await hearOtherTabs(second);

  // The purchase opens by its code all the same, but cannot join the account now.
  second.errors.save_purchase = { code: 'server_unavailable' };
  await showPurchases(second);
  second.type('earlier-code', own);
  await second.press('open');
  assert.match(second.text(), /Save this: it opens this purchase again\.[^]*Your cart[^]*Notebook/);

  await first.press('sign-out');
  await hearOtherTabs(second);
  assert.equal(second.state().account, null);
  assert.match(second.text(), /Your cart[^]*Notebook/);
  assert.equal(first.browser.remembered().code, own, 'also in the browser');
});

test('a tab counts what another tab did with the account: signing in, new words and signing out', async (t) => {
  const shop = await openTestShop(t);
  const words = await createAccount(shop);
  const [{ purchase_code: ofFirst }, { purchase_code: ofSecond }] = [await fillCart(shop), await fillCart(shop, { [notebookId]: 1 })];
  const first = await openWith(t, shop);
  const second = await openShopPage(t, shop, first.browser);
  await openByCode(second, ofSecond);
  await openByCode(first, ofFirst);

  await signIn(first, words); // which puts in what was opened in the second tab too
  await hearOtherTabs(second);
  assert.match(second.part('code-panel').textContent, /Your eight words open this purchase too/);
  await showPurchases(second);
  assert.match(second.part('purchases').textContent, /Notebook[^]*E-book/);
  assert.match(second.part('code-panel').textContent, /Your eight words open this purchase too/);
  assert.deepEqual(await codesIn(shop, words), [ofFirst, ofSecond].sort());

  await first.press('get-new-words');
  await hearOtherTabs(second);
  const newWords = wordsOn(first);
  assert.equal(wordsOn(second), newWords);
  await second.press('words-saved');
  await hearOtherTabs(first);
  assert.match(first.part('purchases').textContent, /Notebook[^]*E-book/);
  assert.deepEqual(await codesIn(shop, newWords), [ofFirst, ofSecond].sort());

  await second.press('sign-out');
  await hearOtherTabs(first);
  for (const tab of [first, second]) {
    assertSignedOut(tab, newWords, [ofFirst, ofSecond], 'after signing out');
    assert.equal(tab.has('sign-in'), true);
  }
});

test('two tabs that ask for words at the same moment show the same words', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop);
  const first = await openWith(t, shop, purchase_code);
  const second = await openShopPage(t, shop, first.browser);
  for (const button of ['get-words', 'get-new-words']) {
    const holds = [];
    for (const tab of [first, second]) {
      await showPurchases(tab);
      holds.push(tab.hold('create_account'));
    }
    const asking = [first.press(button), second.press(button)];
    await Promise.all(holds.map(({ arrived }) => arrived));
    for (const { letThrough } of holds) letThrough();
    holds[0]!.release();
    await asking[0];
    const words = wordsOn(first); // the buyer may write these down before the second tab has its answer
    holds[1]!.release();
    await asking[1];
    await hearOtherTabs(first, second);
    assert.deepEqual([wordsOn(first), wordsOn(second)], [words, words]);

    await first.press('words-saved');
    await hearOtherTabs(second);
    assert.match(titleOf(second), /Your purchases/, 'the other tab goes on too');
    assert.match(second.part('purchases').textContent, /E-book/);
    assert.deepEqual(await codesIn(shop, words), [purchase_code]);
  }
});

test('"I saved them" counts for the words on screen, also when another tab has other words by then', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop);
  const words = await createAccount(shop, purchase_code);
  const first = await openWith(t, shop);
  await signIn(first, words);
  await first.press('get-new-words');
  const seen = wordsOn(first);
  const second = await openShopPage(t, shop, first.browser);
  first.browser.isLate = true; // the first tab does not hear in time what the second one does
  await second.press('no-words');
  await second.press('get-new-words');
  assert.notEqual(wordsOn(second), seen);
  await first.press('words-saved');
  assert.deepEqual(await codesIn(shop, seen), [purchase_code]);
  const { words: kept, wordsToSave } = first.browser.account();
  assert.deepEqual([kept, wordsToSave], [seen, null], 'the browser never loses the words that work');
  assert.match(first.part('purchases').textContent, /E-book/);
});

test('"Keep my old words" does nothing once another tab has asked the shop to replace them', async (t) => {
  const shop = await openTestShop(t);
  const first = await openWith(t, shop);
  await signIn(first, await createAccount(shop, (await fillCart(shop)).purchase_code));
  await first.press('get-new-words');
  const second = await openShopPage(t, shop, first.browser);
  await hearOtherTabs(second);
  second.browser.isLate = true;
  const { arrived, release } = first.hold('replace_words');
  first.errorsAfterHold.replace_words = { code: 'server_unavailable' };
  const saving = first.press('words-saved');
  await arrived;
  const newWords = wordsOn(second);
  await second.press('no-words');
  assert.equal(wordsOn(second), newWords, 'they may be the only ones that work');
  release();
  await saving;
  assert.equal(second.browser.account().wordsToSave, newWords);
});

test('while nobody knows which words work, signing out first says to keep both', async (t) => {
  const shop = await openTestShop(t);
  for (const code of ['server_unavailable', 'server_not_connected']) {
    const { purchase_code } = await fillCart(shop);
    const words = await createAccount(shop, purchase_code);
    const { errors, ...screen } = await openWith(t, shop);
    await signIn(screen, words);
    await screen.press('get-new-words');
    assert.match(screen.text(), /Your old words work until you press the button\./);
    assert.equal(screen.has('sign-out'), false);
    errors.replace_words = { code };
    await screen.press('words-saved');
    assert.doesNotMatch(screen.text(), /Your old words work/, code);
    assert.equal(screen.has('no-words'), false, code);
    await screen.press('sign-out');
    assert.match(screen.text(), /The shop has not answered yet which words work, the old or the new ones\. Keep both: if one set shows nothing, use the other one\./);
    assert.match(screen.part('sign-out').textContent, /Sign out anyway/);
    await screen.press('copy-words');
    assert.doesNotMatch(screen.part('sign-out').textContent, /anyway/, 'another button, so the buyer reads it again');
    await screen.press('sign-out');
    await screen.press('sign-out');
    assertSignedOut(screen, words, [purchase_code], code);
  }
});

test('signing out says when nobody has the old words and the shop has not answered about the new ones', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop);
  const { errors, ...screen } = await openWith(t, shop, purchase_code);
  await showPurchases(screen);
  await screen.press('get-words');
  await screen.press('no-words');
  await screen.press('get-new-words');
  const newWords = wordsOn(screen);
  errors.replace_words = { code: 'server_not_connected' }; // so the shop never heard of it
  await screen.press('words-saved');
  assert.match(screen.text(), /The shop runs on the computer of its owner/);
  assert.doesNotMatch(screen.text(), /at the top of this page/, 'the purchase code is not shown beside the words');
  await screen.press('sign-out');
  assert.match(
    screen.text(),
    /Nobody wrote down the old words, and the shop has not answered yet whether the new ones work\. After you sign out, maybe only the purchase codes open these purchases\. Press "I saved them" again first\./,
  );
  assert.doesNotMatch(screen.text(), /Keep both/);
  assert.deepEqual(await codesIn(shop, newWords), [], 'the words on paper open nothing');
  await screen.press('sign-out');
  assert.equal(screen.browser.account(), null);
});

test('a late refusal of the old words does not forget the new ones', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop);
  const { before, ...screen } = await openWith(t, shop);
  await signIn(screen, await createAccount(shop, purchase_code));
  await screen.press('to-landing');
  let release = () => {};
  before.get_purchases = () => new Promise<void>((resolve) => (release = resolve));
  await screen.press('door-purchases');
  await sleep(20);
  delete before.get_purchases;
  await screen.press('get-new-words');
  const newWords = wordsOn(screen);
  await screen.press('words-saved');
  release();
  await waitForList(screen);
  await sleep(50);
  assert.equal(screen.browser.account().words, newWords);
  assert.doesNotMatch(screen.text(), signedOutByItself);
  assert.match(screen.part('purchases').textContent, /E-book/);
});

test('a buyer who refuses the question of Claude is not asked again at once, for a cart without the account', async (t) => {
  const shop = await openTestShop(t);
  const { errors, ...screen } = await openWith(t, shop);
  await signIn(screen, await createAccount(shop));
  await screen.press('to-products');
  errors.create_cart = { code: 'approval_required' };
  await screen.press(`set-${ebookId}`);
  assert.match(screen.text(), /this time it was not allowed/);
  assert.equal(screen.calls.filter(({ tool }) => tool === 'create_cart').length, 1);
});

/** A code or words, in what the browser keeps. */
const secrets = /purchase_|[a-z]+ [a-z]+/;
const onlySomebodyElse = /^\s*Online Shop\s+Someone else signed in\s+Reload this page to continue\.\s*$/;

for (const [name, isAnswer] of Object.entries({ 'an answer that comes late': true, 'a button that asks the shop nothing': false })) {
  test(`when somebody else signs in to Claude, every tab from before closes, and ${name} leaves nothing behind`, async (t) => {
    const shop = await openTestShop(t);
    for (const hearsLate of [false, true]) {
      for (const isInAccount of [false, true]) {
        const when = `${hearsLate ? 'before' : 'after'} the tab heard of it, ${isInAccount ? 'with' : 'without'} an account`;
        const { purchase_code } = isAnswer ? await fillCart(shop, { [ebookId]: 1, [notebookId]: 1 }) : await placePaidOrder(shop);
        const first = await openWith(t, shop);
        const old = await openShopPage(t, shop, first.browser);
        await openByCode(old, purchase_code);
        await hearOtherTabs(first);
        if (isInAccount) {
          await signIn(first, await createAccount(shop));
          await first.press('get-new-words');
          await hearOtherTabs(old);
        }
        const late = old.hold('set_quantity');
        if (isAnswer) void old.press(`remove-${ebookId}`);
        if (isAnswer) await late.arrived;
        assert.match(old.browser.text(), secrets);

        old.browser.isLate = hearsLate;
        old.errors.find_products = { code: 'user_changed' };
        first.errors.find_products = first.errors.replace_words = { code: 'user_changed' };
        await first.press(isInAccount ? 'words-saved' : 'door-everything');
        await waitUntil(first, ({ problem }) => problem !== null);
        assert.match(first.text(), onlySomebodyElse, when);
        assert.doesNotMatch(first.browser.text(), secrets, when);
        if (isAnswer) late.release();
        else if (hearsLate) await old.press('new-purchase');
        await sleep(50);

        // Once it hears of it, it asks Claude whose tab it is, and closes too. After that nothing comes back.
        if (hearsLate) old.browser.openTab().localStorage.setItem('works', 'again');
        old.browser.isLate = false;
        await waitUntil(old, ({ problem }) => problem !== null);
        assert.match(old.text(), onlySomebodyElse, when);
        await sleep(50);
        assert.ok(!JSON.stringify(old.state()).includes(purchase_code), when);
        assert.doesNotMatch(old.browser.text(), secrets, when);
      }
    }
  });
}

test('a tab of the person before never takes away what the next person has in this browser', async (t) => {
  const shop = await openTestShop(t);
  for (const hearsLate of [false, true]) {
    const old = await openWith(t, shop, (await fillCart(shop)).purchase_code);
    await signIn(old, await createAccount(shop));
    await old.press('to-landing');

    // Somebody else signed in to Claude, and no tab has heard of it yet.
    old.errors.find_products = { code: 'user_changed' };
    old.browser.isLate = hearsLate;
    const next = await openShopPage(t, shop, old.browser);
    await showPurchases(next);
    await next.press('sign-out');
    const words = await createAccount(shop);
    await signIn(next, words);
    await next.press('to-products');
    await next.press(`set-${notebookId}`);
    const { code } = next.remembered();
    old.browser.isLate = false;
    if (hearsLate) await old.press('door-digital');
    await waitUntil(old, ({ problem }) => problem !== null);
    assert.match(old.text(), onlySomebodyElse);
    assert.equal(old.browser.account().words, words);
    assert.equal(old.browser.remembered().code, code);

    // The tab of the next person heard of it too. It asked Claude, and goes on.
    await hearOtherTabs(next);
    await next.press(`set-${ebookId}`);
    assert.match(next.text(), /Your eight words open this purchase too/);
    const reloaded = await openShopPage(t, shop, old.browser);
    assert.match(reloaded.text(), /Your eight words open this purchase too\.[^]*Your cart[^]*E-book[^]*Notebook/);
  }
});

test('in a browser that keeps nothing, buying and the account work until the page closes, and the page says so', async (t) => {
  const shop = await openTestShop(t);
  const screen = await openShopPage(t, shop, new Browser({}, { keepsNothing: true }));
  await screen.press('door-digital');
  await screen.press(`set-${ebookId}`);
  await screen.press('go-to-cart');
  await screen.press('checkout');
  await screen.press('pay');
  const { code } = screen.state().purchase;
  await screen.press('get-words');
  const words = wordsOn(screen);
  await screen.press('words-saved');
  await screen.press('your-purchases');
  assert.match(screen.text(), /You are signed in until this page closes\. This browser does not remember it\./);
  assert.doesNotMatch(screen.text(), /also after you close this page/);
  assert.match(screen.part('purchases').textContent, /E-book/);
  await screen.press('sign-out');
  screen.type('words', words);
  await screen.press('sign-in');
  assert.match(screen.part('purchases').textContent, /E-book/);
  await screen.press('get-new-words');
  await screen.press('words-saved');
  assert.deepEqual(await codesIn(shop, screen.state().account.words), [code]);
});

test('a paid order also leads a buyer who has words to the sign-in, so that nobody gets a second set', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await placePaidOrder(shop);
  const words = await createAccount(shop);
  const screen = await openWith(t, shop, purchase_code);
  assert.match(screen.text(), /Get eight words\s+I have eight words/);
  await screen.press('have-words');
  assert.match(titleOf(screen), /Your purchases/);
  assert.match(screen.text(), /1 purchase of this browser joins your account\./);
  assert.equal(screen.part('earlier-code').value, purchase_code);
  screen.type('words', words);
  await screen.press('sign-in');
  assert.match(screen.part('purchases').textContent, /E-book/);
  assert.deepEqual(await codesIn(shop, words), [purchase_code]);
});

test('the sign-in says how many purchases of this browser join', async (t) => {
  const shop = await openTestShop(t);
  const screen = await openWith(t, shop);
  await showPurchases(screen);
  assert.doesNotMatch(screen.text(), /of this browser/);
  await openByCode(screen, (await fillCart(shop)).purchase_code);
  await showPurchases(screen);
  assert.match(screen.text(), /1 purchase of this browser joins your account\./);
  for (let count = 2; count <= 3; count += 1) await openByCode(screen, (await fillCart(shop)).purchase_code);
  await showPurchases(screen);
  assert.match(screen.text(), /3 purchases of this browser join your account\./);
});

test('the console never gets the words, not even when the Claude app puts them in an error', async (t) => {
  const shop = await openTestShop(t);
  const words = await createAccount(shop);
  const { errors, ...screen } = await openWith(t, shop);
  await signIn(screen, words);
  await screen.press('to-landing');
  const { mock } = t.mock.method(console, 'warn', () => {});
  errors.find_products = errors.get_purchases = { code: 'server_not_connected', message: 'No server', input: { account_words: words } };
  await screen.press('door-digital');
  await waitUntil(screen, () => mock.calls.length > 0);
  assert.ok(!JSON.stringify(mock.calls.map((call) => call.arguments)).includes(words));
  assert.deepEqual([...mock.calls[0]!.arguments].slice(1), ['server_not_connected', 'No server']);
});

test('nothing changes the words while a buyer types or reads them: no correction, no capitals, no translation', async (t) => {
  const shop = await openTestShop(t);
  const screen = await openWith(t, shop);
  await showPurchases(screen);
  const { autocorrect, autocapitalize, spellcheck, autocomplete } = Object.fromEntries(
    ['autocorrect', 'autocapitalize', 'spellcheck', 'autocomplete'].map((name) => [name, screen.part('words').getAttribute(name)]),
  );
  assert.deepEqual({ autocorrect, autocapitalize, spellcheck, autocomplete }, { autocorrect: 'off', autocapitalize: 'none', spellcheck: 'false', autocomplete: 'off' });
  await screen.press('get-words');
  assert.equal(screen.part('account-words').getAttribute('translate'), 'no');
});

test('with a shop from before accounts, buying and opening by code work, and the account says that it does not', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await placePaidOrder(shop);
  // What such a shop says is one text, or the Claude app says it in its own way.
  for (const unknownTool of [toolError('Tool create_account not found'), { code: 'upstream_error' }, { code: 'bad_request' }]) {
    const accountTools = ['create_account', 'save_purchase', 'get_purchases', 'replace_words'];
    const errors = Object.fromEntries(accountTools.map((tool) => [tool, unknownTool]));
    const screen = await openShopPage(t, shop, new Browser(), errors);
    await showPurchases(screen);
    await screen.press('get-words');
    assert.match(screen.text(), accountFails);
    screen.type('words', 'one two three four five six seven eight');
    await screen.press('sign-in');
    assert.match(screen.text(), accountFails);
    screen.type('earlier-code', purchase_code);
    await screen.press('open');
    assert.match(titleOf(screen), /Your order is paid/);

    // A browser that was signed in when the shop was newer.
    const newer = await openWith(t, shop);
    await signIn(newer, await createAccount(shop));
    const older = await openShopPage(t, shop, newer.browser, errors);
    older.before.create_cart = async () => {
      if (older.calls.at(-1)!.input.account_words) throw unknownTool;
    };
    await older.press('door-purchases');
    assert.match(older.text(), accountFails);
    await older.press('to-products');
    await older.press(`set-${ebookId}`);
    assert.match(older.text(), /Save this: it opens this purchase again/);
    assert.equal(older.browser.account().words, newer.browser.account().words, 'it may only be the shop that has a problem');
    await older.press('go-to-cart');
    await older.press('checkout');
    await older.press('pay');
    assert.match(titleOf(older), /Your order is paid/);
    assertForPeople(older.text());

    // Its purchase joins as soon as the account works.
    for (const tool of accountTools) delete older.errors[tool];
    await older.press('your-purchases');
    assert.match(older.part('purchases').textContent, /E-book/);
  }
});

test('when the shop cannot be reached for the list, the page says so as everywhere, and signing out still works', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop);
  const words = await createAccount(shop, purchase_code);
  const screen = await openWith(t, shop);
  await signIn(screen, words);
  const { errors, ...later } = await openShopPage(t, shop, screen.browser);
  errors.get_purchases = errors.find_products = { code: 'server_not_connected' };
  await later.press('door-purchases');
  assert.match(later.part('problem').textContent, /The shop is not connected[^]*Try again/);
  assert.match(later.text(), /You are signed in/);
  await later.press('try-again');
  assert.match(later.part('problem').textContent, /The shop is not connected/);
  delete errors.get_purchases;
  delete errors.find_products;
  await later.press('try-again');
  assert.equal(later.has('problem'), false);
  assert.match(later.part('purchases').textContent, /E-book/);

  // The account alone fails: the list has a button of its own, and what was there before stays.
  errors.get_purchases = fault;
  await later.press('to-landing');
  await later.press('door-purchases');
  await waitForList(later);
  assert.match(later.part('purchases').textContent, /E-book/);
  const { errors: laterErrors, ...withoutList } = await openShopPage(t, shop, screen.browser, { get_purchases: fault });
  await withoutList.press('door-purchases');
  assert.match(withoutList.text(), accountFails);
  assert.equal(withoutList.has('problem'), false);
  delete laterErrors.get_purchases;
  await withoutList.press('read-list');
  assert.match(withoutList.part('purchases').textContent, /E-book/);

  laterErrors.get_purchases = { code: 'server_not_connected' };
  await withoutList.press('sign-out');
  assertSignedOut(withoutList, words, [purchase_code], 'without the shop');
});

test('the purchase code is what to save, until the buyer has saved the words or typed them', async (t) => {
  const shop = await openTestShop(t);
  const screen = await openWith(t, shop, (await fillCart(shop)).purchase_code);
  const caption = () => screen.part('code-panel').textContent;
  await showPurchases(screen);
  await screen.press('get-words');
  await screen.press('to-products');
  assert.match(caption(), /Save this: it opens this purchase again\./, 'the words still wait');
  await showPurchases(screen);
  await screen.press('no-words');
  assert.match(caption(), /Save this: it opens this purchase again\./, 'nobody has the words');

  await screen.press('get-new-words');
  assertOneSecret(screen);
  await screen.press('no-words');
  assert.match(caption(), /Save this: it opens this purchase again\./, 'nobody has the old words either');

  await screen.press('get-new-words');
  await screen.press('words-saved');
  assert.match(caption(), /Your eight words open this purchase too\./);

  const typed = await openWith(t, shop, (await fillCart(shop)).purchase_code);
  await signIn(typed, await createAccount(shop));
  assert.match(typed.part('code-panel').textContent, /Your eight words open this purchase too\./);
  await typed.press('get-new-words');
  await typed.press('to-products');
  assert.match(typed.part('code-panel').textContent, /Your eight words open this purchase too\./, 'the old ones still do');
});

test('signing out after "Not now" first says that nobody has the words', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop);
  const screen = await openWith(t, shop, purchase_code);
  const warning = /Nobody wrote down the eight words\. After you sign out, only the purchase codes open these purchases\. Get new words first\./;
  await showPurchases(screen);
  await screen.press('get-words');
  await screen.press('no-words');
  await screen.press('sign-out');
  assert.match(screen.text(), warning);
  assert.match(screen.part('sign-out').textContent, /Sign out anyway/);
  assert.match(screen.part('purchases').textContent, /E-book/);

  await screen.press('get-new-words');
  await screen.press('no-words');
  await screen.press('sign-out');
  assert.match(screen.text(), warning, 'the old words, which nobody has, still are the only ones');

  // After the advice, there is nothing to say any more.
  await screen.press('get-new-words');
  const words = wordsOn(screen);
  await screen.press('words-saved');
  await screen.press('sign-out');
  assertSignedOut(screen, words, [purchase_code], 'with saved words');

  const careless = await openWith(t, shop, (await fillCart(shop)).purchase_code);
  await showPurchases(careless);
  await careless.press('get-words');
  await careless.press('no-words');
  await careless.press('sign-out');
  await careless.press('sign-out');
  assert.equal(careless.browser.account(), null);
});

test('a new version of the page keeps the buyer signed in and at the list, and holds no words itself', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop);
  const words = await createAccount(shop, purchase_code);
  const browser = new Browser();
  await signIn(await openShopPage(t, shop, browser), words);
  const mcp = await useMcp(await openStandIn(t, shop));
  let snapshot!: () => object;
  const hot = { snapshot: (work: () => object) => (snapshot = work), data: { code: purchase_code, earlierCodes: [], view: 'purchases' } };
  const screen = await openPage(page, mcp!.callTool, browser, hot);
  assert.match(screen.part('purchases').textContent, /E-book/);
  assert.ok(!JSON.stringify(snapshot()).includes(words));

  // Another tab signs out just before the page reloads, and this one has not heard of it.
  browser.isLate = true;
  const other = await openShopPage(t, shop, browser);
  await showPurchases(other);
  await other.press('sign-out');
  assert.ok(!JSON.stringify(snapshot()).includes(purchase_code));
});

test('a new version of the page that loads while a button is busy brings back nothing that another tab signed out of', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop);
  const words = await createAccount(shop, purchase_code);
  const browser = new Browser();
  await signIn(await openShopPage(t, shop, browser), words);
  const mcp = await useMcp(await openStandIn(t, shop));
  let snapshot!: () => object;
  let release = () => {};
  const slowly = async (server: string, tool: string, input: unknown) => {
    if (tool === 'checkout') await new Promise<void>((resolve) => (release = resolve));
    return mcp!.callTool(server, tool, input);
  };
  const hot = { snapshot: (work: () => object) => (snapshot = work), data: { code: purchase_code, view: 'cart' } };
  const busy = await openPage(page, slowly, browser, hot);
  const checkingOut = busy.press('checkout');
  const other = await openShopPage(t, shop, browser);
  await showPurchases(other);
  await other.press('sign-out');
  await sleep(20); // the busy tab has heard of it, and waits for its button

  const next = await openPage(page, mcp!.callTool, browser, { snapshot: () => {}, data: snapshot() });
  assert.doesNotMatch(next.text(), /purchase_|E-book/);
  assert.equal(browser.remembered().code, null);
  release();
  await checkingOut;
});

test('drawing the page again never touches the words that somebody is typing', async (t) => {
  const shop = await openTestShop(t);
  const screen = await openWith(t, shop);
  await showPurchases(screen);
  const fieldBefore = screen.part('words');
  screen.type('words', 'one two');
  await screen.letTimePass(1);
  screen.browser.openTab().localStorage.setItem('purchase', JSON.stringify({ code: null, earlierCodes: ['purchase_new'] }));
  await hearOtherTabs(screen);
  assert.match(screen.text(), /1 purchase of this browser joins your account/, 'the page was drawn again');
  assert.equal(screen.part('words'), fieldBefore);
  assert.equal(screen.part('words').value, 'one two');
  assert.equal(screen.document.activeElement, fieldBefore);
});

// ---------------------------------------------------------------- A new code for a purchase

/**
 * Presses "Get a new code" twice, because the first press only says what stops working. The focus is then at the button
 * that opens the purchase with its new code. Returns that code.
 */
async function getNewCode(screen: Screen, code: string): Promise<string> {
  await screen.press(`new-code-${code}`);
  await screen.press(`new-code-${code}`);
  return screen.document.activeElement.id.replace('open-', '');
}

/** Opens a page that is signed in, with one paid order in the list that was started in its account. */
async function openWithPaidOrder(t: TestContext, shop: TestShop, contents?: Record<string, number>) {
  const words = await createAccount(shop);
  const { purchase_code: code } = await placePaidOrder(shop, contents, words);
  const screen = await openWith(t, shop);
  await signIn(screen, words);
  return { screen, words, code };
}

test('"Get a new code" is only at a paid purchase that was started in the account, and only when the buyer has the words', async (t) => {
  const shop = await openTestShop(t);
  const words = await createAccount(shop, (await placePaidOrder(shop)).purchase_code);
  const { purchase_code: startedHere } = await placePaidOrder(shop, { [notebookId]: 1 }, words);
  await fillCart(shop, undefined, words); // not paid
  const assertButtons = (screen: Pick<Screen, 'state' | 'has'>, count: number, expected: string[]) => {
    const codes: string[] = screen.state().list.map((purchase: { purchase_code: string }) => purchase.purchase_code);
    assert.equal(codes.length, count);
    assert.deepEqual(codes.filter((code) => screen.has(`new-code-${code}`)), expected);
  };
  const screen = await openWith(t, shop);
  await signIn(screen, words);
  assertButtons(screen, 3, [startedHere]);

  // An older shop does not say which purchase was started in the account.
  const mcp = await useMcp(await openStandIn(t, shop));
  const callOlderShop: CallTool = async (server, tool, input) => {
    const answer = await mcp!.callTool<Partial<PurchasesResult>>(server, tool, input);
    for (const purchase of answer.payload.purchases ?? []) delete (purchase as Partial<typeof purchase>).can_replace_code;
    return answer;
  };
  const older = await openPage(page, callOlderShop, screen.browser);
  await older.press('door-purchases');
  assertButtons(older, 3, []);

  // After "Not now" nobody has the words. The code that the buyer saved is then the only way back.
  const careless = await openWith(t, shop, (await placePaidOrder(shop)).purchase_code);
  for (const id of ['get-words', 'no-words', 'new-purchase', 'door-digital', `set-${ebookId}`, 'go-to-cart', 'checkout', 'pay']) await careless.press(id);
  const { code } = careless.remembered();
  await showPurchases(careless);
  assertButtons(careless, 2, []);
  await careless.press('get-new-words');
  await careless.press('words-saved');
  assertButtons(careless, 2, [code]);
});

test('a new code takes two presses: the first changes nothing, and after the second "Open" shows the new code', async (t) => {
  const shop = await openTestShop(t);
  const { screen, code } = await openWithPaidOrder(t, shop);
  const row = () => screen.part('purchases').textContent;
  await screen.press(`new-code-${code}`);
  assert.match(
    row(),
    /Open\s+Get a new code anyway\s+The code of this purchase then stops working for everybody, also in your own notes and in links, and the purchase leaves every other account\. If somebody saw your eight words too, get new words first: whoever has the words sees the new code\./,
  );
  await showPurchases(screen);
  assert.match(row(), /Open\s+Get a new code\s*$/, 'the buyer went away, and reads it again before the next try');
  assert.equal(screen.calls.some(({ tool }) => tool === 'replace_code'), false);

  const newCode = await getNewCode(screen, code);
  assert.match(newCode, /^purchase_[0-9a-f]{32}$/);
  assert.notEqual(newCode, code);
  assert.match(
    row(),
    /Open\s+Get a new code\s+This purchase has a new code: open it to see it\. The old one does not open anything any more\. The payment ID stays the same: whoever has it can still follow the order\./,
  );
  assertForPeople(screen.text());
  assert.match(await shop.callAndFail('get_order', { purchase_code: code }), /was replaced/);
  await screen.press(`open-${newCode}`);
  assert.match(titleOf(screen), /Your order is paid/);
  assert.equal(screen.part('code').textContent, newCode);
  assert.deepEqual(screen.remembered(), { code: newCode, earlierCodes: [] });
});

test('when the answer with the new code gets lost, pressing again gives that code', async (t) => {
  const shop = await openTestShop(t);
  const { screen, code } = await openWithPaidOrder(t, shop);
  const { arrived, release, letThrough } = screen.hold('replace_code');
  screen.errorsAfterHold.replace_code = { code: 'server_unavailable' };
  await screen.press(`new-code-${code}`);
  const asking = screen.press(`new-code-${code}`);
  await arrived;
  letThrough();
  release();
  await asking;
  assert.match(screen.text(), accountFails);
  assert.match(await shop.callAndFail('get_order', { purchase_code: code }), /was replaced/, 'the shop did it');

  assert.match(screen.part(`new-code-${code}`).textContent, /Get a new code anyway/);
  await screen.press(`new-code-${code}`);
  const [{ purchase_code: newCode }] = screen.state().list;
  assert.equal(await countRows(shop, 'replaced_codes'), 1);
  await screen.press(`open-${newCode}`);
  assert.match(titleOf(screen), /Your order is paid/);
  assert.equal(screen.part('code').textContent, newCode);
});

test('signing out after a new code leaves neither code in the browser, whichever tab does it', async (t) => {
  const shop = await openTestShop(t);
  for (const signsOutHere of [true, false]) {
    const { screen, words, code } = await openWithPaidOrder(t, shop);
    const other = await openShopPage(t, shop, screen.browser);
    await showPurchases(other);
    await other.press(`open-${code}`);
    const newCode = await getNewCode(screen, code);
    screen.errors.get_purchases = { code: 'server_unavailable' }; // the page knows without the list that it is in the account
    await screen.press(`open-${newCode}`);
    await hearOtherTabs(other);
    assert.match(titleOf(other), /Your order is paid/, 'with the old code');

    const [tab, lastTab] = signsOutHere ? [screen, other] : [other, screen];
    await showPurchases(tab);
    await tab.press('sign-out');
    await hearOtherTabs(lastTab);
    for (const one of [tab, lastTab]) assertSignedOut(one, words, [code, newCode], signsOutHere ? 'in this tab' : 'in the other tab');
  }
});

test('a tab that still has the order open with its old code closes it, and the list there has the order', async (t) => {
  const shop = await openTestShop(t);
  const { screen, code } = await openWithPaidOrder(t, shop, { [notebookId]: 1 });
  await letTimePass(shop, 61);
  const other = await openShopPage(t, shop, screen.browser);
  await showPurchases(other);
  await other.press(`open-${code}`);
  const newCode = await getNewCode(screen, code);

  await other.press('collect');
  await waitForList(other);
  assert.match(
    other.text(),
    /Your purchases\s+The purchase that was open here is closed: its code does not work any more\. This purchase code was replaced, so it does not open anything any more\. The account that the purchase was started in shows the new one\. The code that does not work is in the field below\./,
  );
  assert.equal(other.part('code-panel').hidden, true, 'nobody saves a code that opens nothing');
  assert.equal(other.part('earlier-code').value, code);
  assert.ok(!other.browser.text().includes(`"code":"${code}"`));
  await other.press(`open-${newCode}`);
  await other.press('collect');
  assert.match(other.part('parcel').textContent, /Collected on/);
});

test('a tab that still has the old code in its list reads the list again at "Open", and then opens the order', async (t) => {
  const shop = await openTestShop(t);
  const { screen, code } = await openWithPaidOrder(t, shop);
  const other = await openShopPage(t, shop, screen.browser);
  await showPurchases(other);
  const newCode = await getNewCode(screen, code);
  await hearOtherTabs(other);
  await other.press(`open-${code}`);
  await waitForList(other);
  assert.match(other.text(), /Your purchases\s+This purchase code was replaced, so it does not open anything any more\./);
  await other.press(`open-${newCode}`);
  assert.match(titleOf(other), /Your order is paid/);
  assert.equal(other.part('code').textContent, newCode);
});

test('a refused "Open" closes the cart that is open with that code: it was paid elsewhere, and then got a new code', async (t) => {
  const shop = await openTestShop(t);
  const words = await createAccount(shop);
  const order = await placeOrder(shop, undefined, words);
  const { purchase_code: code } = order;
  const screen = await openWith(t, shop, code);
  await signIn(screen, words);
  await shop.call('pay_order', paymentFor(order));
  await showPurchases(screen);
  assert.equal(screen.part('code').textContent, code);
  await shop.call('replace_code', { account_words: words, purchase_code: code });

  await screen.press(`open-${code}`);
  await waitForList(screen);
  assert.match(screen.text(), /This purchase code was replaced/);
  assert.equal(screen.part('code-panel').hidden, true, 'nobody saves a code that opens nothing');
  assert.equal(screen.part('earlier-code').value, '');
});

test('a replaced code leaves the browser when the shop refuses it, and the field then offers the purchase that still works', async (t) => {
  const shop = await openTestShop(t);
  const words = await createAccount(shop);
  const { purchase_code: shared } = await placePaidOrder(shop, undefined, words);
  const { purchase_code: own } = await placePaidOrder(shop);
  const browser = new Browser({ code: null, earlierCodes: [own, shared] }); // of somebody who has no account
  await shop.call('replace_code', { account_words: words, purchase_code: shared });
  const screen = await openShopPage(t, shop, browser);
  await screen.press('door-purchases');
  screen.errors.get_order = screen.errors.get_cart = fault;
  await screen.press('open');
  assert.deepEqual(browser.remembered().earlierCodes, [own, shared], 'only a refusal tells that a code opens nothing');
  delete screen.errors.get_order;
  delete screen.errors.get_cart;

  await screen.press('open');
  assert.match(screen.text(), /This purchase code was replaced/);
  assert.equal(screen.part('earlier-code').value, shared, 'the message is about the code in the field');
  assert.deepEqual(browser.remembered(), { code: null, earlierCodes: [own] });
  await screen.press('to-landing');
  await screen.press('door-purchases');
  assert.equal(screen.part('earlier-code').value, own);
  await screen.press('open');
  assert.match(titleOf(screen), /Your order is paid/);
});

test('paying in a tab that still has the old code pays nothing, and the list there leads back to the same payment', async (t) => {
  const shop = await openTestShop(t);
  const words = await createAccount(shop);
  const { purchase_code: code } = await placeOrder(shop, undefined, words);
  const screen = await openWith(t, shop);
  await signIn(screen, words);
  await screen.press(`open-${code}`);
  assert.equal(screen.has('pay'), true);
  const { purchase_code: newCode } = await shop.call<CartResult>('replace_code', { account_words: words, purchase_code: code });

  await screen.press('pay');
  await waitForList(screen);
  assert.match(screen.text(), /Your purchases\s+The purchase that was open here is closed: its code does not work any more\./);
  assert.equal(await countRows(shop, 'payments'), 0);
  await screen.press(`open-${newCode}`);
  await screen.press('pay'); // without another checkout
  assert.match(titleOf(screen), /Your order is paid/);
  assert.equal(screen.part('code').textContent, newCode);
  assert.equal(await countRows(shop, 'payments'), 1);
});

test('a list that was asked for before the new code never brings the old one back', async (t) => {
  const shop = await openTestShop(t);
  const { screen, code } = await openWithPaidOrder(t, shop);
  await screen.press('to-landing');
  const { arrived, release } = screen.hold('get_purchases');
  await screen.press('door-purchases'); // which shows the list that it has
  await arrived;
  const newCode = await getNewCode(screen, code);
  release();
  await sleep(50);
  assert.equal(screen.has(`open-${code}`), false);
  assert.match(screen.text(), /This purchase has a new code: open it to see it\./);
  await screen.press(`open-${newCode}`);
  assert.match(titleOf(screen), /Your order is paid/);
});

test('a purchase that was paid just before the new code of another one is in the list, also when that list was still on its way', async (t) => {
  const shop = await openTestShop(t);
  const { screen, words, code } = await openWithPaidOrder(t, shop, { [notebookId]: 1 });
  for (const id of ['to-landing', 'door-digital', `set-${ebookId}`, 'go-to-cart', 'checkout', 'pay']) await screen.press(id);
  const { arrived, release, letThrough } = screen.hold('get_purchases');
  await screen.press('your-purchases'); // which shows the list from before the payment
  await arrived;
  letThrough();
  await getNewCode(screen, code);
  release();
  await waitForList(screen);
  await sleep(50); // the older answer changes nothing any more
  const codes = screen.state().list.map((purchase: { purchase_code: string }) => purchase.purchase_code);
  assert.deepEqual(codes.sort(), await codesIn(shop, words));
  assert.equal(codes.length, 2);
  assert.match(screen.text(), /This purchase has a new code: open it to see it\./);
});

test('a cart that is open here and was paid elsewhere closes when it gets a new code', async (t) => {
  const shop = await openTestShop(t);
  const words = await createAccount(shop);
  const order = await placeOrder(shop, undefined, words);
  const { purchase_code: code } = order;
  const screen = await openWith(t, shop, code);
  await signIn(screen, words);
  assert.equal(screen.part('code').textContent, code);
  await shop.call('pay_order', paymentFor(order));
  await showPurchases(screen);
  const newCode = await getNewCode(screen, code);
  assert.equal(screen.part('code-panel').hidden, true, 'nobody saves a code that opens nothing');
  assert.equal(screen.remembered().code, null);
  await screen.press(`open-${newCode}`);
  assert.equal(screen.part('code').textContent, newCode);
});

test('signing out in another tab around the moment of a new code leaves nothing of it, also when somebody else signs in there', async (t) => {
  const shop = await openTestShop(t);
  for (const moment of ['before the press', 'before the answer', 'after the answer']) {
    for (const somebodyElseSignsIn of [false, true]) {
      const when = `${moment}, ${somebodyElseSignsIn ? 'with' : 'without'} somebody else`;
      const { screen, words, code } = await openWithPaidOrder(t, shop);
      const other = await openShopPage(t, shop, screen.browser);
      const { purchase_code: codeOfNextPerson } = await placePaidOrder(shop, { [notebookId]: 1 });
      const wordsOfNextPerson = await createAccount(shop, codeOfNextPerson);
      const leaveInOtherTab = async () => {
        await showPurchases(other);
        await other.press('sign-out');
        if (somebodyElseSignsIn) await signIn(other, wordsOfNextPerson);
      };

      await screen.press(`new-code-${code}`);
      const { arrived, release } = screen.hold('replace_code');
      if (moment === 'before the press') {
        screen.browser.isLate = true; // this tab does not hear of it
        await leaveInOtherTab();
        screen.browser.isLate = false;
      }
      const asking = screen.press(`new-code-${code}`);
      if (moment !== 'before the press') await arrived;
      if (moment === 'before the answer') await leaveInOtherTab();
      release();
      await asking;
      if (moment === 'after the answer') await leaveInOtherTab();
      await hearOtherTabs(screen, other);

      const codes = [code, ...(await codesIn(shop, words))];
      assert.equal(new Set(codes).size, moment === 'before the press' ? 1 : 2, when);
      for (const tab of [screen, other]) {
        assert.doesNotMatch(tab.text(), /new code|started in/, when);
        if (somebodyElseSignsIn) {
          assertForgotten(tab, [words, ...codes], when);
          assert.match(tab.part('purchases').textContent, /Notebook/, when);
        } else assertSignedOut(tab, words, codes, when);
      }
      assert.deepEqual(await codesIn(shop, wordsOfNextPerson), [codeOfNextPerson], when);
    }
  }
});

test('asking for a new code with words that were replaced elsewhere signs out, and changes no code', async (t) => {
  const shop = await openTestShop(t);
  for (const otherTabKnows of [false, true]) {
    const { screen, words, code } = await openWithPaidOrder(t, shop);
    await screen.press(`new-code-${code}`);
    await shop.call('replace_words', { old_words: words, new_words: await createAccount(shop) });
    if (otherTabKnows) {
      screen.browser.isLate = true; // this tab does not hear of it
      const other = await openShopPage(t, shop, screen.browser);
      await other.press('door-purchases');
      assert.match(other.text(), signedOutByItself);
    }
    await screen.press(`new-code-${code}`);
    assert.match(screen.text(), signedOutByItself);
    assert.equal(screen.has('message'), false, 'nothing about words, because the buyer typed none');
    await shop.call('get_order', { purchase_code: code });
  }
});

test('a cart that was emptied does not count at the sign-in, but joins all the same', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code: earlier } = await placePaidOrder(shop);
  const browser = new Browser({ code: null, earlierCodes: [earlier] });
  const oneJoins = /1 purchase of this browser joins your account\./;
  const twoJoin = /2 purchases of this browser join your account\./;
  const pressAll = async (screen: Screen, ...ids: string[]) => {
    for (const id of ids) await screen.press(id);
    await showPurchases(screen);
  };
  const screen = await openShopPage(t, shop, browser);
  await pressAll(screen, 'door-digital', `set-${ebookId}`);
  assert.match(screen.text(), twoJoin);
  await pressAll(screen, 'to-cart', `remove-${ebookId}`);
  assert.match(screen.text(), oneJoins);
  await pressAll(screen, 'to-products', `set-${ebookId}`, 'go-to-cart', 'checkout', 'change-cart', `remove-${ebookId}`);
  assert.match(screen.text(), oneJoins, 'also after a checkout');

  const reloaded = await openShopPage(t, shop, browser);
  await showPurchases(reloaded);
  assert.match(reloaded.text(), oneJoins, 'also after a reload');
  await pressAll(reloaded, 'to-products', `set-${ebookId}`);
  assert.match(reloaded.text(), twoJoin, 'filled again');
  await pressAll(reloaded, 'to-cart', `remove-${ebookId}`);

  const { code } = browser.remembered();
  const words = await createAccount(shop);
  await signIn(reloaded, words);
  assert.deepEqual(await codesIn(shop, words), [earlier], 'the list leaves an empty one out');
  await reloaded.press('to-products');
  await reloaded.press(`set-${ebookId}`);
  assert.deepEqual(await codesIn(shop, words), [code, earlier].sort(), 'but it is in the account');
});
