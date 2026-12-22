import type { Pool } from 'pg';
import { inTransaction } from '../../database/connection.ts';
import { BuyerError } from '../buyer-error.ts';
import { lockCart } from '../cart/cart.ts';
import { takeStock } from '../catalog/products.ts';
import { bookTimes } from '../delivery/service-times.ts';
import type { Clock } from '../delivery/shop-time.ts';
import { getOrder } from '../orders/orders.ts';

/**
 * Records a simulated payment of the full amount, takes the stock and books the times: all of it, or
 * nothing. Paying a paid order again changes nothing. The buyer names the checkout they saw, so nobody
 * pays for an order that was replaced a moment before their payment arrived.
 */
export async function payOrder(
  db: Pool,
  purchaseCode: string,
  checkoutNumber: number,
  simulateDecline: boolean,
  now: Clock,
): Promise<void> {
  await inTransaction(db, async (transaction) => {
    const cart = await lockCart(transaction, purchaseCode);
    const order = await getOrder(transaction, purchaseCode);
    if (order.status === 'paid') return;

    if (order.cart_has_changed) {
      throw new BuyerError(
        'The cart changed after the last checkout, so nothing was charged.',
        'Call checkout again, then pay_order with the new checkout_number.',
      );
    }
    if (order.checkout_number !== checkoutNumber) {
      throw new BuyerError(
        'This is not the latest checkout of the cart, so nothing was charged.',
        `The latest one has checkout_number ${order.checkout_number}, not ${checkoutNumber}. ` +
          'Call get_order to see what it holds, then pay_order with its checkout_number.',
      );
    }
    if (simulateDecline) {
      throw new BuyerError(
        'The payment was declined. Nothing was charged or taken, and the order still awaits payment.',
        'It was declined because simulate_decline was true. To pay, call pay_order again without simulate_decline.',
      );
    }

    await takeStock(transaction, order.items);
    const payment = await transaction.query<{ order_id: string }>(
      `INSERT INTO payments (order_id, amount_euro_cents) SELECT id, $2 FROM orders WHERE cart_id = $1
       RETURNING order_id`,
      [cart.id, order.total_euro_cents],
    );
    await bookTimes(transaction, payment.rows[0]!.order_id, order.items, now);
  });
}
