import { McpServer } from '@modelcontextprotocol/server';
import type { Pool } from 'pg';
import * as z from 'zod';
import { BuyerError } from '../buyer-error.ts';
import { createCart, setQuantity, setTime } from '../cart/cart.ts';
import { findProducts } from '../catalog/products.ts';
import { getFile } from '../delivery/digital-files.ts';
import { collectParcel } from '../delivery/parcels.ts';
import { pickupPoints } from '../delivery/pickup-points.ts';
import type { Clock } from '../delivery/shop-time.ts';
import { checkout } from '../orders/orders.ts';
import { payOrder } from '../payments/payments.ts';
import * as results from './results.ts';

const instructions = `An online shop for digital products, physical products and services, alone or together in one cart. To buy something:
1. find_products: see what is for sale, what it costs and how many are left.
2. create_cart: get a private purchase_code. Save it.
3. Fill the cart. The type of each product says how:
   - digital or physical: set_quantity puts it in the cart or changes how many.
   - service: find_times shows its free times. set_time puts it in the cart at one of them, or changes the time.
   set_quantity with quantity 0 removes a product of any type. get_cart shows the cart again.
4. checkout: turn the cart into an order. With a physical product in the cart, also choose a pickup point.
5. pay_order: pay. Payment is simulated: no card and no real money.
6. Receive, by type:
   - digital: get_file returns the content.
   - physical: collect_parcel collects all of them in one parcel, a little while after payment.
   - service: the buyer goes to the place at the chosen time and shows the purchase_code.
get_order shows the order at any time, with the status and the next action of every item.
A paid order also has a payment_id. track_order shows with it what was bought, how far it is, and where and when it is received. It cannot open or change anything.
The cart can change until it is paid. After a change, call checkout again.
Nothing is reserved until it is paid: another buyer can still take the last product or the chosen time.
Every time has a label in words, on the clock of the shop: show it to the buyer unchanged.
Before filling the cart, tell the buyer: ${results.notices.join(' ')}
Before paying, tell the buyer the total.
No account, name or email is needed. The purchase_code is the only key to the cart and its order: share it only with the buyer. The payment_id can be shared, but first tell the buyer what it shows.
All prices are in whole euro cents: 490 means €4.90.`;

// PostgreSQL refuses text with a NUL character. No code or product_id contains the character that replaces it
// here, so the buyer gets the same answer as for any other wrong value.
const buyerText = (description: string) =>
  z
    .string({ error: `Give this as text: ${description}` })
    .overwrite((text) => text.replaceAll('\0', '\uFFFD'))
    .describe(description);

// When a field is missing, the SDK shows the buyer its name and then the error given here, which says where to
// find the value. Without one, the buyer reads "expected string, received undefined".
const purchaseCode = buyerText('The private code from create_cart');
const paymentId = buyerText('The payment_id that pay_order and get_order show, such as PAY-7K3M-9QTX-2BHD-W5RN');
const productId = buyerText('The product_id from find_products');
const serviceStart = 'The start of a free time from find_times, unchanged, such as 2027-01-04T15:00:00+01:00';
const pickupPointIds = pickupPoints.map((point) => point.pickup_point_id);

/** The input of a tool. A buyer who sends a field the tool does not know hears which fields it does know. */
function toolInput<Fields extends z.ZodRawShape>(fields: Fields) {
  const known = Object.keys(fields).join(', ') || 'none';
  return z.strictObject(fields, {
    error: (issue) =>
      issue.code === 'unrecognized_keys'
        ? `Unknown field: ${issue.keys.join(', ')}. The fields of this tool are: ${known}`
        : undefined, // the usual message
  });
}

/**
 * Creates the MCP server with every tool a buyer needs. Each tool only calls the shop's own functions.
 * Without a shopUrl nothing serves download links, so orders show none.
 */
