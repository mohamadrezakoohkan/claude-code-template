import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { inspect } from 'node:util';
import { wordList } from '../backend/accounts/word-list.ts';
import {
  callAtOnce,
  type CartResult,
  classId,
  countRows,
  ebookId,
  fillCart,
  mugId,
  notebookId,
  openTestShop,
  type OrderResult,
  paymentFor,
  placeOrder,
  placePaidOrder,
  type PurchasesResult,
  type TestShop,
  waitForBlockedRequests,
  whileLocked,
} from './test-shop.ts';

const doNotOpen = /^These words do not open an account\. /;

async function createAccount(shop: TestShop): Promise<string> {
  return (await shop.call<{ account_words: string }>('create_account')).account_words;
}

async function codesIn(shop: TestShop, account_words: string): Promise<string[]> {
  const { purchases } = await shop.call<PurchasesResult>('get_purchases', { account_words });
  return purchases.map((purchase) => purchase.purchase_code);
}

/** The accounts of this shop, in the order in which they were made. */
async function accountIds(shop: TestShop): Promise<string[]> {
  return (await shop.db.query<{ id: string }>('SELECT id FROM accounts ORDER BY id')).rows.map((row) => row.id);
}

test('the word list holds 2,048 different words of only a to z', () => {
  assert.equal(wordList.length, 2048);
  assert.equal(new Set(wordList).size, 2048);
  for (const word of wordList) assert.match(word, /^[a-z]+$/);
});

test('an account is eight words of the list, and words that somebody has or had are silently drawn again', async (t) => {
  const shop = await openTestShop(t);
  const first = [0, 1, 2, 3, 4, 5, 2047, 65535];
  const second = [7, 7, 7, 7, 7, 7, 7, 7];
  const third = [2048, 0, 0, 0, 0, 0, 0, 0];
  const draws = [first, first, second, first, second, third];
  t.mock.method(crypto, 'getRandomValues', (numbers: Uint16Array) => {
    numbers.set(draws.shift()!);
    return numbers;
  });

  const account = await shop.call<{ account_words: string }>('create_account');
  assert.equal(account.account_words, 'abandon ability able about above absent zoo zoo');
  const drawnAgain = await shop.call<{ account_words: string }>('create_account');
  const account_words = 'abstract abstract abstract abstract abstract abstract abstract abstract';
  assert.deepEqual(drawnAgain, { ...account, account_words }, 'nothing else is different');

  await shop.call('replace_words', { old_words: account.account_words, new_words: account_words });
  assert.equal(await createAccount(shop), 'abandon abandon abandon abandon abandon abandon abandon abandon');
  assert.equal(draws.length, 0);
});

test('one set of words opens every purchase in the account, newest first, each with what is in it', async (t) => {
  const shop = await openTestShop(t);
  const earlier = await placePaidOrder(shop, { [ebookId]: 1, [notebookId]: 2 });
  const account_words = await createAccount(shop);
  assert.deepEqual((await shop.call<PurchasesResult>('get_purchases', { account_words })).purchases, []);

  const { purchase_code } = await shop.call<CartResult>('create_cart', { account_words });
  const saved = await shop.call<PurchasesResult>('save_purchase', { account_words, purchase_code: earlier.purchase_code });
  assert.deepEqual(saved.purchases.map((purchase) => purchase.purchase_code), [earlier.purchase_code], 'the empty cart is left out');

  // An unpaid purchase shows its cart as it is now, also when it was checked out before.
  await shop.call('set_quantity', { purchase_code, product_id: ebookId, quantity: 1 });
  await shop.call('checkout', { purchase_code });
  await shop.call('set_time', { purchase_code, product_id: classId, start: '2027-01-05T10:00:00+01:00' });
  await shop.db.query(`UPDATE products SET price_euro_cents = price_euro_cents + 100, name = 'New ' || name`);
  await shop.db.query(`UPDATE payments SET paid_at = '2026-12-01T12:00:00Z'`);
  const { purchases, next_step } = await shop.call<PurchasesResult>('get_purchases', { account_words });
  assert.deepEqual(purchases, [
    {
      purchase_code,
      items: [{ product_name: 'New Class, 1 hour', quantity: 1 }, { product_name: 'New E-book', quantity: 1 }],
      total_euro_cents: 2900 + 590,
      paid_at_label: null,
      can_replace_code: true,
    },
    {
      purchase_code: earlier.purchase_code,
      items: [{ product_name: 'E-book', quantity: 1 }, { product_name: 'Notebook', quantity: 2 }],
      total_euro_cents: 490 + 2 * 650,
      paid_at_label: 'Tuesday 1 December 2026, 13:00:00, Madrid time (UTC+1)',
      can_replace_code: false,
    },
  ]);
  assert.match(next_step, /get_order.*get_cart/);

  // Repeating changes nothing, and the words say nothing about anybody else.
  const again = await shop.call<PurchasesResult>('save_purchase', { account_words, purchase_code: earlier.purchase_code });
  assert.deepEqual(again.purchases, purchases);
  assert.deepEqual(await codesIn(shop, await createAccount(shop)), []);
});

