// The worst that an account could do: lose a purchase, or put it in the account of somebody else.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { Browser, type CallTool, openPage } from './page-without-browser.ts';
import { openShopPage, openStandIn, page, type ShopPage, useMcp } from './shop-page.ts';
import { ebookId, fillCart, mugId, openTestShop, placePaidOrder, type PurchasesResult, type TestShop } from './test-shop.ts';

/** A browser that has room for what it keeps already, but not for anything longer. */
class FullBrowser extends Browser {
  isFull = false;

  override openTab() {
    const tab = super.openTab();
    const { getItem, setItem } = tab.localStorage;
    const setWhenItFits = (name: string, text: string) => {
      if (this.isFull && text.length > (getItem(name)?.length ?? 0)) throw new Error('The browser is full');
      setItem(name, text);
    };
    return { ...tab, localStorage: { getItem, setItem: setWhenItFits } };
  }
}

async function createAccount(shop: TestShop): Promise<string> {
  return (await shop.call<{ account_words: string }>('create_account')).account_words;
}

async function codesIn(shop: TestShop, account_words: string): Promise<string[]> {
  const { purchases } = await shop.call<PurchasesResult>('get_purchases', { account_words });
  return purchases.map((purchase) => purchase.purchase_code).sort();
}

/** Buys the e-book on the page, from the landing page to the paid order, and returns its code. */
async function buyEbook(screen: ShopPage): Promise<string> {
  for (const id of ['door-digital', `set-${ebookId}`, 'go-to-cart', 'checkout', 'pay']) await screen.press(id);
  return screen.state().purchase.code;
}

test('getting eight words in a browser that is full never takes the purchase away', async (t) => {
  const shop = await openTestShop(t);
  const browser = new FullBrowser();
  const screen = await openShopPage(t, shop, browser);
  const code = await buyEbook(screen);
  browser.isFull = true;
  await screen.press('get-words');

  assert.equal(browser.remembered().code, code, 'the browser still has the code');
  assert.equal(screen.state().purchase.code, code, 'the order is still open');
  assert.ok(screen.has('account-words') || screen.text().includes(code), 'the buyer sees the words, or still sees the code');
});

test('signing in to an account works in a browser that is full, and the open purchase stays', async (t) => {
  const shop = await openTestShop(t);
  const browser = new FullBrowser();
  const screen = await openShopPage(t, shop, browser);
  await screen.press('door-physical');
  await screen.press(`set-${mugId}`);
  const { code } = screen.state().purchase;
  browser.isFull = true;
  await screen.press('to-landing');
  await screen.press('door-purchases');
  screen.type('words', await createAccount(shop));
  await screen.press('sign-in');

  assert.match(screen.part('signed-in').textContent, /You are signed in until this page closes\. This browser does not remember it\./);
  assert.equal(screen.state().purchase.code, code);
  const later = await openShopPage(t, shop, browser);
  assert.equal(later.state().account, null);
  assert.equal(later.state().purchase.code, code);
});

test('a browser that is full remembers a purchase until it remembers the words that open it', async (t) => {
  const shop = await openTestShop(t);
  const browser = new FullBrowser();
  const screen = await openShopPage(t, shop, browser);
  const code = await buyEbook(screen);
  browser.isFull = true;
  await screen.press('get-words');
  await screen.press('no-words');
  assert.match(screen.text(), /This one stays in your purchases\./);
  await screen.press('new-purchase');

  const later = await openShopPage(t, shop, browser);
  assert.equal(later.state().account, null, 'nobody has the words any more');
  assert.equal(later.state().purchase.code, code);
  assert.match(later.text(), /Your order is paid/);
});

