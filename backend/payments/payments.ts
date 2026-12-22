import type { Pool } from 'pg';
import { inTransaction } from '../../database/connection.ts';
import { BuyerError } from '../buyer-error.ts';
import { lockCart } from '../cart/cart.ts';
import { takeStock } from '../catalog/products.ts';
import { getOrder } from '../orders/orders.ts';

/**
 * Records a simulated payment of the full amount and takes the stock: both, or neither. Paying a paid
 * order again changes nothing. The buyer names the checkout they saw, so nobody pays for an order that
 * was replaced a moment before their payment arrived.
 */
export async function payOrder(
  db: Pool,
  purchaseCode: string,
  checkoutNumber: number,
  simulateDecline: boolean,
): Promise<void> {
  await inTransaction(db, async (transaction) => {
    const cart = await lockCart(transaction, purchaseCode);
    const order = await getOrder(transaction, purchaseCode);
    if (order.status === 'paid') return;

    if (order.cart_has_changed) {
      throw new BuyerError(
        'The cart changed after the last checkout, so nothing was charged. ' +
          'Call checkout again, then pay_order with the new checkout_number.',
      );
    }
    if (order.checkout_number !== checkoutNumber) {
      throw new BuyerError(
        `The latest checkout of this cart is number ${order.checkout_number}, not ${checkoutNumber}, so nothing was charged. ` +
          'Call get_order to see what it holds, then pay_order with its checkout_number.',
      );
    }
    if (simulateDecline) {
      throw new BuyerError(
        'The payment was declined, because simulate_decline was true. Nothing was charged or taken, and the order ' +
          'still awaits payment. To pay, call pay_order again without simulate_decline.',
      );
    }

    await takeStock(transaction, order.items);
    await transaction.query(
      'INSERT INTO payments (order_id, amount_euro_cents) SELECT id, $2 FROM orders WHERE cart_id = $1',
      [cart.id, order.total_euro_cents],
    );
  });
}
