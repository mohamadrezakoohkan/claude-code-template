import type { ToolErrorResult } from '@modelcontextprotocol/server';
import type { Pool } from 'pg';
import * as z from 'zod';
import { getPurchases } from '../accounts/accounts.ts';
import type { BuyerError } from '../buyer-error.ts';
import { type Cart, getCart, type Item } from '../cart/cart.ts';
import { findProduct, findProducts, findProductWithFacts, type FoundProducts, type Product } from '../catalog/products.ts';
import { listFiles } from '../delivery/digital-files.ts';
import { type PaidItemStatus, statusOfPaidItem } from '../delivery/item-status.ts';
import { getParcel, type Parcel } from '../delivery/parcels.ts';
import { needsPickupPoint, pickupPoints } from '../delivery/pickup-points.ts';
import { describeTime, findFreeTimes, findPlace, openingHoursInWords } from '../delivery/service-times.ts';
import { type Clock, labelOfMoment, shopTimeZone, toShopTime } from '../delivery/shop-time.ts';
import { getOrder, type Order } from '../orders/orders.ts';
import { findPurchaseCode } from '../payments/payments.ts';
import { downloadLink } from './downloads.ts';

/** What every buyer must know before filling a cart. People read these too, so they name no tools or fields. */
export const noticesBeforeCart = [
  'Tax and delivery are included in the prices.',
  'An order cannot be cancelled once it is paid.',
  'The products are examples: no parcel or booking is real, only the files are.',
];

/** What every buyer must know as soon as there is a purchase code. */
export const noticeAboutCode = 'Without an account, a lost purchase code cannot be recovered.';

/** What every buyer must know before paying. */
export const notices = [...noticesBeforeCart, noticeAboutCode];

// Every agent pays for reading these schemas. z.int() and z.iso.datetime() would add the largest possible number
// and a long pattern to every field, so these two only name the kind of value.
const wholeNumber = z.number().meta({ type: 'integer' });
const dateTime = z.string().meta({ format: 'date-time' });

const euroCents = wholeNumber.describe('Whole euro cents: 490 means €4.90');
const time = dateTime.describe('Date and time on the clock of the shop, with its offset from UTC');
const timeZone = z.string().describe('The time zone of the shop');
const timeLabel = z.string().describe('The same time in words. Show it to the buyer unchanged');
const nextStep = z.string().describe('What to do next');
const purchaseCode = z
  .string()
  .describe('The private code of this purchase. Tell the buyer to save it: without an account it cannot be recovered');
const productType = z
  .enum(['digital', 'physical', 'service'])
  .describe(
    'digital: a file the shop sends. physical: a parcel to collect at a pickup point. ' +
      'service: done for the buyer at a place, at a time the buyer chooses',
  );

const serviceTime = z.object({ start: time, time_zone: timeZone, label: timeLabel });

const item = z.object({
  product_id: z.string(),
  product_name: z.string(),
  type: productType,
  quantity: wholeNumber,
  price_euro_cents: euroCents.describe('The price of one, in whole euro cents: 490 means €4.90'),
  service_time: serviceTime.nullable().describe('The chosen time of a service. null for other products'),
  service_place: z.string().nullable().describe('Where the buyer goes for a service. null for other products'),
});

const paidItemStatus = z.enum(['ready_to_download', 'on_its_way', 'ready_for_pickup', 'collected', 'booked', 'finished']);

const pickupPoint = z.object({ pickup_point_id: z.string(), name: z.string(), address: z.string() });

const parcel = z.object({
  time_zone: timeZone,
  ready_at: time,
  ready_at_label: timeLabel,
  ready_in_seconds: wholeNumber.describe(
    'How many seconds to wait, from this answer, until the parcel is ready. 0 when it is ready',
  ),
  collected_at: time.nullable(),
  collected_at_label: timeLabel.nullable(),
});

/**
 * What a refusal holds: two texts, first the message for people and then the next step for agents. An agent reads
 * both. The page knows a refusal by its two texts, and shows a person only the first. A tool that fails with one text
 * has a fault, or got input that no buyer can type in the page.
 * There is no structuredContent: it would not match the outputSchema of the tool, and some clients then throw the
 * whole answer away.
 */
