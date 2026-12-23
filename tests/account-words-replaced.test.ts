// Two moments after getting new words: nobody is locked out, and nothing stays for the next person at this computer.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { Browser } from './page-without-browser.ts';
import { openShopPage, type ShopPage } from './shop-page.ts';
import { fillCart, openTestShop, placePaidOrder, type PurchasesResult, type TestShop } from './test-shop.ts';

async function createAccount(shop: TestShop): Promise<string> {
  return (await shop.call<{ account_words: string }>('create_account')).account_words;
}

async function codesIn(shop: TestShop, account_words: string): Promise<string[]> {
  const { purchases } = await shop.call<PurchasesResult>('get_purchases', { account_words });
  return purchases.map((purchase) => purchase.purchase_code).sort();
}

async function waitForList(screen: ShopPage) {
  while (screen.state().listRead) await sleep(5); // no button waits for the list
}

test('after "Not now", signing out during an unclear replacement never says to keep words that nobody has', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code: code } = await placePaidOrder(shop);
  const screen = await openShopPage(t, shop, new Browser({ code }));
  await screen.press('get-words');
  await screen.press('no-words'); // nobody wrote down these words
  await screen.press('your-purchases');
  await waitForList(screen);
  await screen.press('get-new-words');
  const newWords = screen.part('account-words').textContent.match(/[a-z]+/g)!.join(' ');
  screen.errors.replace_words = { code: 'server_not_connected' }; // so nothing was replaced
  await screen.press('words-saved');
  assert.deepEqual(await codesIn(shop, newWords), [], 'only the old words open the purchase, and nobody has them');

  await screen.press('sign-out');
  assert.doesNotMatch(screen.text(), /Keep both/);
  assert.match(screen.text(), /Nobody wrote down/);
});

test('when the words were replaced elsewhere, earlier purchases of that account do not join the next one that signs in here', async (t) => {
  const shop = await openTestShop(t);
  const words = await createAccount(shop);
  const earlierCodes = [(await fillCart(shop)).purchase_code, (await placePaidOrder(shop)).purchase_code];
  const screen = await openShopPage(t, shop, new Browser({ code: null, earlierCodes } as object));
  await screen.press('door-purchases');
  screen.type('words', words);
  await screen.press('sign-in');
  assert.deepEqual(await codesIn(shop, words), [...earlierCodes].sort());

  // The buyer forgot to sign out here, and gets new words at home.
  await shop.call('replace_words', { old_words: words, new_words: await createAccount(shop) });
  await screen.press('to-landing');
  await screen.press('door-purchases');
  await waitForList(screen);
  assert.match(screen.text(), /This browser is signed out/);

  const wordsOfNextPerson = await createAccount(shop);
  screen.type('words', wordsOfNextPerson);
  await screen.press('sign-in');
  assert.deepEqual(await codesIn(shop, wordsOfNextPerson), []);
});
