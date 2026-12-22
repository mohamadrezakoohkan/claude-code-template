import type { Pool } from 'pg';
import { inTransaction } from '../../database/connection.ts';
import { BuyerError } from '../buyer-error.ts';
import { lockCart } from '../cart/cart.ts';
import { newPrivateCode } from '../private-code.ts';

export type Order = {
  order_code: string;
  status: 'awaiting_payment' | 'paid';
  items: { product_id: string; product_name: string; price_euro_cents: number }[];
  total_euro_cents: number;
};

/** Turns a cart into an order and returns the order's code. Repeating it returns the same order. */
export async function checkout(db: Pool, cartCode: string): Promise<string> {
  return inTransaction(db, async (transaction) => {
    const cartId = await lockCart(transaction, cartCode);

    const existingOrder = await transaction.query<{ code: string }>('SELECT code FROM orders WHERE cart_id = $1', [cartId]);
    if (existingOrder.rows[0]) return existingOrder.rows[0].code;

    const orderCode = newPrivateCode('order');
    const order = await transaction.query<{ id: string }>(
      'INSERT INTO orders (code, cart_id) VALUES ($1, $2) RETURNING id',
      [orderCode, cartId],
    );
    const items = await transaction.query(
      `INSERT INTO order_items (order_id, product_id, product_name, price_euro_cents)
       SELECT $1, products.id, products.name, products.price_euro_cents
       FROM cart_items
       JOIN products ON products.id = cart_items.product_id
       WHERE cart_items.cart_id = $2`,
      [order.rows[0]!.id, cartId],
    );
    if (items.rowCount === 0) {
      throw new BuyerError('This cart is empty, so there is nothing to check out. Call add_to_cart first.');
    }
    return orderCode;
  });
}

export async function getOrder(db: Pool, orderCode: string): Promise<Order> {
  const order = await db.query<{ id: string; is_paid: boolean }>(
    `SELECT id, EXISTS (SELECT 1 FROM payments WHERE payments.order_id = orders.id) AS is_paid
     FROM orders
     WHERE code = $1`,
    [orderCode],
  );
  if (!order.rows[0]) {
    throw new BuyerError('No order has this order_code. Check the code, or call checkout with your cart_code to get it again.');
  }

  const items = await db.query<Order['items'][number]>(
    'SELECT product_id, product_name, price_euro_cents FROM order_items WHERE order_id = $1 ORDER BY product_name',
    [order.rows[0].id],
  );
  return {
    order_code: orderCode,
    status: order.rows[0].is_paid ? 'paid' : 'awaiting_payment',
    items: items.rows,
    total_euro_cents: items.rows.reduce((total, item) => total + item.price_euro_cents, 0),
  };
}
