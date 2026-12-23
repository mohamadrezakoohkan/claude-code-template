// A new code for a purchase: who can get one, what happens to other accounts, and what happens when two calls come at once.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  callAtOnce,
  type CartResult,
  classId,
  type CodeResult,
  countRows,
  ebookId,
  fillCart,
  letTimePass,
  notebookId,
  openTestShop,
  type OrderResult,
  paymentFor,
  placeOrder,
  placePaidOrder,
  type PurchasesResult,
  type TestShop,
} from './test-shop.ts';

const wasReplaced = /^This purchase code was replaced/;
const notStartedHere = /^Only the account that this purchase was started in can get a new code for it\. Nothing was changed\. /;
const oneEbook = { [ebookId]: 1 };

async function createAccount(shop: TestShop): Promise<string> {
  return (await shop.call<{ account_words: string }>('create_account')).account_words;
}

/** The purchases of an account, each as [its code, whether the account can replace that code]. */
async function listOf(shop: TestShop, account_words: string): Promise<[string, boolean][]> {
  const { purchases } = await shop.call<PurchasesResult>('get_purchases', { account_words });
  return purchases.map((purchase) => [purchase.purchase_code, purchase.can_replace_code]);
}

async function replaceCode(shop: TestShop, account_words: string, purchase_code: string): Promise<string> {
  return (await shop.call<CodeResult>('replace_code', { account_words, purchase_code })).purchase_code;
}

test('an agent buys all three types in an account, and receives them with the new code', async (t) => {
  const shop = await openTestShop(t);
  const account_words = await createAccount(shop);
  const { purchase_code: oldCode } = await shop.call<CartResult>('create_cart', { account_words });
  await shop.call('set_quantity', { purchase_code: oldCode, product_id: ebookId, quantity: 1 });
  await shop.call('set_quantity', { purchase_code: oldCode, product_id: notebookId, quantity: 2 });
  await shop.call('set_time', { purchase_code: oldCode, product_id: classId, start: '2027-01-05T10:00:00+01:00' });
  const order = await shop.call<OrderResult>('checkout', { purchase_code: oldCode, pickup_point_id: 'north-station' });
  await shop.call('pay_order', paymentFor(order));

  const { purchases } = await shop.call<PurchasesResult>('get_purchases', { account_words });
  assert.equal(purchases[0]!.can_replace_code, true);
  const purchase_code = await replaceCode(shop, account_words, purchases[0]!.purchase_code);
  assert.notEqual(purchase_code, oldCode);

  assert.match((await shop.call<{ content: string }>('get_file', { purchase_code, product_id: ebookId })).content, /HOW THIS SHOP WORKS/);
  assert.match(await shop.callAndFail('collect_parcel', { purchase_code }), /still on its way/);
  await letTimePass(shop, 60);
  const received = await shop.call<OrderResult>('collect_parcel', { purchase_code });
  assert.deepEqual(received.items.map((item) => item.status), ['booked', 'ready_to_download', 'collected']);
  assert.match(received.items[0]!.next_action, /show your code: the purchase_code of this order/);
  assert.equal(received.purchase_code, purchase_code, 'the code to show at the class');
});

test('only the account that a purchase was started in can replace its code, and a refusal changes nothing', async (t) => {
  const shop = await openTestShop(t, { secondsUntilReady: 0 });
  const [buyer, copier, stranger] = [await createAccount(shop), await createAccount(shop), await createAccount(shop)];
  const { purchase_code: startedHere } = await placePaidOrder(shop, oneEbook, buyer);
  const { purchase_code: savedLater } = await placePaidOrder(shop, oneEbook);
  for (const account_words of [buyer, copier]) {
    for (const purchase_code of [startedHere, savedLater]) await shop.call('save_purchase', { account_words, purchase_code });
  }
  const readAll = async () => ({
    lists: [await listOf(shop, buyer), await listOf(shop, copier), await listOf(shop, stranger)],
    orders: [await shop.call('get_order', { purchase_code: startedHere }), await shop.call('get_order', { purchase_code: savedLater })],
  });
  const before = await readAll();
  assert.deepEqual(before.lists, [[[savedLater, false], [startedHere, true]], [[savedLater, false], [startedHere, false]], []]);

  for (const [account_words, purchase_code] of [
    [copier, startedHere],
    [stranger, startedHere],
    [copier, savedLater],
    [buyer, savedLater],
  ]) {
    assert.match(await shop.callAndFail('replace_code', { account_words, purchase_code }), notStartedHere);
  }
  assert.deepEqual(await readAll(), before);
});