test('only the letters of the words count, in their order, and every wrong set gets the same answer', async (t) => {
  const shop = await openTestShop(t);
  const account_words = await createAccount(shop);
  const { purchase_code } = await fillCart(shop);
  await shop.call('save_purchase', { account_words, purchase_code });
  const words = account_words.split(' ');

  for (const typed of [
    account_words.toUpperCase(),
    `  ${words.join('\n')}\n`,
    `${words.join(', ')}.`,
    words.map((word, index) => `${index + 1}. ${word[0]!.toUpperCase()}${word.slice(1)}`).join('\r\n'),
    `“${words.join('\u00A0')}”`,
    words.join('\u200B-'), // a character that nobody sees, which chat apps add
    `${account_words}\0`,
  ]) {
    assert.deepEqual(await codesIn(shop, typed), [purchase_code], typed);
  }

  const replaced = await createAccount(shop);
  await shop.call('replace_words', { old_words: replaced, new_words: await createAccount(shop) });
  const swapped = [...words.slice(0, 6), words[7], words[6]].join(' ');
  const wrongWords = [
    words[6] === words[7] ? 'nonsense' : swapped,
    words.slice(0, 7).join(' '),
    `${account_words} ${words[7]}`,
    'nonsense',
    '',
    ' ',
    '\0',
    '12345678',
    '\u{1F381}\uD800',
    'zoo '.repeat(500_000),
    purchase_code,
    replaced,
  ];
  const log = t.mock.method(console, 'error', () => {});
  const cartsBefore = await countRows(shop, 'carts');
  const answers = new Set<string>();
  for (const wrong of wrongWords) {
    answers.add(await shop.callAndFail('get_purchases', { account_words: wrong }));
    answers.add(await shop.callAndFail('save_purchase', { account_words: wrong, purchase_code }));
    answers.add(await shop.callAndFail('create_cart', { account_words: wrong }));
    answers.add(await shop.callAndFail('replace_words', { old_words: wrong, new_words: account_words }));
    answers.add(await shop.callAndFail('replace_words', { old_words: account_words, new_words: wrong }));
    answers.add(await shop.callAndFail('replace_code', { account_words: wrong, purchase_code }));
  }
  assert.equal(answers.size, 1);
  assert.match([...answers][0]!, doNotOpen);
  assert.match([...answers][0]!, /without an account: call create_cart without account_words/);
  assert.equal(await countRows(shop, 'carts'), cartsBefore, 'no cart is made');
  assert.equal(log.mock.callCount(), 0, 'a mistake of the buyer is not a fault in the shop');
  assert.deepEqual(await codesIn(shop, account_words), [purchase_code]);
});

test('new words take over everything, and doing that again gives the same answer', async (t) => {
  const shop = await openTestShop(t);
  const [old_words, new_words, others] = [await createAccount(shop), await createAccount(shop), await createAccount(shop)];
  const { purchase_code } = await placePaidOrder(shop);
  const { purchase_code: unpaid } = await fillCart(shop);
  await shop.call('save_purchase', { account_words: old_words, purchase_code });
  await shop.call('save_purchase', { account_words: old_words, purchase_code: unpaid });

  // The same words twice would close the account for good.
  assert.match(await shop.callAndFail('replace_words', { old_words, new_words: old_words.toUpperCase() }), /Nothing was changed/);
  assert.deepEqual(await codesIn(shop, old_words), [unpaid, purchase_code]);

  const replaced = await shop.call<PurchasesResult>('replace_words', { old_words, new_words });
  assert.deepEqual(replaced.purchases.map((purchase) => purchase.purchase_code), [unpaid, purchase_code]);
  assert.match(replaced.next_step, /^The old words no longer open anything\. Tell the buyer: .*copied purchase codes.*still work\. Offer replace_code .*get_order/);
  assert.deepEqual(await shop.call('replace_words', { old_words, new_words }), replaced, 'when the first answer got lost');
  assert.match(await shop.callAndFail('get_purchases', { account_words: old_words }), doNotOpen);
  assert.match(await shop.callAndFail('replace_words', { old_words, new_words: others }), doNotOpen);

  // The purchase itself is as it was, and its code still works.
  assert.equal((await shop.call<OrderResult>('get_order', { purchase_code })).status, 'paid');

  await shop.call('replace_words', { old_words: new_words, new_words: others });
  assert.match(await shop.callAndFail('replace_words', { old_words, new_words }), doNotOpen);
  assert.deepEqual(await codesIn(shop, others), [unpaid, purchase_code]);
});