export function describeRefusal({ message, nextStep }: BuyerError): ToolErrorResult {
  return {
    isError: true,
    content: [
      { type: 'text', text: message },
      { type: 'text', text: nextStep },
    ],
  };
}

const product = z.object({
  product_id: z.string(),
  name: z.string(),
  description: z.string(),
  type: productType,
  price_euro_cents: euroCents,
  stock: wholeNumber.nullable().describe('How many are left. null for a digital product, which never runs out, and for a service: find_times shows its free times'),
  warning: z
    .string()
    .nullable()
    .describe('A danger or a limit on use. Tell the buyer before it goes in the cart. null when there is none'),
});

const area = z.object({
  area_id: z.string(),
  category: z.string(),
  name: z.string(),
  description: z.string(),
  type: productType,
  product_count: wholeNumber,
});

export const productsResult = z.object({
  products: z.array(product),
  areas: z.array(area).describe('The areas of the category Bioscience. Give the area_id of one to see its products'),
  products_not_shown: wholeNumber.describe(
    'How many products this answer leaves out: of the whole shop, or with an area_id only of that area. Above 0, tell the buyer that there is more',
  ),
  next_step: nextStep,
});

export const productResult = product.extend({
  facts: z
    .array(z.object({ name: z.string(), value: z.string() }))
    .describe(
      'What else is known about it. Also needed is what the buyer must have already: tell the buyer. ' +
        'When neither this nor the description answers a question, the shop does not know: do not guess',
    ),
  how_to_receive: z.string().describe('How, when and where the buyer receives it, in words for the buyer'),
  notices: z.array(z.string()).describe('Tell the buyer these before filling the cart'),
  next_step: nextStep,
});

export const timesResult = z.object({
  product_id: z.string(),
  product_name: z.string(),
  service_place: z.string().describe('Where the buyer goes for this service'),
  times: z.array(serviceTime).describe('Every time that is still free up to last_day_shown, earliest first'),
  last_day_shown: z
    .string()
    .describe('The last day this answer covers, in words. Later days are not full: they are not shown yet'),
  next_step: nextStep,
});

export const cartResult = z.object({
  purchase_code: purchaseCode,
  items: z.array(item),
  total_euro_cents: euroCents,
  pickup_points: z
    .array(pickupPoint)
    .describe('Where the buyer can collect the parcel. Let the buyer choose one: checkout needs it. Empty without a physical product'),
  next_step: nextStep,
});

export const orderResult = z.object({
  purchase_code: purchaseCode,
  checkout_number: wholeNumber.describe('The checkout that this order shows. pay_order needs it'),
  status: z.enum(['awaiting_payment', 'paid']),
  payment_id: z
    .string()
    .nullable()
    .describe(
      'Give this to the buyer too. track_order shows with it, to anybody who has it, what was bought, how far it is, and where ' +
        'and when it is received. It cannot open or change anything. Tell the buyer this before it is shared. null until the order is paid',
    ),
  cart_has_changed: z
    .boolean()
    .describe('true when the cart is no longer what this checkout shows: call checkout again before paying'),
  items: z.array(
    item.extend({
      status: z.enum(['awaiting_payment', ...paidItemStatus.options]),
      next_action: z.string().describe('What to do next for this item'),
    }),
  ),
  total_euro_cents: euroCents,
  pickup_point: pickupPoint.nullable().describe('Where the parcel goes. null without a physical product'),
  parcel: parcel.nullable().describe('All physical products of the order, in one parcel. null until the order is paid'),
  downloads: z
    .array(
      z.object({
        product_id: z.string(),
        file_name: z.string(),
        url: z.string().describe('Give this only to the buyer: it contains the purchase_code, which opens the whole order'),
      }),
    )
    .describe('Links to the digital products. Empty until the order is paid, or when this connection has no links: get_file always works'),
  notices: z.array(z.string()).describe('Tell the buyer these before paying. Empty once the order is paid'),
  next_step: nextStep,
});

