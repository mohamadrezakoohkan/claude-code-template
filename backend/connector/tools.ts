import { McpServer } from '@modelcontextprotocol/server';
import type { Pool } from 'pg';
import * as z from 'zod';
import { BuyerError } from '../buyer-error.ts';
import { createCart, setQuantity } from '../cart/cart.ts';
import { findProducts } from '../catalog/products.ts';
import { getFile } from '../delivery/digital-files.ts';
import { collectParcel } from '../delivery/parcels.ts';
import { pickupPoints } from '../delivery/pickup-points.ts';
import { checkout } from '../orders/orders.ts';
import { payOrder } from '../payments/payments.ts';
import * as results from './results.ts';

const instructions = `An online shop for digital and physical products. To buy something:
1. find_products: see what is for sale, what it costs and how many are left.
2. create_cart: get a private purchase_code. Save it.
3. set_quantity: put products in the cart, change how many, or remove them. get_cart shows the cart again.
4. checkout: turn the cart into an order. With a physical product in the cart, also choose a pickup point.
5. pay_order: pay. Payment is simulated: no card and no real money.
6. Receive: get_file returns a digital product. collect_parcel collects the physical ones, a little while after payment.
get_order shows the order at any time, with the status and the next action of every item.
The cart can change until it is paid. After a change, call checkout again.
Before paying, tell the buyer: ${results.notices.join(' ')}
No account, name or email is needed. The purchase_code is the only key to the cart and its order: share it only with the buyer.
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
const productId = buyerText('The product_id from find_products');
const pickupPointIds = pickupPoints.map((point) => point.pickup_point_id);

/**
 * Creates the MCP server with every tool a buyer needs. Each tool only calls the shop's own functions.
 * Every input is a strictObject, so a buyer who sends a field the shop does not know hears about it.
 */
export function createShopTools(db: Pool, shopUrl: string, secondsUntilReady: number): McpServer {
  const server = new McpServer({ name: 'online-shop', version: '0.1.0' }, { instructions });
  const describeCart = (code: string) => results.describeCart(db, code);
  const describeOrder = (code: string) => results.describeOrder(db, shopUrl, secondsUntilReady, code);

  server.registerTool(
    'find_products',
    {
      title: 'Find products',
      description: 'List everything the shop sells, with descriptions, prices and how many are left. Start here.',
      inputSchema: z.strictObject({}),
      outputSchema: results.productsResult,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    () =>
      answer(async () => ({
        products: await findProducts(db),
        next_step: 'To buy a product, call create_cart, then set_quantity with its product_id.',
      })),
  );

  server.registerTool(
    'create_cart',
    {
      title: 'Create a cart',
      description:
        'Start a new, empty cart. Returns its private purchase_code, which every next step needs. ' +
        'Tell the buyer to save it: it opens the cart and its order, and it cannot be recovered.',
      inputSchema: z.strictObject({}),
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
        'so repeating a call changes nothing. 0 removes the product. Works until the order is paid; ' +
        'a cart that was already checked out must then be checked out again.',
      inputSchema: z.strictObject({
        purchase_code: purchaseCode,
        product_id: productId,
        // Not int(): that refuses the hugest numbers by itself, without saying how many are left.
        quantity: z
          .number({ error: 'Give this as a whole number: how many of the product the cart must hold, or 0 to remove it' })
          .multipleOf(1)
          .min(0)
          .describe('A whole number. Digital product: 0 or 1. Physical product: from 0 up to its stock'),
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
    'get_cart',
    {
      title: 'See a cart',
      description:
        'See what a cart holds, what it costs today and, for a physical product, the pickup points to choose from. ' +
        'Works until the order is paid; then get_order shows what was bought.',
      inputSchema: z.strictObject({ purchase_code: purchaseCode }),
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
      inputSchema: z.strictObject({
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
        await checkout(db, purchase_code, pickup_point_id);
        return describeOrder(purchase_code);
      }),
  );

  server.registerTool(
    'pay_order',
    {
      title: 'Pay for an order',
      description:
        'Pay the full amount of an order. Payment is simulated: it needs no card and moves no real money. ' +
        'It succeeds when every product is still in stock. Otherwise nothing is charged and the answer says what to do. ' +
        `Safe to repeat: an order is paid only once. Tell the buyer first: ${results.notices.join(' ')}`,
      inputSchema: z.strictObject({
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
        await payOrder(db, purchase_code, checkout_number, simulate_decline);
        return describeOrder(purchase_code);
      }),
  );

  server.registerTool(
    'get_order',
    {
      title: 'See an order',
      description:
        'See what an order holds, whether it is paid, and the status and next action of every item. ' +
        'After payment it also shows the download links and when the parcel is ready.',
      inputSchema: z.strictObject({ purchase_code: purchaseCode }),
      outputSchema: results.orderResult,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ purchase_code }) => answer(() => describeOrder(purchase_code)),
  );

  server.registerTool(
    'get_file',
    {
      title: 'Get a file',
      description: 'Get the content of a digital product from a paid order, as often as needed.',
      inputSchema: z.strictObject({ purchase_code: purchaseCode, product_id: productId }),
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
        'It works once the parcel is ready: get_order shows how many seconds that takes. Repeating it changes nothing.',
      inputSchema: z.strictObject({ purchase_code: purchaseCode }),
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
async function answer<Result>(work: () => Promise<Result>): Promise<{ structuredContent: Result }> {
  try {
    return { structuredContent: await work() };
  } catch (error) {
    if (error instanceof BuyerError) throw error;
    console.error('A tool failed:', error);
    throw new Error('Something went wrong in the shop, not in your request. It is safe to try the same call again.');
  }
}