test('a list that is late never puts a purchase of the next person in the account that was left', async (t) => {
  const shop = await openTestShop(t);
  const words = await createAccount(shop);
  const screen = await openShopPage(t, shop, new Browser());
  await screen.press('door-purchases');
  screen.type('words', words);
  await screen.press('sign-in');
  await screen.press('to-landing');

  const list = screen.hold('get_purchases');
  const opening = screen.press('door-purchases').catch(() => {}); // it waits for the list, which stays back
  await list.arrived;
  await screen.letTimePass(1).catch(() => {});
  screen.pressAtOnce('sign-out');
  assert.equal(screen.browser.account(), null, 'signed out');
  await opening;

  // The next person at this computer.
  await screen.press('to-landing');
  await screen.press('door-physical');
  await screen.press(`set-${mugId}`);
  const { code } = screen.state().purchase;
  list.release();
  await sleep(300);
  assert.ok(!screen.calls.some(({ tool, input }) => tool === 'save_purchase' && input.purchase_code === code));
  assert.deepEqual(await codesIn(shop, words), []);
});

test('signing in puts everything that was bought in this browser in the account, as the page says', async (t) => {
  const shop = await openTestShop(t);
  const words = await createAccount(shop);
  const screen = await openShopPage(t, shop, new Browser());
  const codes = [await buyEbook(screen)];
  await screen.press('new-purchase');
  codes.push(await buyEbook(screen));
  await screen.press('new-purchase');
  await screen.press('door-purchases');
  assert.match(screen.text(), /2 purchases of this browser join your account\./);
  screen.type('words', words);
  await screen.press('sign-in');
  assert.deepEqual(await codesIn(shop, words), codes.sort());
});

test('the earlier purchase that a page from before the account remembered joins too', async (t) => {
  const shop = await openTestShop(t);
  const words = await createAccount(shop);
  const [code, previousCode] = [(await fillCart(shop)).purchase_code, (await placePaidOrder(shop)).purchase_code];
  const browser = new Browser();
  browser.openTab().localStorage.setItem('purchase', JSON.stringify({ code, previousCode }));
  const screen = await openShopPage(t, shop, browser);
  await screen.press('to-landing');
  await screen.press('door-purchases');
  assert.equal(screen.part('earlier-code').value, previousCode);
  screen.type('words', words);
  await screen.press('sign-in');
  assert.deepEqual(await codesIn(shop, words), [code, previousCode].sort());
});

test('a purchase that another tab started stays in the browser too', async (t) => {
  const shop = await openTestShop(t);
  const browser = new Browser();
  const tabs = [await openShopPage(t, shop, browser), await openShopPage(t, shop, browser)] as const;
  const codes = [await buyEbook(tabs[0]), await buyEbook(tabs[1])];
  for (const tab of tabs) await tab.press('new-purchase');
  assert.deepEqual([...browser.remembered().earlierCodes].sort(), codes.sort());
});

/** Signs in, and opens these purchases while they cannot join. So the browser has them, and they are not in the account. */
async function signInWithout(screen: ShopPage, words: string, codes: string[]) {
  await screen.press('door-purchases');
  screen.type('words', words);
  await screen.press('sign-in');
  screen.errors.save_purchase = { code: 'server_unavailable' };
  for (const code of codes) {
    screen.type('earlier-code', code);
    await screen.press('open');
    await screen.press('to-landing');
    await screen.press('door-purchases');
    while (screen.state().listRead) await sleep(5); // no button waits for the list
  }
  await screen.press('to-landing');
  delete screen.errors.save_purchase;
}

test('a list that is asked for again never puts a purchase of the next person in the account that was left', async (t) => {
  const shop = await openTestShop(t);
  const words = await createAccount(shop);
  const screen = await openShopPage(t, shop, new Browser());
  await signInWithout(screen, words, []);
  screen.errors.get_purchases = { code: 'server_unavailable', retryable: true, retryAfterMs: 60_000 };
  const opening = screen.press('door-purchases');
  await sleep(50);
  screen.letTimePass(1).catch(() => {});
  screen.pressAtOnce('sign-out');
  await opening;
  delete screen.errors.get_purchases;

  await screen.press('to-landing');
  await screen.press('door-physical');
  await screen.press(`set-${mugId}`);
  const before = screen.calls.length;
  await screen.letTimePass(60);
  await sleep(300);
  assert.ok(screen.calls.slice(before).some(({ tool }) => tool === 'get_purchases'), 'asked again');
  assert.deepEqual(await codesIn(shop, words), []);
});

