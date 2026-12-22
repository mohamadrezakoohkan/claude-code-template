import { McpServer } from '@modelcontextprotocol/server';
import type { Pool } from 'pg';
import * as z from 'zod';
import { BuyerError } from '../buyer-error.ts';
import { addToCart, createCart, getCart } from '../cart/cart.ts';
import { findProducts } from '../catalog/products.ts';
import { listFiles } from '../delivery/digital-files.ts';
import { checkout, getOrder } from '../orders/orders.ts';
import { payOrder } from '../payments/payments.ts';
import { downloadLink } from './downloads.ts';

const instructions = `An online shop. To buy something:
1. find_products: see what is for sale and what it costs.
2. create_cart: get a private cart_code.
3. add_to_cart: put a product in the cart.
4. checkout: turn the cart into an order and get a private order_code.
5. pay_order: pay. Payment is simulated: no card and no real money.
6. Open the download link in the result. get_order shows it again at any time.
No account, name or email is needed. The codes are the only keys to the cart and the order: keep them, and share them only with the buyer.
All prices are in whole euro cents: 490 means €4.90.`;

const euroCents = z.number().int().describe('Whole euro cents: 490 means €4.90');
const nextStep = z.string().describe('What to do next');

// PostgreSQL refuses text with a NUL character. No code or product_id contains the character that replaces it
// here, so the buyer gets the same answer as for any other wrong value.
const buyerText = z.string().overwrite((text) => text.replaceAll('\0', '\uFFFD'));
const cartCode = buyerText.describe('The private code from create_cart');
const orderCode = buyerText.describe('The private code from checkout');

const items = z.array(z.object({ product_id: z.string(), product_name: z.string(), price_euro_cents: euroCents }));

const productsResult = z.object({
  products: z.array(
    z.object({ product_id: z.string(), name: z.string(), description: z.string(), price_euro_cents: euroCents }),
  ),
  next_step: nextStep,
});

const cartResult = z.object({
  cart_code: cartCode,
  items,
  total_euro_cents: euroCents,
  next_step: nextStep,
});

const orderResult = z.object({
  order_code: orderCode,
  status: z.enum(['awaiting_payment', 'paid']),
  items,
  total_euro_cents: euroCents,
  downloads: z
    .array(z.object({ product_id: z.string(), file_name: z.string(), url: z.string() }))
    .describe('The files the buyer receives. Empty until the order is paid'),
  next_step: nextStep,
});

/**
 * Creates the MCP server with every tool a buyer needs. Each tool only calls the shop's own functions.
 * Every input is a strictObject, so a buyer who sends a field the shop does not know hears about it.
 */
export function createShopTools(db: Pool, shopUrl: string): McpServer {
  const server = new McpServer({ name: 'online-shop', version: '0.1.0' }, { instructions });

  server.registerTool(
    'find_products',
    {
      title: 'Find products',
      description: 'List everything the shop sells, with descriptions and prices. Start here.',
      inputSchema: z.strictObject({}),
      outputSchema: productsResult,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    () =>
      answer(async () => ({
        products: await findProducts(db),
        next_step: 'To buy a product, call create_cart, then add_to_cart with its product_id.',
      })),
  );

  server.registerTool(
    'create_cart',
    {
      title: 'Create a cart',
      description: 'Start a new, empty cart. Returns its private cart_code, which the next steps need.',
      inputSchema: z.strictObject({}),
      outputSchema: cartResult,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    () => answer(async () => describeCart(await createCart(db))),
  );

  server.registerTool(
    'add_to_cart',
    {
      title: 'Add to cart',
      description:
        'Put a product in a cart and see what the cart holds. ' +
        'A cart holds each digital product once, so adding it again changes nothing.',
      inputSchema: z.strictObject({
        cart_code: cartCode,
        product_id: buyerText.describe('The product_id from find_products'),
      }),
      outputSchema: cartResult,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ cart_code, product_id }) =>
      answer(async () => {
        await addToCart(db, cart_code, product_id);
        return describeCart(cart_code);
      }),
  );

  server.registerTool(
    'checkout',
    {
      title: 'Check out',
      description:
        'Turn a cart into an order with fixed prices. Returns its private order_code. Nothing is paid yet. ' +
        'Safe to repeat: the same cart always gives the same order.',
      inputSchema: z.strictObject({ cart_code: cartCode }),
      outputSchema: orderResult,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ cart_code }) => answer(async () => describeOrder(await checkout(db, cart_code))),
  );

  server.registerTool(
    'pay_order',
    {
      title: 'Pay for an order',
      description:
        'Pay the full amount of an order and receive the download links. ' +
        'Payment is simulated: it needs no card, moves no real money and always succeeds. ' +
        'Safe to repeat: an order is paid only once.',
      inputSchema: z.strictObject({ order_code: orderCode }),
      outputSchema: orderResult,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ order_code }) =>
      answer(async () => {
        await payOrder(db, order_code);
        return describeOrder(order_code);
      }),
  );

  server.registerTool(
    'get_order',
    {
      title: 'See an order',
      description: 'See what an order contains, whether it is paid and, once it is, its download links.',
      inputSchema: z.strictObject({ order_code: orderCode }),
      outputSchema: orderResult,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ order_code }) => answer(() => describeOrder(order_code)),
  );

  async function describeCart(cart_code: string): Promise<z.infer<typeof cartResult>> {
    const cart = await getCart(db, cart_code);
    return {
      ...cart,
      next_step:
        cart.items.length === 0
          ? 'Call add_to_cart with this cart_code and a product_id from find_products.'
          : 'Call checkout with this cart_code to order these items, or add_to_cart to add another product.',
    };
  }

  async function describeOrder(order_code: string): Promise<z.infer<typeof orderResult>> {
    const order = await getOrder(db, order_code);
    if (order.status === 'awaiting_payment') {
      return { ...order, downloads: [], next_step: 'Call pay_order with this order_code to pay and get the download links.' };
    }
    const files = await listFiles(db, order_code);
    return {
      ...order,
      downloads: files.map((file) => ({ ...file, url: downloadLink(shopUrl, order_code, file.product_id) })),
      next_step: 'Open each url in downloads to receive the files. Keep the order_code: get_order shows the links again.',
    };
  }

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