test('mixed-up words are refused: an account with nothing in it never takes the place of one with purchases', async (t) => {
  const shop = await openTestShop(t);
  const [filled, empty] = [await createAccount(shop), await createAccount(shop)];
  const { purchase_code } = await fillCart(shop);
  await shop.call('save_purchase', { account_words: filled, purchase_code });
  await shop.call('create_cart', { account_words: empty }); // with nothing in it, as in the list

  const mixedUp = { old_words: empty, new_words: filled };
  assert.match(await shop.callAndFail('replace_words', mixedUp), /they may be mixed up\. Nothing was changed\. If the new words are the right ones, sign out and sign in with them\. /);
  assert.deepEqual([await codesIn(shop, empty), await codesIn(shop, filled)], [[], [purchase_code]], 'both words still work');

  // The right way round it works. Then the same words again are the answer that got lost, and not mixed up.
  const replacement = { old_words: filled, new_words: empty };
  await shop.call('replace_words', replacement);
  await shop.call('replace_words', replacement);
  assert.deepEqual(await codesIn(shop, empty), [purchase_code]);

  // An account with nothing in it can have new words too.
  const [old_words, new_words] = [await createAccount(shop), await createAccount(shop)];
  await shop.call('replace_words', { old_words, new_words });
  assert.deepEqual(await codesIn(shop, new_words), []);
});

test('a purchase in two accounts stays in the other one when the words of one are replaced', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop);
  const [mine, yours, new_words] = [await createAccount(shop), await createAccount(shop), await createAccount(shop)];
  for (const account_words of [mine, yours, new_words]) await shop.call('save_purchase', { account_words, purchase_code });
  await shop.call('replace_words', { old_words: mine, new_words });
  assert.deepEqual(await codesIn(shop, yours), [purchase_code]);
  assert.deepEqual(await codesIn(shop, new_words), [purchase_code], 'also when it was there already');
});

test('new words take along the right to replace a code, also when the new account had the purchase already', async (t) => {
  const shop = await openTestShop(t);
  const [old_words, new_words, others] = [await createAccount(shop), await createAccount(shop), await createAccount(shop)];
  const contents = { [ebookId]: 1 };
  const onlyInOld = await fillCart(shop, contents, old_words);
  const savedInNew = await fillCart(shop, contents, old_words);
  const savedInOld = await fillCart(shop, contents, new_words);
  const startedElsewhere = await fillCart(shop, contents, others);
  await shop.call('save_purchase', { account_words: new_words, purchase_code: savedInNew.purchase_code });
  for (const { purchase_code } of [savedInOld, startedElsewhere]) await shop.call('save_purchase', { account_words: old_words, purchase_code });

  const { purchases } = await shop.call<PurchasesResult>('replace_words', { old_words, new_words });
  assert.deepEqual(
    purchases.map((purchase) => [purchase.purchase_code, purchase.can_replace_code]),
    [
      [startedElsewhere.purchase_code, false],
      [savedInOld.purchase_code, true],
      [savedInNew.purchase_code, true],
      [onlyInOld.purchase_code, true],
    ],
  );
  for (const { purchase_code } of [savedInOld, savedInNew, onlyInOld]) {
    assert.match(await shop.callAndFail('replace_code', { account_words: old_words, purchase_code }), doNotOpen);
    await shop.call('replace_code', { account_words: new_words, purchase_code });
  }
});

