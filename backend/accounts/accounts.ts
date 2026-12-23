import type { Pool, PoolClient } from 'pg';
import { inTransaction } from '../../database/connection.ts';
import { BuyerError } from '../buyer-error.ts';
import { createCart, giveNewCode, lockCart, totalOf } from '../cart/cart.ts';
import { wordList } from './word-list.ts';

/** A cart with its order, as the list of an account shows it. */
export type Purchase = {
  purchase_code: string;
  items: { product_name: string; quantity: number }[];
  total_euro_cents: number;
  /** null until the order is paid. */
  paid_at: Date | null;
  /** True when the purchase was started in this account. */
  can_replace_code: boolean;
};

/** Makes a new, empty account and returns its words. The shop itself keeps only their fingerprint. */
export async function createAccount(db: Pool): Promise<string> {
  while (true) {
    const words = drawWords();
    const account = await db.query(
      'INSERT INTO accounts (words_fingerprint) VALUES ($1) ON CONFLICT (words_fingerprint) DO NOTHING RETURNING id',
      [await fingerprintOf(words)],
    );
    if (account.rows.length > 0) return words;
    // Somebody has these words already, or had them once. Nobody hears that: the next draw has others.
  }
}

/** Creates a cart that is in the account from the start, and returns its code. */
export async function createCartInAccount(db: Pool, typedWords: string): Promise<string> {
  const fingerprint = await fingerprintOf(typedWords);
  return inTransaction(db, async (transaction) => {
    await lockAccounts(transaction, [fingerprint]);
    const accountId = await findOpenAccount(transaction, fingerprint);
    const purchaseCode = await createCart(transaction);
    await addPurchase(transaction, accountId, purchaseCode, true);
    return purchaseCode;
  });
}

/** Puts a purchase in the account. This takes it out of no other account. Repeating this changes nothing. */
export async function savePurchase(db: Pool, typedWords: string, purchaseCode: string): Promise<void> {
  const fingerprint = await fingerprintOf(typedWords);
  await inTransaction(db, async (transaction) => {
    await lockAccounts(transaction, [fingerprint]);
    const accountId = await findOpenAccount(transaction, fingerprint);
    await addPurchase(transaction, accountId, purchaseCode, false);
  });
}

/**
 * Gives a purchase a new code, and takes it out of every other account. Only the account that it was started in can do
 * that: then nobody else had the code before, so somebody who copied it can never lock the buyer out. Repeating this
 * with the old code gives the code that works now, so a buyer whose answer got lost can do it again.
 */
export async function replaceCode(
  db: Pool,
  typedWords: string,
  purchaseCode: string,
): Promise<{ purchase_code: string; is_new: boolean }> {
  const fingerprint = await fingerprintOf(typedWords);
  return inTransaction(db, async (transaction) => {
    await lockAccounts(transaction, [fingerprint]);
    const accountId = await findOpenAccount(transaction, fingerprint);
    const replaced = await transaction.query<{ code: string }>(
      `SELECT carts.code FROM replaced_codes
       JOIN carts ON carts.id = replaced_codes.cart_id
       JOIN account_purchases ON account_purchases.cart_id = carts.id
       WHERE replaced_codes.code = $1 AND account_purchases.account_id = $2 AND account_purchases.is_started_here`,
      [purchaseCode, accountId],
    );
    if (replaced.rows[0]) return { purchase_code: replaced.rows[0].code, is_new: false };

    const cart = await lockCart(transaction, purchaseCode);
    const startedHere = await transaction.query(
      'SELECT 1 FROM account_purchases WHERE account_id = $1 AND cart_id = $2 AND is_started_here',
      [accountId, cart.id],
    );
    if (startedHere.rows.length === 0) {
      throw new BuyerError(
        'Only the account that this purchase was started in can get a new code for it. Nothing was changed.',
        'If the buyer has other words, try those. A purchase that create_cart started without account_words keeps its purchase_code for good.',
      );
    }
    const newCode = await giveNewCode(transaction, cart.id, purchaseCode);
    // The list of an account shows the code of today, so in another account it would show the new one.
    await transaction.query('DELETE FROM account_purchases WHERE cart_id = $1 AND account_id <> $2', [cart.id, accountId]);
    return { purchase_code: newCode, is_new: true };
  });
}

/**
 * Puts every purchase of the old account in the new one, and closes the old one for good. Repeating this changes
 * nothing, so a buyer whose answer got lost can do it again.
 */
export async function replaceWords(db: Pool, typedOldWords: string, typedNewWords: string): Promise<void> {
  const oldFingerprint = await fingerprintOf(typedOldWords);
  const newFingerprint = await fingerprintOf(typedNewWords);
  await inTransaction(db, async (transaction) => {
    await lockAccounts(transaction, [oldFingerprint, newFingerprint]);
    const newAccountId = await findOpenAccount(transaction, newFingerprint);
    const isDone = await transaction.query('SELECT 1 FROM accounts WHERE words_fingerprint = $1 AND replaced_by = $2', [
      oldFingerprint,
      newAccountId,
    ]);
    if (isDone.rows.length > 0) return;

    const oldAccountId = await findOpenAccount(transaction, oldFingerprint);
    if (oldAccountId === newAccountId) {
      throw new BuyerError(
        'The new words are the same as the old ones. Nothing was changed.',
        'Call create_account for new words, then replace_words with the old and the new ones.',
      );
    }
    // First wait for every code that is being replaced right now. That may take its purchase out of the old account, and
    // only a query that starts after this one sees it.
    await transaction.query(
      `SELECT 1 FROM carts WHERE id IN (SELECT cart_id FROM account_purchases WHERE account_id = $1)
       ORDER BY id FOR UPDATE`,
      [oldAccountId],
    );
    const isEmpty = async (accountId: string) => (await listPurchases(transaction, accountId)).length === 0;
    if ((await isEmpty(oldAccountId)) && !(await isEmpty(newAccountId))) {
      throw new BuyerError(
        'The old words open an account with nothing in it, and the new words open one with purchases, so they may be mixed up. Nothing was changed. If the new words are the right ones, sign out and sign in with them.',
        'Ask the buyer which words are the newest. The words that open the purchases can stay as they are: nothing has to be moved to them.',
      );
    }
    await transaction.query(
      `INSERT INTO account_purchases (account_id, cart_id, is_started_here)
       SELECT $2, cart_id, is_started_here FROM account_purchases WHERE account_id = $1
       ON CONFLICT (account_id, cart_id) DO UPDATE SET
         is_started_here = account_purchases.is_started_here OR excluded.is_started_here`,
      [oldAccountId, newAccountId],
    );
    await transaction.query('UPDATE accounts SET replaced_by = $2 WHERE id = $1', [oldAccountId, newAccountId]);
  });
}

