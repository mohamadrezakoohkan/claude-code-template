import assert from 'node:assert/strict';
import { request } from 'node:http';
import { test } from 'node:test';
import { ebookId, fillCart, openTestShop, type OrderResult, placeOrder } from './test-shop.ts';

test('nothing can be downloaded before payment', async (t) => {
  const shop = await openTestShop(t);
  const order = await placeOrder(shop);
  assert.deepEqual(order.downloads, []);

  // Even a buyer who works out the link gets nothing until the order is paid.
  const link = new URL(`/downloads/${order.order_code}/${ebookId}`, shop.mcpUrl);
  const beforePayment = await fetch(link);
  assert.equal(beforePayment.status, 404);
  assert.doesNotMatch(await beforePayment.text(), /MENDING/);

  const paidOrder = await shop.call<OrderResult>('pay_order', { order_code: order.order_code });
  assert.equal(paidOrder.downloads[0]?.url, link.href);
  const afterPayment = await fetch(link);
  assert.equal(afterPayment.status, 200);
  assert.match(await afterPayment.text(), /MENDING/);
});

test('a wrong code reveals nothing about any cart or order', async (t) => {
  const shop = await openTestShop(t);
  const cartCode = await fillCart(shop);
  const { order_code: orderCode } = await placeOrder(shop);
  await shop.call('pay_order', { order_code: orderCode });

  const almostTheOrderCode = orderCode.slice(0, -1) + (orderCode.endsWith('0') ? '1' : '0');
  const almostTheCartCode = cartCode.slice(0, -1) + (cartCode.endsWith('0') ? '1' : '0');

  // Each tool answers every wrong code with the same words, also when the code is real but of the other kind.
  for (const tool of ['get_order', 'pay_order']) {
    const unknown = await shop.callAndFail(tool, { order_code: 'nonsense' });
    assert.match(unknown, /No order has this order_code/);
    assert.equal(await shop.callAndFail(tool, { order_code: almostTheOrderCode }), unknown);
    assert.equal(await shop.callAndFail(tool, { order_code: cartCode }), unknown);
  }
  const unknownCart = await shop.callAndFail('checkout', { cart_code: 'nonsense' });
  assert.match(unknownCart, /No cart has this cart_code/);
  assert.equal(await shop.callAndFail('checkout', { cart_code: almostTheCartCode }), unknownCart);
  assert.equal(await shop.callAndFail('checkout', { cart_code: orderCode }), unknownCart);
  assert.equal(await shop.callAndFail('add_to_cart', { cart_code: almostTheCartCode, product_id: ebookId }), unknownCart);
});

test('a code or product_id with a NUL character is wrong like any other', async (t) => {
  const shop = await openTestShop(t);
  const cart_code = await fillCart(shop);
  const { order_code } = await placeOrder(shop);
  const log = t.mock.method(console, 'error', () => {});

  for (const [tool, wrong, withNul] of [
    ['get_order', { order_code: 'nonsense' }, { order_code: `${order_code}\0` }],
    ['pay_order', { order_code: 'nonsense' }, { order_code: `${order_code}\0` }],
    ['checkout', { cart_code: 'nonsense' }, { cart_code: `${cart_code}\0` }],
    ['add_to_cart', { cart_code: 'nonsense', product_id: ebookId }, { cart_code: `${cart_code}\0`, product_id: ebookId }],
    ['add_to_cart', { cart_code, product_id: 'nonsense' }, { cart_code, product_id: `${ebookId}\0` }],
  ] as const) {
    assert.equal(await shop.callAndFail(tool, withNul), await shop.callAndFail(tool, wrong));
  }
  assert.equal(log.mock.callCount(), 0, 'a mistake of the buyer is not a fault in the shop');
});

test('a wrong download link says the same as the link of an unpaid order', async (t) => {
  const shop = await openTestShop(t);
  const unpaidOrder = await placeOrder(shop);
  const { order_code: paidCode } = await placeOrder(shop);
  await shop.call('pay_order', { order_code: paidCode });

  const open = async (path: string) => {
    const response = await fetch(new URL(path, shop.mcpUrl));
    return { status: response.status, text: await response.text() };
  };
  const unpaid = await open(`/downloads/${unpaidOrder.order_code}/${ebookId}`);
  assert.equal(unpaid.status, 404);
  assert.deepEqual(await open(`/downloads/order_00000000000000000000000000000000/${ebookId}`), unpaid);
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
  const { order_code } = await placeOrder(shop);
  const { downloads } = await shop.call<OrderResult>('pay_order', { order_code });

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