export function createShopTools(db: Pool, shopUrl: string | undefined, secondsUntilReady: number, now: Clock): McpServer {
  const server = new McpServer({ name: 'online-shop', version: '0.1.0' }, { instructions });
  const describeCart = (code: string) => results.describeCart(db, code);
  const describeOrder = (code: string) => results.describeOrder(db, shopUrl, secondsUntilReady, code, now);

  server.registerTool(
    'find_products',
    {
      title: 'Find products',
      description: 'List everything the shop sells, with descriptions, prices and how many are left. Start here. find_times shows when a service is free.',
      inputSchema: toolInput({}),
      outputSchema: results.productsResult,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    () =>
      answer(async () => ({
        products: await findProducts(db),
        next_step:
          'To buy a product, call create_cart, then set_quantity with its product_id. ' +
          'For a service, call find_times with its product_id to see when it is free, then create_cart and set_time.',
      })),
  );

  server.registerTool(
    'create_cart',
    {
      title: 'Create a cart',
      description:
        'Start a new, empty cart. Returns its private purchase_code, which every next step needs. ' +
        'Tell the buyer to save it: it opens the cart and its order, and it cannot be recovered.',
      inputSchema: toolInput({}),
      outputSchema: results.cartResult,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    () => answer(async () => describeCart(await createCart(db))),
  );

  server.registerTool(
    'set_quantity',
    {
      title: 'Set a quantity',
      description:
        'Set how many of a product the cart holds, and see the cart. This replaces the quantity, it does not add to it, ' +
        'so repeating a call changes nothing. 0 removes the product, of any type. ' +
        'To put a service in the cart, use set_time instead. Works until the order is paid; ' +
        'a cart that was already checked out must then be checked out again.',
      inputSchema: toolInput({
        purchase_code: purchaseCode,
        product_id: productId,
        // Not int(): that refuses the hugest numbers by itself, without saying how many are left.
        quantity: z
          .number({ error: 'Give this as a whole number: how many of the product the cart must hold, or 0 to remove it' })
          .refine(Number.isInteger, 'Give this as a whole number')
          .min(0)
          .describe('A whole number. Digital product: 0 or 1. Physical product: from 0 up to its stock. Service: only 0'),
      }),
      outputSchema: results.cartResult,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ purchase_code, product_id, quantity }) =>
      answer(async () => {
        await setQuantity(db, purchase_code, product_id, quantity);
        return describeCart(purchase_code);
      }),
  );

  server.registerTool(
    'find_times',
    {
      title: 'Find times',
      description:
        'List the free times of a service in the next two weeks, up to last_day_shown, and the place where it happens. ' +
        'Every listed time is really open, public holidays included. A time up to that day that is not listed is taken or closed. ' +
        'Listing a time does not reserve it. set_time puts the service in the cart at one of them.',
      inputSchema: toolInput({ product_id: productId }),
      outputSchema: results.timesResult,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ product_id }) => answer(() => results.describeTimes(db, product_id, now)),
  );

  server.registerTool(
    'set_time',
    {
      title: 'Set the time of a service',
      description:
        'Put a service in the cart at one of its free times, and see the cart. A cart holds a service once: ' +
        'another time replaces the first one, and repeating a call changes nothing. The time is not reserved until the order ' +
        'is paid. To remove the service, call set_quantity with quantity 0. Works until the order is paid; ' +
        'a cart that was already checked out must then be checked out again.',
      inputSchema: toolInput({
        purchase_code: purchaseCode,
        product_id: productId,
        start: z.iso.datetime({ offset: true, error: `Give this with its date and offset: ${serviceStart}` }).describe(serviceStart),
      }),
      outputSchema: results.cartResult,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ purchase_code, product_id, start }) =>
      answer(async () => {
        await setTime(db, purchase_code, product_id, new Date(start), now);
        return describeCart(purchase_code);
      }),
  );

  server.registerTool(
    'get_cart',
    {
      title: 'See a cart',
      description:
        'See what a cart holds, what it costs today and, for a physical product, the pickup points to choose from. ' +
        'Works until the order is paid; then get_order shows what was bought.',
      inputSchema: toolInput({ purchase_code: purchaseCode }),
      outputSchema: results.cartResult,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ purchase_code }) => answer(() => describeCart(purchase_code)),
  );

  server.registerTool(
    'checkout',
    {
      title: 'Check out',
      description:
        'Turn the cart, as it is now, into its order with fixed prices. Nothing is paid or reserved yet. ' +
        'Checking out again replaces the order and gives it a new checkout_number, until it is paid.',
      inputSchema: toolInput({
        purchase_code: purchaseCode,
        pickup_point_id: z
          .enum(pickupPointIds, { error: `Give one of ${pickupPointIds.join(', ')}. get_cart describes them in pickup_points` })
          .optional()
          .describe('Where to collect the parcel. Required with a physical product in the cart, refused without one'),
      }),
      outputSchema: results.orderResult,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    ({ purchase_code, pickup_point_id }) =>
      answer(async () => {
        await checkout(db, purchase_code, pickup_point_id, now);
        return describeOrder(purchase_code);
      }),
  );

  server.registerTool(
    'pay_order',
    {
      title: 'Pay for an order',
      description:
        'Pay the full amount of an order. Payment is simulated: it needs no card and moves no real money. ' +
        'It succeeds when every product is still in stock and every chosen time is still free. Otherwise nothing is charged and the answer says what to do. ' +
        `Safe to repeat: an order is paid only once. Tell the buyer first: ${results.notices.join(' ')}`,
      inputSchema: toolInput({
        purchase_code: purchaseCode,
        checkout_number: z
          .int({ error: 'Give this as a whole number: the checkout_number that checkout and get_order show' })
          .describe('The checkout_number of the order the buyer agreed to. A newer checkout or a changed cart is not charged'),
        simulate_decline: z
          .boolean({ error: 'Give this as true to try out a declined payment, or leave it out to pay' })
          .optional()
          .describe('true tries out a declined payment: nothing is charged. Leave it out to pay'),
      }),
      outputSchema: results.orderResult,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ purchase_code, checkout_number, simulate_decline = false }) =>
      answer(async () => {
        await payOrder(db, purchase_code, checkout_number, simulate_decline, now);
        return describeOrder(purchase_code);
      }),
  );

  server.registerTool(
    'get_order',
    {
      title: 'See an order',
      description:
        'See what an order holds, whether it is paid, and the status and next action of every item. ' +
        'After payment it also shows any download links, when the parcel is ready, when and where to go for a service, and the payment_id.',
      inputSchema: toolInput({ purchase_code: purchaseCode }),
      outputSchema: results.orderResult,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ purchase_code }) => answer(() => describeOrder(purchase_code)),
  );

  server.registerTool(
    'track_order',
    {
      title: 'Track an order',
      description:
        'See how far a paid order is, with only its payment_id: what was bought, when it was paid, the status of every item, when and where ' +
        'to collect the parcel, and when and where a service is. It opens and changes nothing: everything else needs the purchase_code.',
      inputSchema: toolInput({ payment_id: paymentId }),
      outputSchema: results.trackingResult,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ payment_id }) => answer(() => results.describeTracking(db, secondsUntilReady, payment_id, now)),
  );

  server.registerTool(
    'get_file',
    {
      title: 'Get a file',
      description: 'Get the content of a digital product from a paid order, as often as needed.',
      inputSchema: toolInput({ purchase_code: purchaseCode, product_id: productId }),
      outputSchema: results.fileResult,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ purchase_code, product_id }) =>
      answer(async () => {
        const file = await getFile(db, purchase_code, product_id);
        // Every file in the shop is text. Any other file fails here instead of arriving damaged.
        const content = new TextDecoder('utf-8', { fatal: true }).decode(file.content);
        return { product_id, file_name: file.file_name, media_type: file.media_type, content };
      }),
  );

  server.registerTool(
    'collect_parcel',
    {
      title: 'Collect the parcel',
      description:
        'Collect the parcel with all physical products of a paid order at its pickup point. ' +
        'Collecting is simulated: this call stands for the buyer picking it up. ' +
        'It works once the parcel is ready: get_order shows how many seconds that takes. Repeating it changes nothing.',
      inputSchema: toolInput({ purchase_code: purchaseCode }),
      outputSchema: results.orderResult,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ purchase_code }) =>
      answer(async () => {
        await collectParcel(db, purchase_code, secondsUntilReady);
        return describeOrder(purchase_code);
      }),
  );

  return server;
}

/** Turns the outcome of a tool into its result. The SDK sends the message of a thrown error to the buyer. */
async function answer<Result extends object>(work: () => Promise<Result>) {
  try {
    return { structuredContent: await work() };
  } catch (error) {
    if (error instanceof BuyerError) return results.describeRefusal(error);
    console.error('A tool failed:', error);
    throw new Error('Something went wrong in the shop, not in your request. It is safe to try the same call again.');
  }
}