test('a replacement that fails halfway changes nothing, and can be tried again', async (t) => {
  const shop = await openTestShop(t);
  const [old_words, new_words] = [await createAccount(shop), await createAccount(shop)];
  const { purchase_code } = await fillCart(shop);
  await shop.call('save_purchase', { account_words: old_words, purchase_code });
  t.mock.method(console, 'error', () => {}); // the failure below is meant to be logged

  // Moving the purchases succeeds, then closing the old account fails.
  await shop.db.query('ALTER TABLE accounts ADD CONSTRAINT always_fails CHECK (replaced_by IS NULL)');
  assert.match(await shop.callAndFail('replace_words', { old_words, new_words }), /safe to try the same call again/);
  assert.deepEqual([await codesIn(shop, old_words), await codesIn(shop, new_words)], [[purchase_code], []]);

  await shop.db.query('ALTER TABLE accounts DROP CONSTRAINT always_fails');
  await shop.call('replace_words', { old_words, new_words });
  assert.deepEqual(await codesIn(shop, new_words), [purchase_code]);
});

// Both calls wait for the old account, in this order, and then go on one after the other.
for (const tool of ['create_cart', 'save_purchase'] as const) {
  for (const first of [tool, 'replace_words'] as const) {
    test(`${tool} and replace_words at once, ${first} first: the purchase is in the new account, or refused`, async (t) => {
      const shop = await openTestShop(t);
      const [old_words, new_words] = [await createAccount(shop), await createAccount(shop)];
      const { purchase_code: earlier } = await fillCart(shop);
      const purchase = {
        tool,
        args: tool === 'create_cart' ? { account_words: old_words } : { account_words: old_words, purchase_code: earlier },
      };
      const replacement = { tool: 'replace_words', args: { old_words, new_words } };

      const answers = await callAtOnce<{ purchase_code?: string }>(
        shop,
        { table: 'accounts', id: (await accountIds(shop))[0]! },
        first === tool ? [purchase, replacement] : [replacement, purchase],
      );
      const [purchased, replaced] = first === tool ? answers : answers.toReversed();
      assert.equal(replaced!.refusal, undefined);

      if (first === 'replace_words') {
        assert.match(purchased!.refusal!, doNotOpen);
        assert.equal(await countRows(shop, 'carts'), 1, 'no cart is made');
        assert.equal(await countRows(shop, 'account_purchases'), 0, 'a refused call changes nothing');
      } else {
        const purchase_code = purchased!.result!.purchase_code ?? earlier;
        await shop.call('set_quantity', { purchase_code, product_id: ebookId, quantity: 1 });
        assert.deepEqual(await codesIn(shop, new_words), [purchase_code]);
      }
    });
  }
}

test('two replacements at once: the same one twice succeeds, and of two different ones the first wins', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop);
  for (const isTheSame of [true, false]) {
    const [old_words, new_words, others] = [await createAccount(shop), await createAccount(shop), await createAccount(shop)];
    await shop.call('save_purchase', { account_words: old_words, purchase_code });
    const [first, second] = await callAtOnce<PurchasesResult>(shop, { table: 'accounts', id: (await accountIds(shop)).at(-3)! }, [
      { tool: 'replace_words', args: { old_words, new_words } },
      { tool: 'replace_words', args: { old_words, new_words: isTheSame ? new_words : others } },
    ]);
    assert.equal(first!.result?.purchases.length, 1);
    if (isTheSame) assert.deepEqual(second, first);
    else assert.match(second!.refusal!, doNotOpen);
    assert.deepEqual(await codesIn(shop, new_words), [purchase_code]);
    assert.deepEqual(await codesIn(shop, others), [], 'these words still open their own account');
  }
});

test('two accounts that replace each other at once: one of them stays open and has everything', async (t) => {
  const shop = await openTestShop(t);
  const accounts = [await createAccount(shop), await createAccount(shop)] as const;
  const codes = [(await fillCart(shop)).purchase_code, (await fillCart(shop)).purchase_code] as const;
  for (const index of [0, 1] as const) await shop.call('save_purchase', { account_words: accounts[index], purchase_code: codes[index] });

  // Each call needs both accounts. If each took its own old one first, neither could go on.
  const [firstId, secondId] = await accountIds(shop);
  const calls = await whileLocked(shop.db, { table: 'accounts', id: firstId! }, () =>
    whileLocked(shop.db, { table: 'accounts', id: secondId! }, async () => {
      const calls = [accounts, accounts.toReversed()].map(([old_words, new_words]) =>
        shop.attempt<PurchasesResult>('replace_words', { old_words, new_words }),
      );
      await waitForBlockedRequests(shop.db, 2);
      return calls;
    }),
  );
  const answers = await Promise.all(calls);
  const winner = answers.findIndex((answer) => answer.result);
  assert.match(answers[1 - winner]!.refusal!, doNotOpen);
  const open = accounts[1 - winner]!; // the new words of the call that succeeded
  assert.deepEqual(await codesIn(shop, open), [codes[1], codes[0]]);
});