test('a late list in one tab never puts in what the next person started in another tab', async (t) => {
  const shop = await openTestShop(t);
  const words = await createAccount(shop);
  const browser = new Browser();
  const late = await openShopPage(t, shop, browser);
  const other = await openShopPage(t, shop, browser);
  await signInWithout(late, words, []);
  await sleep(50);
  const list = late.hold('get_purchases');
  const opening = late.press('door-purchases');
  await list.arrived;

  await other.press('door-purchases');
  await other.press('sign-out');
  await other.press('to-landing');
  await other.press('door-physical');
  await other.press(`set-${mugId}`);
  const { code } = browser.remembered();
  list.release();
  await opening;
  await sleep(300);
  assert.deepEqual(await codesIn(shop, words), []);
  assert.equal(browser.remembered().code, code);
});

test('signing out between two purchases that join loses neither: both are in the account that was signed in', async (t) => {
  const shop = await openTestShop(t);
  const words = await createAccount(shop);
  const codes = [(await fillCart(shop)).purchase_code, (await fillCart(shop)).purchase_code];
  const browser = new Browser();
  const screen = await openShopPage(t, shop, browser);
  await signInWithout(screen, words, codes);
  const other = await openShopPage(t, shop, browser);
  other.errors.save_purchase = { code: 'server_unavailable' };
  await other.press('to-landing');
  await other.press('door-purchases');
  await sleep(50);

  const first = screen.hold('save_purchase');
  const opening = screen.press('door-purchases');
  await first.arrived;
  await other.press('sign-out');
  first.release();
  await opening;
  await sleep(300);
  assert.deepEqual(await codesIn(shop, words), codes.sort());
  const { code, earlierCodes } = browser.remembered();
  assert.deepEqual([code, ...earlierCodes].sort(), codes, 'this browser signed out before it heard that they are in it');
});

test('a sign-in from before the browser was full stays, also when a later change does not fit, and signing out in another tab ends it', async (t) => {
  const shop = await openTestShop(t);
  const [words, code] = [await createAccount(shop), (await fillCart(shop)).purchase_code];
  const browser = new FullBrowser();
  const full = await openShopPage(t, shop, browser);
  await signInWithout(full, words, []);
  const other = await openShopPage(t, shop, browser);
  browser.isFull = true;
  await full.press('door-purchases');
  full.type('earlier-code', code);
  await full.press('open');
  while (full.state().listRead) await sleep(5); // it joins, which does not fit in the browser
  await full.press('to-landing');
  await full.press('door-purchases');
  assert.ok(!browser.text().includes(code), 'the browser had no room for it');
  assert.match(full.text(), /You are signed in, also after you close this page/);
  assert.equal((await openShopPage(t, shop, browser)).state().account.words, words);

  await other.press('door-purchases');
  await other.press('sign-out');
  await sleep(50);
  await full.settle();
  assert.equal(full.has('sign-in'), true);
  await full.press('to-landing');
  await full.press('door-physical');
  assert.equal(browser.account(), null, 'no later answer writes the words back');
});

test('words that did not fit in the browser never come back after another tab signed in and out', async (t) => {
  const shop = await openTestShop(t);
  const [words, otherWords] = [await createAccount(shop), await createAccount(shop)];
  const browser = new FullBrowser();
  const full = await openShopPage(t, shop, browser);
  const other = await openShopPage(t, shop, browser);
  const signIn = async (tab: ShopPage, itsWords: string) => {
    await tab.press('door-purchases');
    tab.type('words', itsWords);
    await tab.press('sign-in');
  };
  browser.openTab().localStorage.setItem('account', 'null'); // what signing out leaves
  await sleep(20);
  browser.isFull = true;
  await signIn(full, words);
  assert.equal(full.state().account.words, words);
  await full.press('to-landing'); // where it reads no list, so it writes nothing itself
  browser.isFull = false;
  await signIn(other, otherWords);
  await sleep(50);
  assert.equal(full.state().account.words, otherWords);
  await other.press('sign-out');
  await sleep(50);
  await full.settle();
  assert.equal(full.state().account, null);
  assert.equal(browser.account(), null);
});

