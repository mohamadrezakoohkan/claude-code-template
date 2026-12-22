import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { type CartResult, ebookId, fillCart, openTestShop, type OrderResult, placeOrder } from './test-shop.ts';

type ProductsResult = {
  products: { product_id: string; name: string; description: string; price_euro_cents: number }[];
};

// Clients speak one of two generations of the MCP protocol. Both must be able to buy.
for (const protocol of ['legacy', 'auto'] as const) {
  test(`a buyer gets the e-book, from find to receive (${protocol} protocol)`, async (t) => {
    const shop = await openTestShop(t, { protocol });
    assert.equal(shop.client.getProtocolEra(), protocol === 'auto' ? 'modern' : 'legacy');

    const { products } = await shop.call<ProductsResult>('find_products');
    const ebook = products.find((product) => product.product_id === ebookId);
    assert.equal(ebook?.price_euro_cents, 490);

    const emptyCart = await shop.call<CartResult>('create_cart');
    assert.deepEqual(emptyCart.items, []);

    const cart = await shop.call<CartResult>('add_to_cart', { cart_code: emptyCart.cart_code, product_id: ebookId });
    assert.deepEqual(cart.items, [{ product_id: ebookId, product_name: ebook.name, price_euro_cents: 490 }]);
    assert.equal(cart.total_euro_cents, 490);

    const order = await shop.call<OrderResult>('checkout', { cart_code: cart.cart_code });
    assert.equal(order.status, 'awaiting_payment');
    assert.deepEqual(order.items, cart.items);
    assert.equal(order.total_euro_cents, 490);

    const paidOrder = await shop.call<OrderResult>('pay_order', { order_code: order.order_code });
    assert.equal(paidOrder.status, 'paid');
    assert.equal(paidOrder.downloads.length, 1);
    assert.deepEqual(await shop.call('get_order', { order_code: order.order_code }), paidOrder);

    const download = await fetch(paidOrder.downloads[0]!.url);
    assert.equal(download.status, 200);
    assert.equal(download.headers.get('content-type'), 'text/plain; charset=utf-8');
    assert.equal(download.headers.get('content-disposition'), 'attachment; filename="the-mending-hour.txt"');
    const originalFile = await readFile(new URL('../database/sample-ebook.txt', import.meta.url), 'utf8');
    assert.equal(await download.text(), originalFile);
  });
}

test('a program can look at a download without fetching it', async (t) => {
  const shop = await openTestShop(t);
  const { order_code } = await placeOrder(shop);
  const { downloads } = await shop.call<OrderResult>('pay_order', { order_code });
  const url = downloads[0]!.url;

  const look = await fetch(url, { method: 'HEAD' });
  const download = await fetch(url);

  assert.equal(look.status, 200);
  assert.equal(await look.text(), '');
  for (const header of ['content-type', 'content-length', 'content-disposition']) {
    assert.equal(look.headers.get(header), download.headers.get(header));
  }
  assert.equal(download.headers.get('content-length'), String((await download.arrayBuffer()).byteLength));
});

test('every tool refuses a field it does not know', async (t) => {
  const shop = await openTestShop(t);
  const cart_code = await fillCart(shop);
  const { order_code } = await placeOrder(shop);
  const correctInput: Record<string, Record<string, string>> = {
    find_products: {},
    create_cart: {},
    add_to_cart: { cart_code, product_id: ebookId },
    checkout: { cart_code },
    pay_order: { order_code },
    get_order: { order_code },
  };

  const { tools } = await shop.client.listTools();
  for (const { name } of tools) {
    const message = await shop.callAndFail(name, { ...correctInput[name], quantity: '3' });
    assert.match(message, /Unrecognized key: "quantity"/);
  }

  // The refused calls changed nothing.
  assert.equal((await shop.call<OrderResult>('get_order', { order_code })).status, 'awaiting_payment');
  assert.equal((await shop.db.query('SELECT 1 FROM orders')).rows.length, 1);
});

test('the tools explain themselves to a buyer who has no other help', async (t) => {
  const shop = await openTestShop(t);

  const { tools } = await shop.client.listTools();
  assert.deepEqual(
    tools.map((tool) => tool.name),
    ['find_products', 'create_cart', 'add_to_cart', 'checkout', 'pay_order', 'get_order'],
  );
  for (const tool of tools) {
    assert.ok(tool.description, `${tool.name} has no description`);
    assert.ok(shop.client.getInstructions()?.includes(tool.name), `the instructions do not mention ${tool.name}`);
  }

  // Each result names the tool that comes next.
  const nextStep = async (tool: string, args?: Record<string, string>) =>
    (await shop.call<{ next_step: string }>(tool, args)).next_step;
  assert.match(await nextStep('find_products'), /create_cart/);
  assert.match(await nextStep('create_cart'), /add_to_cart/);
  const cart_code = await fillCart(shop);
  assert.match(await nextStep('add_to_cart', { cart_code, product_id: ebookId }), /checkout/);
  assert.match(await nextStep('checkout', { cart_code }), /pay_order/);
  const { order_code } = await shop.call<OrderResult>('checkout', { cart_code });
  assert.match(await nextStep('pay_order', { order_code }), /downloads/);
});

test('a cart holds the e-book once, however often it is added', async (t) => {
  const shop = await openTestShop(t);
  const cart_code = await fillCart(shop);

  const cart = await shop.call<CartResult>('add_to_cart', { cart_code, product_id: ebookId });

  assert.equal(cart.items.length, 1);
  assert.equal(cart.total_euro_cents, 490);
});

test('an unknown product cannot be added to a cart', async (t) => {
  const shop = await openTestShop(t);
  const { cart_code } = await shop.call<CartResult>('create_cart');

  const message = await shop.callAndFail('add_to_cart', { cart_code, product_id: 'no-such-product' });

  assert.match(message, /find_products/);
});

test('an empty cart cannot be checked out', async (t) => {
  const shop = await openTestShop(t);
  const { cart_code } = await shop.call<CartResult>('create_cart');

  const message = await shop.callAndFail('checkout', { cart_code });

  assert.match(message, /cart is empty.*add_to_cart/);
  // The failed attempt left nothing behind: the same cart can still be filled and ordered.
  await shop.call('add_to_cart', { cart_code, product_id: ebookId });
  const order = await shop.call<OrderResult>('checkout', { cart_code });
  assert.equal(order.items.length, 1);
});

test('a cart that is checked out can no longer change', async (t) => {
  const shop = await openTestShop(t);
  const cart_code = await fillCart(shop);
  await shop.call('checkout', { cart_code });

  const message = await shop.callAndFail('add_to_cart', { cart_code, product_id: ebookId });

  assert.match(message, /already checked out/);
});

test('an order keeps its name and price when the catalog changes', async (t) => {
  const shop = await openTestShop(t);
  const order = await placeOrder(shop);

  await shop.db.query(`UPDATE products SET price_euro_cents = 990, name = 'New name'`);
  const { products } = await shop.call<ProductsResult>('find_products');
  assert.equal(products[0]?.price_euro_cents, 990);

  const paidOrder = await shop.call<OrderResult>('pay_order', { order_code: order.order_code });
  assert.deepEqual(paidOrder.items, order.items);
  assert.equal(paidOrder.total_euro_cents, 490);
  const payments = await shop.db.query('SELECT amount_euro_cents FROM payments');
  assert.deepEqual(payments.rows, [{ amount_euro_cents: 490 }]);
});