test('a payment during a replacement succeeds, whichever is first, and is in the new account', async (t) => {
  const shop = await openTestShop(t);
  for (const paysFirst of [true, false]) {
    const [old_words, new_words] = [await createAccount(shop), await createAccount(shop)];
    const order = await placeOrder(shop, { [notebookId]: 1 });
    const { purchase_code } = order;
    const { purchase_code: another } = await fillCart(shop);
    for (const code of [purchase_code, another]) await shop.call('save_purchase', { account_words: old_words, purchase_code: code });
    const payment = { tool: 'pay_order', args: paymentFor(order) };
    const replacement = { tool: 'replace_words', args: { old_words, new_words } };

    // The first call is held up halfway: the payment has its cart and waits for the notebook, or the replacement
    // has the purchase that is being paid and waits for the other one. Then the second call arrives.
    const answers = await callAtOnce(
      shop,
      paysFirst ? { table: 'products', id: notebookId } : { table: 'carts', code: another },
      paysFirst ? [payment, replacement] : [replacement, payment],
    );
    for (const { refusal } of answers) assert.equal(refusal, undefined);

    const { purchases } = await shop.call<PurchasesResult>('get_purchases', { account_words: new_words });
    assert.deepEqual(purchases.map((purchase) => [purchase.purchase_code, purchase.paid_at_label !== null]), [
      [another, false],
      [purchase_code, true],
    ]);
  }
});

test('the words are nowhere in the database, the log of the shop or a later answer', async (t) => {
  const shop = await openTestShop(t);
  const [old_words, new_words] = [await createAccount(shop), await createAccount(shop)];
  const log = t.mock.method(console, 'error', () => {});
  const answers: unknown[] = [];
  const ask = async (tool: string, args: Record<string, unknown>) => answers.push(await shop.attempt(tool, args));

  const { purchase_code } = await fillCart(shop, { [mugId]: 1 }, old_words);
  const useEveryTool = async () => {
    await ask('create_cart', { account_words: old_words });
    await ask('save_purchase', { account_words: old_words, purchase_code });
    await ask('get_purchases', { account_words: old_words });
    await ask('replace_code', { account_words: old_words, purchase_code });
    await ask('replace_words', { old_words, new_words: old_words });
    await ask('replace_words', { old_words, new_words });
    await ask('get_purchases', { account_words: new_words });
    await ask('get_purchases', { account_words: old_words });
    await ask('get_purchases', { account_words: [new_words] });
    await ask('get_purchases', { account_words: new_words, words: new_words });
  };
  await useEveryTool();
  const stored: unknown[] = [];
  const { rows: tables } = await shop.db.query(`SELECT quote_ident(tablename) AS name FROM pg_tables WHERE schemaname = 'public'`);
  for (const { name } of tables) stored.push((await shop.db.query(`SELECT ${name}::text AS row FROM ${name}`)).rows);

  assert.equal(log.mock.callCount(), 0);
  await shop.db.query('ALTER TABLE accounts RENAME TO lost_accounts');
  await useEveryTool(); // now everything fails, and the shop logs why
  assert.ok(log.mock.callCount() > 0);

  const lettersOf = (value: unknown) => inspect(value, { depth: Infinity, maxStringLength: Infinity, maxArrayLength: Infinity }).toLowerCase().replace(/[^a-z]/g, '');
  const places = { stored, answers, log: log.mock.calls.map((call) => call.arguments) };
  for (const [place, content] of Object.entries(places)) {
    for (const words of [old_words, new_words]) assert.ok(!lettersOf(content).includes(lettersOf(words).slice(0, 20)), place);
  }

  // What the shop keeps is the fingerprint, and nothing else about the words.
  const fingerprints = await shop.db.query('SELECT words_fingerprint FROM lost_accounts ORDER BY id');
  assert.deepEqual(
    fingerprints.rows.map((row) => row.words_fingerprint.toString('hex')),
    [old_words, new_words].map((words) => createHash('sha256').update(words.replaceAll(' ', '')).digest('hex')),
  );
});