test('a purchase that did not fit in the browser, nor join the account, stays open when another tab signs out', async (t) => {
  const shop = await openTestShop(t);
  const [code, another] = [(await fillCart(shop)).purchase_code, (await fillCart(shop)).purchase_code];
  const browser = new FullBrowser();
  const full = await openShopPage(t, shop, browser);
  const other = await openShopPage(t, shop, browser);
  await signInWithout(full, await createAccount(shop), []);
  await sleep(20);
  full.errors.save_purchase = other.errors.save_purchase = { code: 'server_unavailable' };
  browser.isFull = true;
  await full.press('door-purchases');
  full.type('earlier-code', code);
  await full.press('open');
  assert.ok(!browser.text().includes(code));

  browser.isFull = false;
  await other.press('door-purchases');
  other.type('earlier-code', another); // what this tab writes counts in every tab
  await other.press('open');
  await other.press('to-landing');
  await other.press('door-purchases');
  await other.press('sign-out');
  await sleep(50);
  assert.equal(full.state().account, null);
  assert.equal(full.state().purchase.code, code);
  assert.match(full.text(), /Save this: it opens this purchase again/);
});

test('signing out in another tab also closes an order whose code did not fit in the browser, and takes nothing that is not in the account', async (t) => {
  const shop = await openTestShop(t);
  const words = await createAccount(shop);
  const { purchase_code: code } = await placePaidOrder(shop, undefined, words);
  const { purchase_code: notInAccount } = await fillCart(shop);
  const browser = new FullBrowser();
  const full = await openShopPage(t, shop, browser);
  await signInWithout(full, words, []);
  const other = await openShopPage(t, shop, browser);
  await other.press('door-purchases');
  browser.isFull = true;
  full.errors.save_purchase = { code: 'server_unavailable' };
  for (const one of [notInAccount, code]) {
    await full.press('to-landing');
    await full.press('door-purchases');
    full.type('earlier-code', one);
    await full.press('open');
  }
  assert.match(full.text(), /Your order is paid/);
  assert.equal(browser.remembered().code, null, 'the browser had no room for it');

  await other.press('sign-out');
  await sleep(50);
  assert.equal(full.state().account, null);
  assert.ok(!full.text().includes(code), 'the next person at this computer does not see it');
  await full.press('to-landing');
  await full.press('door-purchases');
  assert.equal(full.part('earlier-code').value, notInAccount);
  assert.match(full.text(), /1 purchase of this browser joins your account\./);
});

test('"Your purchases" on a paid order puts it in the account, and the purchase before it too', async (t) => {
  const shop = await openTestShop(t);
  const words = await createAccount(shop);
  const [earlier, paid] = [(await fillCart(shop)).purchase_code, (await placePaidOrder(shop)).purchase_code];
  const screen = await openShopPage(t, shop, new Browser());
  await signInWithout(screen, words, [earlier]);
  screen.errors.save_purchase = { code: 'server_unavailable' };
  await screen.press('door-purchases');
  screen.type('earlier-code', paid);
  await screen.press('open');
  while (screen.state().listRead) await sleep(5);
  delete screen.errors.save_purchase;
  assert.match(screen.text(), /Save this[^]*Your order is paid/);
  await screen.press('your-purchases');
  while (screen.state().listRead) await sleep(5);
  assert.deepEqual(await codesIn(shop, words), [earlier, paid].sort());
});

