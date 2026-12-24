import type { Pool } from 'pg';
import { BuyerError } from '../buyer-error.ts';
import { getOrder } from '../orders/orders.ts';
import { labelOfMoment } from './shop-time.ts';

/** How long after payment a parcel is ready. Tests pass their own number to the connector. */
export const normalSecondsUntilReady = 60;

export type Parcel = {
  status: 'on_its_way' | 'ready_for_pickup' | 'collected';
  ready_at: Date;
  /** Whole seconds from now until ready_at, rounded up. 0 once the parcel is ready. */
  ready_in_seconds: number;
  collected_at: Date | null;
};

/**
 * Works out where the parcel of an order is. All physical products of an order travel as one parcel.
 * Returns nothing when the order is not paid or holds no physical product.
 */
export async function getParcel(db: Pool, purchaseCode: string, secondsUntilReady: number): Promise<Parcel | undefined> {
  // Only an order with physical products has a pickup point.
  const parcels = await db.query<{ now: Date; paid_at: Date; collected_at: Date | null }>(
    `SELECT now(), payments.paid_at, collected_parcels.collected_at
     FROM carts
     JOIN orders ON orders.cart_id = carts.id
     JOIN payments ON payments.order_id = orders.id
     LEFT JOIN collected_parcels ON collected_parcels.order_id = orders.id
     WHERE carts.code = $1 AND orders.pickup_point_id IS NOT NULL`,
    [purchaseCode],
  );
  if (!parcels.rows[0]) return undefined;

  const { now, paid_at, collected_at } = parcels.rows[0];
  const readyAt = new Date(paid_at.getTime() + secondsUntilReady * 1000);
  const readyInSeconds = Math.max(0, Math.ceil((readyAt.getTime() - now.getTime()) / 1000));
  const statusBeforePickup = readyInSeconds > 0 ? 'on_its_way' : 'ready_for_pickup';
  return {
    status: collected_at ? 'collected' : statusBeforePickup,
    ready_at: readyAt,
    ready_in_seconds: readyInSeconds,
    collected_at,
  };
}

/** Records that the buyer has the parcel. Collecting it again keeps the first time. */
export async function collectParcel(db: Pool, purchaseCode: string, secondsUntilReady: number): Promise<void> {
  const order = await getOrder(db, purchaseCode);
  if (order.status !== 'paid') {
    throw new BuyerError('This order is not paid, so there is no parcel yet.', 'Call get_order to see what to do next.');
  }
  const parcel = await getParcel(db, purchaseCode, secondsUntilReady);
  if (!parcel) {
    throw new BuyerError('This order holds no physical product, so it has no parcel.', 'Call get_order to see how to receive it.');
  }
  if (parcel.status === 'on_its_way') {
    throw new BuyerError(
      `The parcel is still on its way. Seconds until it is ready: ${parcel.ready_in_seconds} (${labelOfMoment(parcel.ready_at)}).`,
      'Wait that long, then tell the buyer that it is ready. Call collect_parcel again only when the buyer picks the parcel up.',
    );
  }
  await db.query(
    `INSERT INTO collected_parcels (order_id)
     SELECT orders.id FROM orders JOIN carts ON carts.id = orders.cart_id WHERE carts.code = $1
     ON CONFLICT (order_id) DO NOTHING`,
    [purchaseCode],
  );
}
