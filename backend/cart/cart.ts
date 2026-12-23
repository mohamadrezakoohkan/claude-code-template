import { randomBytes } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { inTransaction } from '../../database/connection.ts';
import { BuyerError } from '../buyer-error.ts';
import { findProduct, type Product, type ProductType } from '../catalog/products.ts';
import { refuseWrongTime } from '../delivery/service-times.ts';
import type { Clock } from '../delivery/shop-time.ts';

/** One product in a cart or an order. The price is for one piece. */
export type Item = {
  product_id: string;
  product_name: string;
  type: ProductType;
  quantity: number;
  price_euro_cents: number;
  /** The time the buyer chose and where to go. null for every product that is not a service. */
  service_start: Date | null;
  service_place: string | null;
};

export type Cart = {
  purchase_code: string;
  items: Item[];
  total_euro_cents: number;
};

type CartState = {
  id: string;
  /** Goes up each time the content of the cart changes. */
  version: number;
  is_paid: boolean;
};

/**
 * Returns the code of a new, empty cart. Nobody can guess it (128 random bits), and whoever has it can use
 * the cart and the order the cart becomes, until the code is replaced.
 */
export async function createCart(db: Pool | PoolClient): Promise<string> {
  const purchaseCode = drawCode();
  await db.query('INSERT INTO carts (code) VALUES ($1)', [purchaseCode]);
  return purchaseCode;
}

/** Gives a cart that is locked a new code, and returns it. From then on the old code opens nothing. */
export async function giveNewCode(transaction: PoolClient, cartId: string, oldCode: string): Promise<string> {
  const newCode = drawCode();
  await transaction.query('INSERT INTO replaced_codes (code, cart_id) VALUES ($1, $2)', [oldCode, cartId]);
  // The version stays: what is in the cart does not change, so the last checkout can still be paid.
  await transaction.query('UPDATE carts SET code = $2 WHERE id = $1', [cartId, newCode]);
  return newCode;
}

function drawCode(): string {
  return `purchase_${randomBytes(16).toString('hex')}`;
}

/** Sets how many of a product the cart holds. 0 removes the product. */
export async function setQuantity(db: Pool, purchaseCode: string, productId: string, quantity: number): Promise<void> {
  await inTransaction(db, async (transaction) => {
    const cart = await lockUnpaidCart(transaction, purchaseCode);

    const product = await findProduct(transaction, productId);
    if (quantity > 0) await refuseNoLongerForSale(transaction, cart, product);
    if (product.type === 'service' && quantity > 0) {
      throw new BuyerError(
        `"${product.name}" is a service, so it needs a time instead of a quantity. The cart was not changed.`,
        'Call find_times to see its free times, then set_time with one of them. Only quantity 0 works here: it removes the service.',
      );
    }
    if (product.type === 'digital' && quantity > 1) {
      throw new BuyerError(
        `"${product.name}" is a digital product, so one is enough. The cart was not changed.`,
        'Use quantity 1, or 0 to remove it.',
      );
    }
    if (product.stock === 0 && quantity > 0) {
      throw new BuyerError(
        `"${product.name}" is sold out. The cart was not changed.`,
        'Call find_products to see what else is for sale. If the cart holds this product, call set_quantity with quantity 0 to remove it.',
      );
    }
    if (product.stock !== null && quantity > product.stock) {
      throw new BuyerError(
        `"${product.name}" has only ${product.stock} left. The cart was not changed.`,
        `Use a quantity from 0 to ${product.stock}; 0 removes the product.`,
      );
    }

    await saveItem(transaction, cart, productId, quantity, null);
  });
}

/** Puts a service in the cart at this time. If the cart already holds the service, the time is replaced. */
export async function setTime(db: Pool, purchaseCode: string, productId: string, start: Date, now: Clock): Promise<void> {
  await inTransaction(db, async (transaction) => {
    const cart = await lockUnpaidCart(transaction, purchaseCode);
    const product = await findProduct(transaction, productId);
    await refuseNoLongerForSale(transaction, cart, product);
    await refuseWrongTime(transaction, product, start, now);
    await saveItem(transaction, cart, productId, 1, start);
  });
}

/** Refuses to put a product in a cart when it is no longer for sale. A cart that already holds it can still change it. */
async function refuseNoLongerForSale(transaction: PoolClient, cart: CartState, product: Product): Promise<void> {
  const allowed = await transaction.query(
    `SELECT 1 FROM products
     WHERE id = $2 AND (is_for_sale OR EXISTS (SELECT 1 FROM cart_items WHERE cart_id = $1 AND product_id = $2))`,
    [cart.id, product.product_id],
  );
  if (allowed.rows.length === 0) {
    throw new BuyerError(
      `"${product.name}" is no longer for sale. The cart was not changed.`,
      'Call find_products to see what is for sale.',
    );
  }
}