test('a tab of the person before that wakes up late never takes the purchase of the next person', async (t) => {
  const shop = await openTestShop(t);
  const browser = new Browser();
  const asleep = await openShopPage(t, shop, browser);
  await asleep.press('door-purchases');
  asleep.type('words', await createAccount(shop));
  await asleep.press('sign-in');
  asleep.errors.find_products = { code: 'user_changed' };
  browser.isLate = true;

  const next = await openShopPage(t, shop, browser);
  await next.press('door-purchases');
  await next.press('sign-out');
  await next.press('to-landing');
  const code = await buyEbook(next);
  browser.isLate = false;
  browser.openTab().localStorage.setItem('works', 'again');
  while (!asleep.state().isClosedForGood) await sleep(5);
  await sleep(50);
  assert.equal(browser.remembered().code, code);
});

/** Opens a page on this shop that waits, before it reads its purchase, until release() is called. */
async function openSlowly(t: TestContext, shop: TestShop, browser: Browser, errorAfter?: object) {
  const mcp = await useMcp(await openStandIn(t, shop));
  let release!: () => void;
  let arrive!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  const arrived = new Promise<void>((resolve) => (arrive = resolve));
  const callTool: CallTool = async (server, tool, input) => {
    if (tool !== 'get_order') return mcp!.callTool(server, tool, input);
    arrive();
    await released;
    if (errorAfter) throw errorAfter;
    return mcp!.callTool(server, tool, input);
  };
  const opening = openPage(page, callTool, browser);
  await arrived;
  return { opening, release };
}

test('a page that is opening when another tab signs out does not wait forever', async (t) => {
  const shop = await openTestShop(t);
  const browser = new Browser({ code: (await placePaidOrder(shop)).purchase_code });
  const other = await openShopPage(t, shop, browser);
  await other.press('have-words');
  other.type('words', await createAccount(shop));
  await other.press('sign-in');
  await other.press(`open-${other.state().list[0].purchase_code}`);
  const { opening, release } = await openSlowly(t, shop, browser);
  await other.press('your-purchases');
  await other.press('sign-out');
  await sleep(20);
  release();
  assert.match((await opening).text(), /One shop for/, 'the landing page');
});

test('a page that cannot read its purchase says so, also when another tab changed something meanwhile', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code: code } = await fillCart(shop);
  const browser = new Browser({ code });
  const { opening, release } = await openSlowly(t, shop, browser, { code: 'server_unavailable' });
  browser.openTab().localStorage.setItem('works', 'again');
  await sleep(50);
  release();
  assert.match((await opening).text(), /Try again/);
  assert.equal(browser.remembered().code, code);
});

test('a tab that has not heard of another sign-in yet puts in what that account misses, and drops nothing', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code: code } = await fillCart(shop);
  const browser = new Browser();
  const first = await openShopPage(t, shop, browser);
  const earlierWords = await createAccount(shop);
  await shop.call('save_purchase', { account_words: earlierWords, purchase_code: code });
  await signInWithout(first, earlierWords, []);
  const second = await openShopPage(t, shop, browser);
  browser.isLate = true; // the first tab still knows the purchase as one of its own account

  await second.press('door-purchases');
  await second.press('sign-out');
  const words = await createAccount(shop);
  second.type('words', words);
  await second.press('sign-in');
  second.errors.save_purchase = { code: 'server_unavailable' };
  second.type('earlier-code', code);
  await second.press('open');
  while (second.state().listRead) await sleep(5);
  assert.deepEqual(await codesIn(shop, words), []);

  await first.press('door-purchases');
  while (first.state().listRead) await sleep(5);
  assert.deepEqual(await codesIn(shop, words), [code]);
});

test('when the words stop working, only the purchase that is open stays, also in a browser that keeps nothing', async (t) => {
  const shop = await openTestShop(t);
  for (const keepsNothing of [false, true]) {
    const words = await createAccount(shop);
    const screen = await openShopPage(t, shop, new Browser({}, { keepsNothing }));
    await buyEbook(screen);
    await screen.press('new-purchase');
    await signInWithout(screen, words, []);
    await screen.press('door-digital');
    await screen.press(`set-${ebookId}`);
    const { code: open } = screen.state().purchase;
    assert.equal((await codesIn(shop, words)).length, 2);
    await shop.call('replace_words', { old_words: words, new_words: await createAccount(shop) });

    await screen.press('to-landing');
    await screen.press('door-purchases');
    while (screen.state().listRead) await sleep(5);
    assert.match(screen.text(), /This browser is signed out[^]*1 purchase of this browser joins your account\./);
    assert.equal(screen.state().purchase.code, open);
    assert.equal(screen.part('earlier-code').value, '');
  }
});