/** Anybody who has the payment ID may see this. So it names each field that it takes from an item. */
export const trackingResult = z.object({
  payment_id: z.string(),
  time_zone: timeZone,
  paid_at: time,
  paid_at_label: timeLabel,
  items: z.array(
    item
      .pick({ product_id: true, product_name: true, type: true, quantity: true, service_time: true, service_place: true })
      .extend({ status: paidItemStatus }),
  ),
  pickup_point: pickupPoint.nullable().describe('Where the parcel goes. null without a physical product'),
  parcel: parcel.nullable().describe('All physical products of the order, in one parcel. null without a physical product'),
});

export const fileResult = z.object({
  product_id: z.string(),
  file_name: z.string(),
  media_type: z.string(),
  content: z.string().describe('The complete text of the file'),
});

export const accountResult = z.object({
  account_words: z.string().describe('The eight words, in their order. Only this answer ever shows them'),
  next_step: nextStep,
});

export const purchasesResult = z.object({
  purchases: z
    .array(
      z.object({
        purchase_code: z.string().describe('Opens this purchase, with the other tools'),
        items: z.array(z.object({ product_name: z.string(), quantity: wholeNumber })),
        total_euro_cents: euroCents.describe('What was paid, or what the cart costs today, in whole euro cents'),
        paid_at_label: z.string().nullable().describe('When it was paid, in words. Show it to the buyer unchanged. null when it is not paid'),
        can_replace_code: z.boolean().describe('true when replace_code works for it: it was started in this account'),
      }),
    )
    .describe('Newest first. A purchase with nothing in it is left out'),
  next_step: nextStep,
});

export const codeResult = z.object({
  purchase_code: z.string().describe('The code that opens this purchase now'),
  next_step: nextStep,
});

/** The products of one area, or without an area the general products. */
export async function describeProducts(db: Pool, area_id?: string): Promise<z.infer<typeof productsResult>> {
  const found = await findProducts(db, area_id);
  return { ...found, next_step: nextStepOfProducts(found, area_id) };
}

function nextStepOfProducts({ products_not_shown }: FoundProducts, area_id?: string): string {
  const howToBuy =
    'To buy a product, call create_cart, then set_quantity with its product_id. ' +
    'For a service, call find_times with its product_id to see when it is free, then create_cart and set_time. ' +
    'But first call get_product: only there you see what else the buyer needs to use the product, and its other facts, such as its size.';
  if (area_id !== undefined || products_not_shown === 0) return howToBuy;
  return (
    `This is not the whole shop: ${products_not_shown} more products are in the areas. ` +
    `Call find_products with an area_id to see one area. ${howToBuy}`
  );
}

/** One product in full, for a buyer who wants to know more before buying it. */
export async function describeProduct(
  db: Pool,
  secondsUntilReady: number,
  product_id: string,
): Promise<z.infer<typeof productResult>> {
  const product = await findProductWithFacts(db, product_id);
  return {
    ...product,
    how_to_receive: await howToReceive(db, product, secondsUntilReady),
    notices: noticesBeforeCart,
    next_step: nextStepOfProduct(product),
  };
}

/** Each product type has its own case, so a new type does not compile until it has one. People read this too. */
async function howToReceive(db: Pool, { product_id, type }: Product, secondsUntilReady: number): Promise<string> {
  switch (type) {
    case 'digital':
      return 'The file is in your order right after you pay. You can open it there as often as you like.';
    case 'physical': {
      const names = pickupPoints.map((point) => point.name);
      const anyOfThem = `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`;
      return `You collect it yourself at a pickup point that you choose when you check out: ${anyOfThem}. It is ready there ${secondsUntilReady} seconds after payment.`;
    }
    case 'service':
      return (
        `You choose a free time in the next two weeks, ${openingHoursInWords}. ` +
        `At that time you go to this place and show the purchase code of your order: ${await findPlace(db, product_id)}.`
      );
  }
}

