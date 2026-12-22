import type { Pool } from 'pg';
import * as z from 'zod';
import { type Cart, getCart } from '../cart/cart.ts';
import { listFiles } from '../delivery/digital-files.ts';
import { type PaidItemStatus, statusOfPaidItem } from '../delivery/item-status.ts';
import { getParcel } from '../delivery/parcels.ts';
import { needsPickupPoint, pickupPoints } from '../delivery/pickup-points.ts';
import { getOrder } from '../orders/orders.ts';
import { downloadLink } from './downloads.ts';

/** What every buyer must know before paying. */
export const notices = [
  'Tax and delivery are included in the prices.',
  'An order cannot be cancelled once it is paid.',
  'A lost purchase_code cannot be recovered.',
];

const euroCents = z.number().int().describe('Whole euro cents: 490 means €4.90');
const time = z.iso.datetime({ offset: true }).describe('Date and time with its offset. Z means UTC');
const nextStep = z.string().describe('What to do next');
const purchaseCode = z
  .string()
  .describe('The private code of this purchase. Tell the buyer to save it: it cannot be recovered');
const productType = z
  .enum(['digital', 'physical'])
  .describe('digital: a file the shop sends. physical: a parcel to collect at a pickup point');

const item = z.object({
  product_id: z.string(),
  product_name: z.string(),
  type: productType,
  quantity: z.number().int(),
  price_euro_cents: euroCents.describe('The price of one, in whole euro cents: 490 means €4.90'),
});

const pickupPoint = z.object({ pickup_point_id: z.string(), name: z.string(), address: z.string() });

export const productsResult = z.object({
  products: z.array(
    z.object({
      product_id: z.string(),
      name: z.string(),
      description: z.string(),
      type: productType,
      price_euro_cents: euroCents,
      stock: z.number().int().nullable().describe('How many are left. null for a digital product, which never runs out'),
    }),
  ),
  next_step: nextStep,
});

export const cartResult = z.object({
  purchase_code: purchaseCode,
  items: z.array(item),
  total_euro_cents: euroCents,
  pickup_points: z
    .array(pickupPoint)
    .describe('Where the buyer can collect the parcel: checkout needs one of these. Empty without a physical product'),
  next_step: nextStep,
});

export const orderResult = z.object({
  purchase_code: purchaseCode,
  checkout_number: z.number().int().describe('The checkout that this order shows. pay_order needs it'),
  status: z.enum(['awaiting_payment', 'paid']),
  items: z.array(
    item.extend({
      status: z.enum(['awaiting_payment', 'ready_to_download', 'on_its_way', 'ready_for_pickup', 'collected']),
      next_action: z.string().describe('What to do next for this item'),
    }),
  ),
  total_euro_cents: euroCents,
  pickup_point: pickupPoint.nullable().describe('Where the parcel goes. null without a physical product'),
  parcel: z
    .object({
      ready_at: time,
      ready_in_seconds: z
        .number()
        .int()
        .describe('How many seconds to wait, from this answer, until the parcel is ready. 0 when it is ready'),
      collected_at: time.nullable(),
    })
    .nullable()
    .describe('All physical products of the order, in one parcel. null until the order is paid'),
  downloads: z
    .array(z.object({ product_id: z.string(), file_name: z.string(), url: z.string() }))
    .describe('Links to the digital products. Empty until the order is paid'),
  notices: z.array(z.string()).describe('Tell the buyer these before paying'),
  next_step: nextStep,
});

export const fileResult = z.object({
  product_id: z.string(),
  file_name: z.string(),
  media_type: z.string(),
  content: z.string().describe('The complete text of the file'),
});

export async function describeCart(db: Pool, purchase_code: string): Promise<z.infer<typeof cartResult>> {
  const cart = await getCart(db, purchase_code);
  return {
    purchase_code,
    items: cart.items,
    total_euro_cents: cart.total_euro_cents,
    pickup_points: needsPickupPoint(cart.items) ? pickupPoints : [],
    next_step: nextStepOfCart(cart),
  };
}

function nextStepOfCart(cart: Cart): string {
  if (cart.items.length === 0) {
    return (
      'Save the purchase_code now: it is the only key to this cart and its order, and it cannot be recovered. ' +
      'Then call set_quantity with it and a product_id from find_products.'
    );
  }
  const checkout = needsPickupPoint(cart.items)
    ? 'Call checkout with this purchase_code and a pickup_point_id from pickup_points'
    : 'Call checkout with this purchase_code';
  return `${checkout} to order these items, or set_quantity to change them.`;
}

export async function describeOrder(
  db: Pool,
  shopUrl: string,
  secondsUntilReady: number,
  purchase_code: string,
): Promise<z.infer<typeof orderResult>> {
  const order = await getOrder(db, purchase_code);
  const whatWasOrdered = {
    purchase_code,
    checkout_number: order.checkout_number,
    status: order.status,
    total_euro_cents: order.total_euro_cents,
    pickup_point: pickupPoints.find((point) => point.pickup_point_id === order.pickup_point_id) ?? null,
    notices,
  };

  if (order.status === 'awaiting_payment') {
    const next_action = order.cart_has_changed
      ? 'The cart changed after this checkout. Call checkout again before paying.'
      : 'Call pay_order with this purchase_code and checkout_number to pay for the whole order.';
    return {
      ...whatWasOrdered,
      items: order.items.map((item) => ({ ...item, status: 'awaiting_payment', next_action })),
      parcel: null,
      downloads: [],
      next_step: next_action,
    };
  }

  const files = await listFiles(db, purchase_code);
  const parcel = await getParcel(db, purchase_code, secondsUntilReady);
  return {
    ...whatWasOrdered,
    items: order.items.map((item) => {
      const status = statusOfPaidItem(item.type, parcel);
      return { ...item, status, next_action: nextActions[status] };
    }),
    parcel: parcel
      ? { ready_at: parcel.ready_at, ready_in_seconds: parcel.ready_in_seconds, collected_at: parcel.collected_at }
      : null,
    downloads: files.map((file) => ({ ...file, url: downloadLink(shopUrl, purchase_code, file.product_id) })),
    next_step:
      'Follow the next_action of each item. Keep the purchase_code: get_order shows this order again at any time.',
  };
}

const nextActions: Record<PaidItemStatus, string> = {
  ready_to_download: 'Call get_file with this product_id to get the content, or open its url in downloads.',
  on_its_way: 'Wait as many seconds as the ready_in_seconds of the parcel says, then call collect_parcel.',
  ready_for_pickup: 'Call collect_parcel to collect the parcel at the pickup point.',
  collected: 'Nothing: the buyer has it.',
};
