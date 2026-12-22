import type { Pool } from 'pg';
import { getOrder } from '../orders/orders.ts';

/** Records a simulated payment of the full amount. It always succeeds, and repeating it pays nothing extra. */
export async function payOrder(db: Pool, orderCode: string): Promise<void> {
  const order = await getOrder(db, orderCode);
  await db.query(
    `INSERT INTO payments (order_id, amount_euro_cents)
     SELECT id, $2 FROM orders WHERE code = $1
     ON CONFLICT (order_id) DO NOTHING`,
    [orderCode, order.total_euro_cents],
  );
}