function nextStepOfProduct({ type, stock }: Product): string {
  if (type === 'service') {
    return (
      'To buy it, call find_times with this product_id to see when it is free, then set_time with one of those times and ' +
      'the purchase_code from create_cart.'
    );
  }
  if (stock === 0) return 'It is sold out. Call find_products to see what else is for sale.';
  return 'To buy it, call set_quantity with this product_id, the quantity and the purchase_code from create_cart.';
}

export async function describeTimes(db: Pool, product_id: string, now: Clock): Promise<z.infer<typeof timesResult>> {
  const { product_name, place, times, last_day_shown } = await findFreeTimes(db, product_id, now);
  return {
    product_id,
    product_name,
    service_place: place,
    times,
    last_day_shown,
    next_step:
      times.length > 0
        ? 'Let the buyer choose a time by its label. Then call set_time with its start, this product_id and the ' +
          'purchase_code from create_cart.'
        : 'Every time is taken. Call find_products to see what else is for sale, or try again on a later day.',
  };
}

/** An item as the buyer sees it: with its time in words. */
function describeItem({ service_start, service_place, ...item }: Item) {
  return { ...item, service_time: service_start && describeTime(service_start), service_place };
}

export async function describeCart(db: Pool, purchase_code: string): Promise<z.infer<typeof cartResult>> {
  const cart = await getCart(db, purchase_code);
  return {
    purchase_code,
    items: cart.items.map(describeItem),
    total_euro_cents: cart.total_euro_cents,
    pickup_points: needsPickupPoint(cart.items) ? pickupPoints : [],
    next_step: nextStepOfCart(cart),
  };
}

export const howToFillCart =
  'To fill the cart, call set_quantity with the purchase_code and a product_id from find_products. ' +
  'For a service, call find_times and set_time instead.';

function nextStepOfCart(cart: Cart): string {
  if (cart.items.length === 0) {
    return `Save the purchase_code now: it opens this cart and its order, and without an account it cannot be recovered. ${howToFillCart}`;
  }
  const checkout = needsPickupPoint(cart.items)
    ? 'Let the buyer choose one of the pickup_points. Then call checkout with this purchase_code and its pickup_point_id'
    : 'Call checkout with this purchase_code';
  return `${checkout} to order these items. To change them first, use set_quantity, or set_time for the time of a service.`;
}

export async function describeOrder(
  db: Pool,
  shopUrl: string | undefined,
  secondsUntilReady: number,
  purchase_code: string,
  now: Clock,
): Promise<z.infer<typeof orderResult>> {
  const order = await getOrder(db, purchase_code);
  const whatWasOrdered = {
    purchase_code,
    checkout_number: order.checkout_number,
    status: order.status,
    payment_id: order.payment_id,
    cart_has_changed: order.cart_has_changed,
    total_euro_cents: order.total_euro_cents,
    pickup_point: describePickupPoint(order),
  };

  if (order.status === 'awaiting_payment') {
    const next_action = order.cart_has_changed
      ? 'The cart changed after this checkout. Call checkout again before paying.'
      : 'Call pay_order with this purchase_code and checkout_number to pay for the whole order.';
    return {
      ...whatWasOrdered,
      items: order.items.map((item) => ({ ...describeItem(item), status: 'awaiting_payment', next_action })),
      parcel: null,
      downloads: [],
      notices: [
        ...(await warningsOf(db, order.items)),
        ...notices,
        ...(needsPickupPoint(order.items) ? [parcelNotice(secondsUntilReady)] : []),
      ],
      next_step: next_action,
    };
  }

  const files = await listFiles(db, purchase_code);
  const parcel = await getParcel(db, purchase_code, secondsUntilReady);
  const moment = now();
  const items = order.items.map((item) => {
    const status = statusOfPaidItem(item, parcel, moment);
    return { ...describeItem(item), status, next_action: nextActions[status] };
  });
  // A digital product never counts as done: the shop cannot know whether the buyer has read it.
  const nothingLeft = items.every(({ status }) => status === 'collected' || status === 'finished');
  return {
    ...whatWasOrdered,
    items,
    parcel: describeParcel(parcel),
    downloads: shopUrl ? files.map((file) => ({ ...file, url: downloadLink(shopUrl, purchase_code, file.product_id) })) : [],
    notices: [],
    next_step:
      (nothingLeft ? 'Nothing is left to do for this order. ' : 'Follow the next_action of each item. ') +
      'Keep the purchase_code: get_order shows this order again at any time. ' +
      'The payment_id can be shared, but first tell the buyer what it shows: what was bought, how far it is, and where and when it is received.',
  };
}