test('a new code takes the purchase out of every other account, and whoever gets the new code can add it again', async (t) => {
  const shop = await openTestShop(t);
  const [buyer, partner, copier] = [await createAccount(shop), await createAccount(shop), await createAccount(shop)];
  const { purchase_code: oldCode } = await fillCart(shop, oneEbook, buyer);
  const { purchase_code: another } = await fillCart(shop, oneEbook, partner);
  for (const account_words of [partner, copier]) await shop.call('save_purchase', { account_words, purchase_code: oldCode });

  const purchase_code = await replaceCode(shop, buyer, oldCode);
  assert.deepEqual(await listOf(shop, buyer), [[purchase_code, true]]);
  assert.deepEqual(await listOf(shop, copier), []);
  assert.deepEqual(await listOf(shop, partner), [[another, true]], 'only this purchase leaves');

  assert.match(await shop.callAndFail('save_purchase', { account_words: partner, purchase_code: oldCode }), wasReplaced);
  await shop.call('save_purchase', { account_words: partner, purchase_code });
  assert.deepEqual(await listOf(shop, partner), [[another, true], [purchase_code, false]]);
  assert.deepEqual(await listOf(shop, buyer), [[purchase_code, true]]);
});

test('repeating with an old code gives the code that works now, but only in the account that the purchase was started in', async (t) => {
  const shop = await openTestShop(t);
  const [buyer, partner, stranger] = [await createAccount(shop), await createAccount(shop), await createAccount(shop)];
  const { purchase_code: first } = await fillCart(shop, oneEbook, buyer);
  const second = await replaceCode(shop, buyer, first);
  const repeated = await shop.call<CodeResult>('replace_code', { account_words: buyer, purchase_code: first });
  assert.equal(repeated.purchase_code, second);
  assert.match(repeated.next_step, /was replaced already, maybe by your own earlier call.*the one that works now/);
  await shop.call('get_cart', { purchase_code: second });

  const third = await replaceCode(shop, buyer, second);
  assert.equal(new Set([first, second, third]).size, 3);
  for (const oldCode of [first, second]) assert.equal(await replaceCode(shop, buyer, oldCode), third);
  assert.deepEqual(await listOf(shop, buyer), [[third, true]]);

  await shop.call('save_purchase', { account_words: partner, purchase_code: third });
  for (const account_words of [partner, stranger]) {
    for (const purchase_code of [first, second]) {
      const refusal = await shop.callAndFail('replace_code', { account_words, purchase_code });
      assert.match(refusal, wasReplaced);
      assert.ok(!refusal.includes(third));
    }
  }
});

test('replacing a code that fails halfway changes nothing, and can be tried again', async (t) => {
  const shop = await openTestShop(t);
  const [buyer, partner] = [await createAccount(shop), await createAccount(shop)];
  const { purchase_code: oldCode } = await fillCart(shop, oneEbook, buyer);
  await shop.call('save_purchase', { account_words: partner, purchase_code: oldCode });
  t.mock.method(console, 'error', () => {}); // the failure below is meant to be logged

  // Giving the cart a new code succeeds, then taking it out of the other account fails.
  await shop.db.query(`
    CREATE FUNCTION always_fails() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE 'always fails'; END $$;
    CREATE TRIGGER always_fails BEFORE DELETE ON account_purchases EXECUTE FUNCTION always_fails();
  `);
  assert.match(await shop.callAndFail('replace_code', { account_words: buyer, purchase_code: oldCode }), /safe to try the same call again/);
  assert.equal(await countRows(shop, 'replaced_codes'), 0);
  assert.deepEqual(await listOf(shop, buyer), [[oldCode, true]]);
  assert.deepEqual(await listOf(shop, partner), [[oldCode, false]]);
  await shop.call('get_cart', { purchase_code: oldCode });

  await shop.db.query('DROP TRIGGER always_fails ON account_purchases');
  const newCode = await replaceCode(shop, buyer, oldCode);
  assert.deepEqual(await listOf(shop, buyer), [[newCode, true]]);
  assert.deepEqual(await listOf(shop, partner), []);
});

// In every test below, the first call waits for the cart, and the second one arrives while it does.