async function saveItem(
  transaction: PoolClient,
  cart: CartState,
  productId: string,
  quantity: number,
  serviceStart: Date | null,
): Promise<void> {
  const change =
    quantity === 0
      ? await transaction.query('DELETE FROM cart_items WHERE cart_id = $1 AND product_id = $2', [cart.id, productId])
      : await transaction.query(
          `INSERT INTO cart_items (cart_id, product_id, quantity, service_start) VALUES ($1, $2, $3, $4)
           ON CONFLICT (cart_id, product_id) DO UPDATE SET
             quantity = excluded.quantity,
             service_start = excluded.service_start
           WHERE cart_items.quantity <> excluded.quantity OR cart_items.service_start <> excluded.service_start`,
          [cart.id, productId, quantity, serviceStart],
        );
  // Repeating a call changes no row. Then the last checkout still matches the cart and can be paid.
  if (change.rowCount !== 0) {
    await transaction.query('UPDATE carts SET version = version + 1 WHERE id = $1', [cart.id]);
  }
}

/**
 * Shows the cart with today's catalog prices. They are copied to the order when the cart is checked out.
 * Refuses a paid cart: today's prices may not be what the buyer paid, and the order shows that.
 */
export async function getCart(db: Pool | PoolClient, purchaseCode: string): Promise<Cart> {
  const cart = await findCart(db, purchaseCode);
  refusePaidCart(cart);
  const items = await db.query<Item>(
    `SELECT products.id AS product_id, products.name AS product_name, products.type,
       cart_items.quantity, products.price_euro_cents, cart_items.service_start, services.place AS service_place
     FROM cart_items
     JOIN products ON products.id = cart_items.product_id
     LEFT JOIN services ON services.product_id = products.id
     WHERE cart_items.cart_id = $1
     ORDER BY products.name`,
    [cart.id],
  );
  return {
    purchase_code: purchaseCode,
    items: items.rows,
    total_euro_cents: totalOf(items.rows),
  };
}

/** Nothing is added to the sum of the items: the prices include tax and delivery. */
export function totalOf(items: Pick<Item, 'price_euro_cents' | 'quantity'>[]): number {
  return items.reduce((total, item) => total + item.price_euro_cents * item.quantity, 0);
}

export async function findCart(db: Pool | PoolClient, purchaseCode: string): Promise<CartState> {
  const cart = await db.query<CartState>(
    `SELECT id, version, EXISTS (
       SELECT 1 FROM orders JOIN payments ON payments.order_id = orders.id WHERE orders.cart_id = carts.id
     ) AS is_paid
     FROM carts
     WHERE code = $1`,
    [purchaseCode],
  );
  if (!cart.rows[0]) {
    await refuseReplacedCode(db, purchaseCode);
    throw new BuyerError('No cart or order has this purchase code.', 'Check the code, or call create_cart to start a new cart.');
  }
  return cart.rows[0];
}

async function refuseReplacedCode(db: Pool | PoolClient, purchaseCode: string): Promise<void> {
  const replaced = await db.query('SELECT 1 FROM replaced_codes WHERE code = $1', [purchaseCode]);
  if (replaced.rows.length > 0) {
    // This never says that nothing was charged: a payment can succeed just before its code is replaced.
    throw new BuyerError(
      'This purchase code was replaced, so it does not open anything any more. The account that the purchase was started in shows the new one.',
      'With the account_words, call get_purchases and go on with the purchase_code it shows. Without them, ask the buyer for ' +
        'the new code. Your last call may have worked, so look at get_order first. Do not start a new cart for this.',
    );
  }
}

/**
 * Makes every other cart change, checkout and payment with the same code wait until this transaction
 * ends. Each of them starts here, so they always happen one after the other.
 */
export async function lockCart(transaction: PoolClient, purchaseCode: string): Promise<CartState> {
  await transaction.query('SELECT 1 FROM carts WHERE code = $1 FOR UPDATE', [purchaseCode]);
  // Read the cart only now: while this request waited, another one may have changed or paid it.
  return findCart(transaction, purchaseCode);
}

/** Use this before any change that is no longer allowed after payment. */
export async function lockUnpaidCart(transaction: PoolClient, purchaseCode: string): Promise<CartState> {
  const cart = await lockCart(transaction, purchaseCode);
  refusePaidCart(cart);
  return cart;
}

function refusePaidCart(cart: CartState): void {
  if (cart.is_paid) {
    throw new BuyerError(
      'This purchase is already paid, so its cart is closed.',
      'Call get_order to see it, or create_cart to buy something else.',
    );
  }
}
