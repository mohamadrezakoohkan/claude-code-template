import type { Pool, PoolClient } from 'pg';
import { inTransaction } from '../../database/connection.ts';
import { BuyerError } from '../buyer-error.ts';
import { newPrivateCode } from '../private-code.ts';

export type Cart = {
  cart_code: string;
  items: { product_id: string; product_name: string; price_euro_cents: number }[];
  total_euro_cents: number;
};

/** Returns the code of a new, empty cart. */
export async function createCart(db: Pool): Promise<string> {
  const cartCode = newPrivateCode('cart');
  await db.query('INSERT INTO carts (code) VALUES ($1)', [cartCode]);
  return cartCode;
}

/** Adding a product that is already in the cart changes nothing: a cart holds a digital product once. */
export async function addToCart(db: Pool, cartCode: string, productId: string): Promise<void> {
  await inTransaction(db, async (transaction) => {
    const cartId = await lockCart(transaction, cartCode);

    const order = await transaction.query('SELECT 1 FROM orders WHERE cart_id = $1', [cartId]);
    if (order.rows.length > 0) {
      throw new BuyerError(
        'This cart is already checked out, so nothing can be added to it. ' +
          'Call checkout with this cart_code to see its order, or call create_cart to buy something else.',
      );
    }

    const product = await transaction.query('SELECT 1 FROM products WHERE id = $1', [productId]);
    if (product.rows.length === 0) {
      throw new BuyerError('No product has this product_id. Call find_products to see the product_id of every product.');
    }

    await transaction.query(
      'INSERT INTO cart_items (cart_id, product_id) VALUES ($1, $2) ON CONFLICT (cart_id, product_id) DO NOTHING',
      [cartId, productId],
    );
  });
}

/** Shows the cart with today's catalog prices. They become fixed when the cart is checked out. */
export async function getCart(db: Pool, cartCode: string): Promise<Cart> {
  const cart = await db.query<{ id: string }>('SELECT id FROM carts WHERE code = $1', [cartCode]);
  if (!cart.rows[0]) throw unknownCart();

  const items = await db.query<Cart['items'][number]>(
    `SELECT products.id AS product_id, products.name AS product_name, products.price_euro_cents
     FROM cart_items
     JOIN products ON products.id = cart_items.product_id
     WHERE cart_items.cart_id = $1
     ORDER BY products.name`,
    [cart.rows[0].id],
  );
  return {
    cart_code: cartCode,
    items: items.rows,
    total_euro_cents: items.rows.reduce((total, item) => total + item.price_euro_cents, 0),
  };
}

/**
 * Finds a cart by its code and makes every other request for the same cart wait until this
 * transaction ends. Use it before changing a cart or turning it into an order.
 */
export async function lockCart(transaction: PoolClient, cartCode: string): Promise<string> {
  const cart = await transaction.query<{ id: string }>('SELECT id FROM carts WHERE code = $1 FOR UPDATE', [cartCode]);
  if (!cart.rows[0]) throw unknownCart();
  return cart.rows[0].id;
}

function unknownCart(): BuyerError {
  return new BuyerError('No cart has this cart_code. Check the code, or call create_cart to start a new cart.');
}