for (const first of ['replace_code', 'save_purchase'] as const) {
  test(`replace_code and save_purchase of another account at once, ${first} first: it ends up in no other account`, async (t) => {
    const shop = await openTestShop(t);
    const [buyer, copier] = [await createAccount(shop), await createAccount(shop)];
    const { purchase_code: oldCode } = await fillCart(shop, oneEbook, buyer);
    const replacement = { tool: 'replace_code', args: { account_words: buyer, purchase_code: oldCode } };
    const saving = { tool: 'save_purchase', args: { account_words: copier, purchase_code: oldCode } };

    const answers = await callAtOnce<{ purchase_code?: string }>(
      shop,
      { table: 'carts', code: oldCode },
      first === 'replace_code' ? [replacement, saving] : [saving, replacement],
    );
    const [replaced, saved] = first === 'replace_code' ? answers : answers.toReversed();
    const newCode = replaced!.result!.purchase_code!;
    if (first === 'replace_code') assert.match(saved!.refusal!, wasReplaced);
    else assert.equal(saved!.refusal, undefined);
    assert.ok(!JSON.stringify(saved).includes(newCode));
    assert.deepEqual(await listOf(shop, copier), []);
    assert.deepEqual(await listOf(shop, buyer), [[newCode, true]]);
  });
}

for (const first of ['replace_code', 'replace_words'] as const) {
  test(`replace_code and replace_words of another account at once, ${first} first: it is not in the new account either`, async (t) => {
    const shop = await openTestShop(t);
    const [buyer, old_words, new_words] = [await createAccount(shop), await createAccount(shop), await createAccount(shop)];
    const { purchase_code: oldCode } = await fillCart(shop, oneEbook, buyer);
    const { purchase_code: another } = await fillCart(shop, oneEbook, old_words);
    await shop.call('save_purchase', { account_words: old_words, purchase_code: oldCode });
    const replacement = { tool: 'replace_code', args: { account_words: buyer, purchase_code: oldCode } };
    const newWords = { tool: 'replace_words', args: { old_words, new_words } };

    const answers = await callAtOnce<{ purchase_code?: string }>(
      shop,
      { table: 'carts', code: oldCode },
      first === 'replace_code' ? [replacement, newWords] : [newWords, replacement],
    );
    const [replaced, moved] = first === 'replace_code' ? answers : answers.toReversed();
    const newCode = replaced!.result!.purchase_code!;
    assert.equal(moved!.refusal, undefined);
    assert.ok(!JSON.stringify(moved).includes(newCode));
    assert.deepEqual(await listOf(shop, new_words), [[another, true]]);
    assert.deepEqual(await listOf(shop, buyer), [[newCode, true]]);
  });
}

for (const first of ['replace_code', 'pay_order'] as const) {
  test(`replace_code and pay_order at once, ${first} first: the order is paid once, or refused and not paid`, async (t) => {
    const shop = await openTestShop(t);
    const account_words = await createAccount(shop);
    const order = await placeOrder(shop, oneEbook, account_words);
    const replacement = { tool: 'replace_code', args: { account_words, purchase_code: order.purchase_code } };
    const payment = { tool: 'pay_order', args: paymentFor(order) };

    const answers = await callAtOnce<{ purchase_code: string }>(
      shop,
      { table: 'carts', code: order.purchase_code },
      first === 'replace_code' ? [replacement, payment] : [payment, replacement],
    );
    const [replaced, paid] = first === 'replace_code' ? answers : answers.toReversed();
    const { purchase_code } = replaced!.result!;
    if (first === 'replace_code') {
      assert.match(paid!.refusal!, wasReplaced);
      assert.equal(await countRows(shop, 'payments'), 0);
      await shop.call('pay_order', { ...paymentFor(order), purchase_code }); // without another checkout
    } else if (paid!.refusal) {
      assert.match(paid!.refusal, wasReplaced, 'it was paid, but the code was replaced before the answer was read');
    }
    assert.equal(await countRows(shop, 'payments'), 1);
    assert.equal((await shop.call<OrderResult>('get_order', { purchase_code })).status, 'paid');
  });
}

test('replace_code twice at once gives one new code', async (t) => {
  const shop = await openTestShop(t);
  const account_words = await createAccount(shop);
  const { purchase_code: oldCode } = await fillCart(shop, oneEbook, account_words);
  const replacement = { tool: 'replace_code', args: { account_words, purchase_code: oldCode } };

  const [first, second] = await callAtOnce<CodeResult>(shop, { table: 'carts', code: oldCode }, [replacement, replacement]);
  assert.equal(first!.refusal, undefined);
  assert.equal(second!.result?.purchase_code, first!.result!.purchase_code);
  assert.equal(await countRows(shop, 'replaced_codes'), 1);
  assert.deepEqual(await listOf(shop, account_words), [[first!.result!.purchase_code, true]]);
});