/** Lists the purchases of the account that these words open. */
export async function getPurchases(db: Pool, typedWords: string): Promise<Purchase[]> {
  return listPurchases(db, await findOpenAccount(db, await fingerprintOf(typedWords)));
}

/**
 * Lists the purchases of the account that hold something, newest first. A paid one shows what was bought. Any other
 * shows its cart as it is now, with the prices of today.
 */
async function listPurchases(db: Pool | PoolClient, accountId: string): Promise<Purchase[]> {
  // One query, so that a payment at this moment cannot show a purchase twice or not at all.
  const rows = await db.query<{
    purchase_code: string;
    paid_at: Date | null;
    can_replace_code: boolean;
    product_name: string;
    quantity: number;
    price_euro_cents: number;
  }>(
    `SELECT carts.code AS purchase_code, payments.paid_at, account_purchases.is_started_here AS can_replace_code,
       items.product_name, items.quantity, items.price_euro_cents
     FROM account_purchases
     JOIN carts ON carts.id = account_purchases.cart_id
     LEFT JOIN orders ON orders.cart_id = carts.id
     LEFT JOIN payments ON payments.order_id = orders.id
     CROSS JOIN LATERAL (
       SELECT product_name, quantity, price_euro_cents
       FROM order_items
       WHERE order_id = payments.order_id
       UNION ALL
       SELECT products.name, cart_items.quantity, products.price_euro_cents
       FROM cart_items
       JOIN products ON products.id = cart_items.product_id
       WHERE cart_items.cart_id = carts.id AND payments.order_id IS NULL
     ) AS items
     WHERE account_purchases.account_id = $1
     ORDER BY carts.id DESC, items.product_name`,
    [accountId],
  );
  const purchases = Map.groupBy(rows.rows, (row) => row.purchase_code);
  return [...purchases].map(([purchase_code, items]) => ({
    purchase_code,
    items: items.map(({ product_name, quantity }) => ({ product_name, quantity })),
    total_euro_cents: totalOf(items),
    paid_at: items[0]!.paid_at,
    can_replace_code: items[0]!.can_replace_code,
  }));
}

/** Eight words, each drawn at random from the whole list: 88 random bits. */
function drawWords(): string {
  // The 2,048 words fit in the 65,536 values of such a number without a rest, so every word has the same chance.
  const numbers = crypto.getRandomValues(new Uint16Array(8));
  return Array.from(numbers, (number) => wordList[number % wordList.length]).join(' ');
}

/**
 * The SHA-256 fingerprint of these words. Only their letters count, in their order, however somebody typed them. Unlike
 * a password that somebody chose, the words are too random to guess, so this needs no salt and no slow function.
 */
async function fingerprintOf(typedWords: string): Promise<Uint8Array> {
  const letters = typedWords.toLowerCase().replace(/[^a-z]/g, '');
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(letters)));
}

/**
 * Makes every other change of these accounts wait until this transaction ends. Each of them starts here, and locks the
 * accounts and only then any cart. ORDER BY id guarantees that all of them lock two accounts in the same order. Without
 * it, two of them could each wait for the other. Keep it: that happens so rarely that no test notices when it is gone.
 *
 * Whoever changes which accounts have a purchase locks its cart, after the accounts.
 */
async function lockAccounts(transaction: PoolClient, fingerprints: Uint8Array[]): Promise<void> {
  await transaction.query('SELECT 1 FROM accounts WHERE words_fingerprint = ANY($1) ORDER BY id FOR UPDATE', [fingerprints]);
}

/** Finds the account that these words open. In a transaction, lock it first: its words may just have been replaced. */
async function findOpenAccount(db: Pool | PoolClient, fingerprint: Uint8Array): Promise<string> {
  const account = await db.query<{ id: string }>(
    'SELECT id FROM accounts WHERE words_fingerprint = $1 AND replaced_by IS NULL',
    [fingerprint],
  );
  if (!account.rows[0]) {
    throw new BuyerError(
      'These words do not open an account.',
      'Ask the buyer for all eight words, in their order, and for the newest ones if they were ever replaced. ' +
        'Everything can also be bought without an account: call create_cart without account_words.',
    );
  }
  return account.rows[0].id;
}

async function addPurchase(
  transaction: PoolClient,
  accountId: string,
  purchaseCode: string,
  isStartedHere: boolean,
): Promise<void> {
  const cart = await lockCart(transaction, purchaseCode);
  await transaction.query(
    'INSERT INTO account_purchases (account_id, cart_id, is_started_here) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
    [accountId, cart.id, isStartedHere],
  );
}
