import type { Pool, PoolClient } from 'pg';
import { inTransaction } from '../../database/connection.ts';
import { BuyerError } from '../buyer-error.ts';
import { findCart, getCart, type Item, lockUnpaidCart, totalOf } from '../cart/cart.ts';
import { refuseMissingStock } from '../catalog/products.ts';
import { needsPickupPoint, pickupPoints } from '../delivery/pickup-points.ts';
import { refuseUnavailableTimes } from '../delivery/service-times.ts';
import type { Clock } from '../delivery/shop-time.ts';

export type Order = {
  purchase_code: string;
  /** Goes up with each checkout of the same cart. */
  checkout_number: number;
  status: 'awaiting_payment' | 'paid';
  /** What track_order needs in place of the purchase code. null until the order is paid, like paid_at. */
  payment_id: string | null;
  paid_at: Date | null;
  /** True when the cart is no longer what was checked out. Then the order cannot be paid. */
  cart_has_changed: boolean;
  pickup_point_id: string | null;
  items: Item[];
  total_euro_cents: number;
};

/**
 * Turns the cart, as it is now, into its order. A cart has one order, so checking out again replaces what
 * the order held. It only checks the stock and the times: the payment takes them.
 */
export async function checkout(
  db: Pool,
  purchaseCode: string,
  pickupPointId: string | undefined,
  now: Clock,
): Promise<void> {
  await inTransaction(db, async (transaction) => {
    const cart = await lockUnpaidCart(transaction, purchaseCode);
    const { items } = await getCart(transaction, purchaseCode);
    if (items.length === 0) {
      throw new BuyerError(
        'This cart is empty, so there is nothing to check out.',
        'Call set_quantity first, or set_time for a service.',
      );
    }
    await refuseMissingStock(transaction, items);
    await refuseUnavailableTimes(transaction, items, now);

    if (needsPickupPoint(items) && pickupPointId === undefined) {
      throw new BuyerError(
        'This cart holds a physical product, so it needs a pickup point.',
        'Call get_cart to see the pickup_points and let the buyer choose one, then call checkout with its pickup_point_id.',
      );
    }
    if (!needsPickupPoint(items) && pickupPointId !== undefined) {
      throw new BuyerError(
        'This cart holds no physical product, so there is nothing to pick up.',
        'Call checkout without pickup_point_id.',
      );
    }
    if (pickupPointId !== undefined && !pickupPoints.some((point) => point.pickup_point_id === pickupPointId)) {
      throw new BuyerError(
        'The shop does not have this pickup point.',
        'Call get_cart to see the pickup_points, then checkout with one of them.',
      );
    }

    const order = await transaction.query<{ id: string }>(
      `INSERT INTO orders (cart_id, cart_version, pickup_point_id) VALUES ($1, $2, $3)
       ON CONFLICT (cart_id) DO UPDATE SET
         cart_version = excluded.cart_version,
         pickup_point_id = excluded.pickup_point_id,
         checkout_number = orders.checkout_number + 1
       RETURNING id`,
      [cart.id, cart.version, pickupPointId],
    );
    const orderId = order.rows[0]!.id;
    await transaction.query('DELETE FROM order_items WHERE order_id = $1', [orderId]);
    await transaction.query(
      `INSERT INTO order_items (order_id, product_id, product_name, quantity, price_euro_cents, service_start)
       SELECT $1, products.id, products.name, cart_items.quantity, products.price_euro_cents, cart_items.service_start
       FROM cart_items
       JOIN products ON products.id = cart_items.product_id
       WHERE cart_items.cart_id = $2`,
      [orderId, cart.id],
    );
  });
}

type OrderRow = Item & {
  checkout_number: number;
  pickup_point_id: string | null;
  cart_has_changed: boolean;
  payment_id: string | null;
  paid_at: Date | null;
};

export async function getOrder(db: Pool | PoolClient, purchaseCode: string): Promise<Order> {
  // One query, so that the items and the checkout_number always belong to the same checkout.
  const rows = await db.query<OrderRow>(
    `SELECT orders.checkout_number, orders.pickup_point_id, orders.cart_version <> carts.version AS cart_has_changed,
       payments.payment_id, payments.paid_at,
       order_items.product_id, order_items.product_name, products.type, order_items.quantity, order_items.price_euro_cents,
       order_items.service_start, services.place AS service_place
     FROM carts
     JOIN orders ON orders.cart_id = carts.id
     LEFT JOIN payments ON payments.order_id = orders.id
     JOIN order_items ON order_items.order_id = orders.id
     JOIN products ON products.id = order_items.product_id
     LEFT JOIN services ON services.product_id = products.id
     WHERE carts.code = $1
     ORDER BY order_items.product_name`,
    [purchaseCode],
  );
  const order = rows.rows[0];
  if (!order) {
    await findCart(db, purchaseCode); // refuses a wrong code
    throw new BuyerError('This cart is not checked out yet, so it has no order.', 'Call checkout first.');
  }

  const items = rows.rows.map((row) => ({
    product_id: row.product_id,
    product_name: row.product_name,
    type: row.type,
    quantity: row.quantity,
    price_euro_cents: row.price_euro_cents,
    service_start: row.service_start,
    service_place: row.service_place,
  }));
  return {
    purchase_code: purchaseCode,
    checkout_number: order.checkout_number,
    status: order.payment_id ? 'paid' : 'awaiting_payment',
    payment_id: order.payment_id,
    paid_at: order.paid_at,
    cart_has_changed: order.cart_has_changed,
    pickup_point_id: order.pickup_point_id,
    items,
    total_euro_cents: totalOf(items),
  };
}