/**
 * What a payment ID shows to anybody who has it: what was bought, how far it is, and where and when it is received.
 * Nothing here opens or changes the purchase.
 */
export async function describeTracking(
  db: Pool,
  secondsUntilReady: number,
  typedPaymentId: string,
  now: Clock,
): Promise<z.infer<typeof trackingResult>> {
  const purchaseCode = await findPurchaseCode(db, typedPaymentId);
  const order = await getOrder(db, purchaseCode);
  const parcel = await getParcel(db, purchaseCode, secondsUntilReady);
  const moment = now();
  return {
    payment_id: order.payment_id!,
    time_zone: shopTimeZone,
    paid_at: toShopTime(order.paid_at!),
    paid_at_label: labelOfMoment(order.paid_at!),
    items: order.items.map((item) => ({
      product_id: item.product_id,
      product_name: item.product_name,
      type: item.type,
      quantity: item.quantity,
      status: statusOfPaidItem(item, parcel, moment),
      service_time: item.service_start && describeTime(item.service_start),
      service_place: item.service_place,
    })),
    pickup_point: describePickupPoint(order),
    parcel: describeParcel(parcel),
  };
}

/** Lists what is in the account that these words open. */
export async function describePurchases(db: Pool, accountWords: string): Promise<z.infer<typeof purchasesResult>> {
  const purchases = await getPurchases(db, accountWords);
  return {
    purchases: purchases.map(({ paid_at, ...purchase }) => ({ ...purchase, paid_at_label: paid_at && labelOfMoment(paid_at) })),
    next_step:
      purchases.length > 0
        ? 'To go on with a purchase, use its purchase_code: get_order shows a paid one, and get_cart any other.'
        : 'Nothing is in this account yet. create_cart with account_words starts a purchase in it, and save_purchase adds an earlier one.',
  };
}

function describePickupPoint(order: Order) {
  return pickupPoints.find((point) => point.pickup_point_id === order.pickup_point_id) ?? null;
}

function describeParcel(parcel: Parcel | undefined) {
  if (!parcel) return null;
  return {
    time_zone: shopTimeZone,
    ready_at: toShopTime(parcel.ready_at),
    ready_at_label: labelOfMoment(parcel.ready_at),
    ready_in_seconds: parcel.ready_in_seconds,
    collected_at: parcel.collected_at && toShopTime(parcel.collected_at),
    collected_at_label: parcel.collected_at && labelOfMoment(parcel.collected_at),
  };
}

/** The warnings of what was ordered, as they are now. A buyer reads them here for the last time before paying. */
async function warningsOf(db: Pool, items: Item[]): Promise<string[]> {
  const warnings: string[] = [];
  for (const { product_id, product_name } of items) {
    const { warning } = await findProduct(db, product_id);
    if (warning) warnings.push(`About "${product_name}": ${warning}`);
  }
  return warnings;
}

function parcelNotice(secondsUntilReady: number): string {
  return `The parcel is ready at the pickup point ${secondsUntilReady} seconds after payment.`;
}

const nextActions: Record<PaidItemStatus, string> = {
  ready_to_download: 'Call get_file with this product_id to get the content, or open its url if downloads has one.',
  on_its_way:
    'Wait as many seconds as the ready_in_seconds of the parcel says. Then tell the buyer that it is ready, and call collect_parcel once the buyer says to.',
  ready_for_pickup:
    'Tell the buyer that the parcel is ready at the pickup point. Call collect_parcel once the buyer says to: the call stands for picking it up.',
  collected: 'Nothing: the buyer has it.',
  booked: 'Go to the service_place at the service_time and show your code: the purchase_code of this order.',
  finished: 'Nothing: the time of this service has passed.',
};