/** The tab of the person before hears that the browser changed, asks Claude whose it is, and closes. */
async function closeOldTab(old: ShopPage) {
  old.browser.isLate = false;
  old.browser.openTab().localStorage.setItem('works', 'again');
  while (!old.state().isClosedForGood) await sleep(5);
  await sleep(50);
}

test('the next person starts a new purchase on the order of the person before: that order goes', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code: code } = await placePaidOrder(shop);
  const old = await openShopPage(t, shop, new Browser({ code, earlierCodes: [] }));
  old.errors.find_products = { code: 'user_changed' };
  const next = await openShopPage(t, shop, old.browser);
  await next.press('new-purchase');
  await closeOldTab(old);
  assert.ok(!old.browser.text().includes(code), old.browser.text());
});

test('the next person adds something while the person before is still signed in: the words go, and the cart stays', async (t) => {
  const shop = await openTestShop(t);
  const words = await createAccount(shop);
  const old = await openShopPage(t, shop, new Browser());
  await signInWithout(old, words, []);
  old.errors.find_products = { code: 'user_changed' };
  old.browser.isLate = true; // it hears of the cart once that is ready
  const next = await openShopPage(t, shop, old.browser);
  await next.press('door-digital');
  await next.press(`set-${ebookId}`);
  await closeOldTab(old);
  await next.settle();
  assert.ok(!old.browser.text().includes(words), old.browser.text());
  assert.equal(next.state().account, null);
  const { code } = next.state().purchase;
  await next.press('go-to-cart');
  assert.match(next.text(), /Save this: it opens this purchase again\.[^]*Your cart[^]*E-book/);
  assert.ok(old.browser.text().includes(code));
});

test('the next person pays while a tab of the person before sleeps, still signed in: the paid order stays', async (t) => {
  const shop = await openTestShop(t);
  const [words, before] = [await createAccount(shop), (await placePaidOrder(shop)).purchase_code];
  const browser = new Browser({ code: before, earlierCodes: [] });
  const old = await openShopPage(t, shop, browser);
  await old.press('have-words');
  old.type('words', words);
  await old.press('sign-in');
  await old.press('to-landing');
  browser.isLate = true;
  old.errors.find_products = { code: 'user_changed' };
  const next = await openShopPage(t, shop, browser);
  const code = await buyEbook(next);
  await closeOldTab(old);
  await next.settle();
  assert.equal(next.state().account, null);
  assert.match(next.text(), /Save this: it opens this purchase again\.[^]*Your order is paid/);
  assert.ok(browser.text().includes(code));
  assert.ok(!browser.text().includes(before) && !browser.text().includes(words), browser.text());
});

test('a late answer in a sleeping tab of the person before never takes a paid order of the next person along', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code: code } = await fillCart(shop, { [ebookId]: 1, [mugId]: 1 });
  const browser = new Browser({ code, earlierCodes: [] });
  const old = await openShopPage(t, shop, browser);
  const late = old.hold('set_quantity');
  void old.press(`remove-${ebookId}`);
  await late.arrived;
  browser.isLate = true;
  old.errors.find_products = { code: 'user_changed' };

  browser.openTab().localStorage.setItem('purchase', 'null'); // the next person starts with an empty browser
  const next = await openShopPage(t, shop, browser);
  const paid = await buyEbook(next);
  await next.press('new-purchase');
  late.release();
  await sleep(50);
  assert.ok(browser.text().includes(code), 'the old tab wrote once more');
  await closeOldTab(old);
  assert.deepEqual(browser.remembered(), { code: null, earlierCodes: [paid] });
});
