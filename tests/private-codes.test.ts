import assert from 'node:assert/strict';
import { request } from 'node:http';
import { test } from 'node:test';
import {
  type CartResult,
  classId,
  ebookId,
  fillCart,
  openTestShop,
  type OrderResult,
  paymentFor,
  placeOrder,
  placePaidOrder,
} from './test-shop.ts';

test('one code nobody can guess opens the cart and its order', async (t) => {
  const shop = await openTestShop(t);
  const cart = await fillCart(shop);
  const { purchase_code } = cart;
  assert.match(purchase_code, /^purchase_[0-9a-f]{32}$/, '32 hexadecimal digits are 128 bits');

  const order = await shop.call<OrderResult>('checkout', { purchase_code });
  assert.equal(order.purchase_code, purchase_code);
  assert.deepEqual((await shop.call<CartResult>('get_cart', { purchase_code })).items, cart.items);
  assert.deepEqual(await shop.call('get_order', { purchase_code }), order);
});

test('nothing can be downloaded before payment', async (t) => {
  const shop = await openTestShop(t);
  const order = await placeOrder(shop);
  assert.deepEqual(order.downloads, []);

  // Even a buyer who works out the link gets nothing until the order is paid.
  const link = new URL(`/downloads/${order.purchase_code}/${ebookId}`, shop.mcpUrl);
  const beforePayment = await fetch(link);
  assert.equal(beforePayment.status, 404);
  assert.doesNotMatch(await beforePayment.text(), /HOW THIS SHOP WORKS/);

  const paidOrder = await shop.call<OrderResult>('pay_order', paymentFor(order));
  assert.equal(paidOrder.downloads[0]?.url, link.href);
  const afterPayment = await fetch(link);
  assert.equal(afterPayment.status, 200);
  assert.match(await afterPayment.text(), /HOW THIS SHOP WORKS/);
});

test('every tool answers every wrong code with the same words', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code, payment_id } = await placePaidOrder(shop);
  const log = t.mock.method(console, 'error', () => {});
  const otherInput = {
    set_quantity: { product_id: ebookId, quantity: 1 },
    set_time: { product_id: classId, start: '2027-01-04T10:00:00+01:00' },
    get_cart: {},
    checkout: {},
    pay_order: { checkout_number: 1 },
    get_order: {},
    get_file: { product_id: ebookId },
    collect_parcel: {},
    save_purchase: { account_words: (await shop.call<{ account_words: string }>('create_account')).account_words },
  };

  const { tools } = await shop.client.listTools();
  const toolsWithACode = tools.filter((tool) => tool.inputSchema.properties?.purchase_code).map((tool) => tool.name);
  assert.deepEqual(toolsWithACode, Object.keys(otherInput));

  const almostTheCode = purchase_code.slice(0, -1) + (purchase_code.endsWith('0') ? '1' : '0');
  for (const [tool, input] of Object.entries(otherInput)) {
    // The payment ID can only look, with track_order.
    for (const wrongCode of ['nonsense', '', almostTheCode, purchase_code.toUpperCase(), `${purchase_code}\0`, payment_id]) {
      const message = await shop.callAndFail(tool, { purchase_code: wrongCode, ...input });
      assert.equal(message, 'No cart or order has this purchase code. Check the code, or call create_cart to start a new cart.');
    }
  }
  assert.equal(log.mock.callCount(), 0, 'a mistake of the buyer is not a fault in the shop');
});

test('a product_id with a NUL character is wrong like any other', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await placePaidOrder(shop);
  const { purchase_code: openCart } = await fillCart(shop);
  const log = t.mock.method(console, 'error', () => {});

  for (const [tool, input] of [
    ['set_quantity', { purchase_code: openCart, quantity: 1 }],
    ['get_file', { purchase_code }],
    ['find_times', {}],
    ['set_time', { purchase_code: openCart, start: '2027-01-04T10:00:00+01:00' }],
  ] as const) {
    const wrong = await shop.callAndFail(tool, { ...input, product_id: 'nonsense' });
    assert.equal(await shop.callAndFail(tool, { ...input, product_id: `${ebookId}\0` }), wrong);
  }
  assert.equal(log.mock.callCount(), 0, 'a mistake of the buyer is not a fault in the shop');
});

test('a wrong download link says the same as the link of an unpaid order', async (t) => {
  const shop = await openTestShop(t);
  const unpaidOrder = await placeOrder(shop);
  const { purchase_code: paidCode } = await placePaidOrder(shop);

  const open = async (path: string) => {
    const response = await fetch(new URL(path, shop.mcpUrl));
    return { status: response.status, text: await response.text() };
  };
  const unpaid = await open(`/downloads/${unpaidOrder.purchase_code}/${ebookId}`);
  assert.equal(unpaid.status, 404);
  assert.deepEqual(await open(`/downloads/purchase_00000000000000000000000000000000/${ebookId}`), unpaid);
  assert.deepEqual(await open(`/downloads/${paidCode}/no-such-product`), unpaid);
  assert.deepEqual(await open(`/downloads/${paidCode}/%00`), unpaid);
  assert.deepEqual(await open(`/downloads/${paidCode}`), unpaid);
});

test('a web page from another site cannot use the shop through a visitor\'s browser', async (t) => {
  const shop = await openTestShop(t);

  const response = await fetch(shop.mcpUrl, { method: 'POST', headers: { origin: 'https://example.com' } });

  assert.equal(response.status, 403);
});

test('a request for another host name is refused, also with a paid download link', async (t) => {
  const shop = await openTestShop(t);
  const { downloads } = await placePaidOrder(shop);

  // This is what a browser sends when another site points its own name at this computer.
  const statusFor = (url: string, host: string) =>
    new Promise<number | undefined>((resolve, reject) => {
      request(url, { headers: { host } }, (response) => {
        response.resume();
        resolve(response.statusCode);
      })
        .on('error', reject)
        .end();
    });

  assert.equal(await statusFor(shop.mcpUrl, 'example.com'), 403);
  assert.equal(await statusFor(downloads[0]!.url, 'example.com'), 403);
  assert.equal(await statusFor(downloads[0]!.url, 'localhost'), 200);
});
