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

/**
 * Finds the purchase code of the order with this payment ID, to look the order up with. Never show the code to whoever
 * gave the ID: the ID can only look, and the code is the key to the purchase.
 */
export async function findPurchaseCode(db: Pool, typedPaymentId: string): Promise<string> {
  const purchases = await db.query<{ code: string }>(
    `SELECT carts.code FROM payments
     JOIN orders ON orders.id = payments.order_id
     JOIN carts ON carts.id = orders.cart_id
     WHERE payments.payment_id = $1`,
    [asStored(typedPaymentId)],
  );
  if (!purchases.rows[0]) {
    throw new BuyerError(
      'No paid order has this payment ID. Check it and try again.',
      'pay_order and get_order show the payment_id of a paid order. It looks like PAY-7K3M-9QTX-2BHD-W5RN.',
    );
  }
  return purchases.rows[0].code;
}

/**
 * Writes a payment ID as the database keeps it, however somebody typed or pasted it: only its letters and digits count.
 * All of them have to be there, in order and with no others, so a wrong ID stays wrong.
 */
function asStored(typedPaymentId: string): string {
  return typedPaymentId
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .replaceAll('O', '0')
    .replace(/[IL]/g, '1')
    .replace(/^PAY(.{4})(.{4})(.{4})(.{4})$/, 'PAY-$1-$2-$3-$4');
}
