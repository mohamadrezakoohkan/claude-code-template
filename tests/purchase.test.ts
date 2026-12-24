import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  type CartResult,
  classId,
  consultationId,
  countRows,
  ebookId,
  fillCart,
  letTimePass,
  mugId,
  notebookId,
  openTestShop,
  type OrderResult,
  paymentFor,
  placeOrder,
  placePaidOrder,
  stockOf,
  type TimesResult,
} from './test-shop.ts';

type ProductsResult = {
  products: {
    product_id: string;
    name: string;
    description: string;
    type: string;
    price_euro_cents: number;
    stock: number | null;
  }[];
};
type FileResult = { product_id: string; file_name: string; media_type: string; content: string };

const originalFile = await readFile(new URL('../database/sample-ebook.txt', import.meta.url), 'utf8');

// Clients speak one of two generations of the MCP protocol. Both must be able to buy.
for (const protocol of ['legacy', 'auto'] as const) {
  test(`a buyer gets the e-book, from find to receive (${protocol} protocol)`, async (t) => {
    const shop = await openTestShop(t, { protocol });
    assert.equal(shop.client.getProtocolEra(), protocol === 'auto' ? 'modern' : 'legacy');

    const { products } = await shop.call<ProductsResult>('find_products');
    const ebook = products.find((product) => product.product_id === ebookId);
    assert.equal(ebook?.price_euro_cents, 490);
    assert.equal(ebook.type, 'digital');
    assert.equal(ebook.stock, null);

    const emptyCart = await shop.call<CartResult>('create_cart');
    assert.deepEqual(emptyCart.items, []);
    const { purchase_code } = emptyCart;

    const cart = await shop.call<CartResult>('set_quantity', { purchase_code, product_id: ebookId, quantity: 1 });
    const item = {
      product_id: ebookId,
      product_name: ebook.name,
      type: 'digital',
      quantity: 1,
      price_euro_cents: 490,
      service_time: null,
      service_place: null,
    };
    assert.deepEqual(cart.items, [item]);
    assert.equal(cart.total_euro_cents, 490);
    assert.deepEqual(cart.pickup_points, []);

    const order = await shop.call<OrderResult>('checkout', { purchase_code });
    assert.equal(order.status, 'awaiting_payment');
    assert.partialDeepStrictEqual(order.items, [{ ...item, status: 'awaiting_payment' }]);
    assert.equal(order.total_euro_cents, 490);
    assert.equal(order.pickup_point, null);

    const paidOrder = await shop.call<OrderResult>('pay_order', paymentFor(order));
    assert.equal(paidOrder.status, 'paid');
    assert.partialDeepStrictEqual(paidOrder.items, [{ ...item, status: 'ready_to_download' }]);
    assert.match(paidOrder.items[0]!.next_action, /get_file/);
    assert.equal(paidOrder.parcel, null);
    assert.equal(paidOrder.downloads.length, 1);
    assert.deepEqual(await shop.call('get_order', { purchase_code }), paidOrder);

    // The buyer can get the content from the connector itself, as often as they ask.
    for (let time = 1; time <= 3; time++) {
      assert.deepEqual(await shop.call<FileResult>('get_file', { purchase_code, product_id: ebookId }), {
        product_id: ebookId,
        file_name: 'e-book.txt',
        media_type: 'text/plain; charset=utf-8',
        content: originalFile,
      });
    }

    const download = await fetch(paidOrder.downloads[0]!.url);
    assert.equal(download.status, 200);
    assert.equal(download.headers.get('content-type'), 'text/plain; charset=utf-8');
    assert.equal(download.headers.get('content-disposition'), 'attachment; filename="e-book.txt"');
    assert.equal(await download.text(), originalFile);
  });
}

test('a buyer gets a physical product, from find to receive', async (t) => {
  const shop = await openTestShop(t);

  const { products } = await shop.call<ProductsResult>('find_products');
  const notebook = products.find((product) => product.product_id === notebookId);
  assert.equal(notebook?.type, 'physical');
  assert.equal(notebook.stock, 25);

  const { purchase_code } = await shop.call<CartResult>('create_cart');
  const cart = await shop.call<CartResult>('set_quantity', { purchase_code, product_id: notebookId, quantity: 2 });
  assert.equal(cart.total_euro_cents, 2 * notebook.price_euro_cents);
  assert.equal(cart.pickup_points.length, 3);
  const pickup_point = cart.pickup_points[1]!;

  const order = await shop.call<OrderResult>('checkout', {
    purchase_code,
    pickup_point_id: pickup_point.pickup_point_id,
  });
  assert.deepEqual(order.pickup_point, pickup_point);
  assert.equal(order.total_euro_cents, 2 * notebook.price_euro_cents);
  assert.partialDeepStrictEqual(order.items, [
    { product_id: notebookId, type: 'physical', quantity: 2, price_euro_cents: notebook.price_euro_cents, status: 'awaiting_payment' },
  ]);
  assert.equal(await stockOf(shop, notebookId), 25, 'a checkout reserves nothing');

  const paidOrder = await shop.call<OrderResult>('pay_order', paymentFor(order));
  assert.equal(paidOrder.status, 'paid');
  assert.equal(paidOrder.items[0]!.status, 'on_its_way');
  assert.match(paidOrder.items[0]!.next_action, /ready_in_seconds.*collect_parcel once the buyer says to/);
  assert.deepEqual(paidOrder.downloads, []);
  assert.equal(await stockOf(shop, notebookId), 23);

  const refusal = await shop.callAndFail('collect_parcel', { purchase_code });
  assert.ok(refusal.includes(paidOrder.parcel!.ready_at_label));
  assert.match(refusal, /tell the buyer that it is ready\. Call collect_parcel again only when the buyer says to\.$/);

  // Nothing runs in between: the status is different only because it is later.
  await letTimePass(shop, 60);
  const readyOrder = await shop.call<OrderResult>('get_order', { purchase_code });
  assert.equal(readyOrder.items[0]!.status, 'ready_for_pickup');
  assert.match(readyOrder.items[0]!.next_action, /collect_parcel/);
  const { ready_at } = readyOrder.parcel!;
  assert.partialDeepStrictEqual(readyOrder.parcel, { ready_in_seconds: 0, collected_at: null, collected_at_label: null });

  const collected = await shop.call<OrderResult>('collect_parcel', { purchase_code });
  assert.equal(collected.items[0]!.status, 'collected');
  assert.ok(collected.parcel!.collected_at! >= ready_at);
  assert.deepEqual(await shop.call('get_order', { purchase_code }), collected);
});

test('a buyer gets digital and physical products from one order', async (t) => {
  const shop = await openTestShop(t);
  const order = await placeOrder(shop, { [mugId]: 1, [ebookId]: 1, [notebookId]: 3 });
  const { purchase_code } = order;
  assert.equal(order.total_euro_cents, 1200 + 490 + 3 * 650);

  const paidOrder = await shop.call<OrderResult>('pay_order', paymentFor(order));
  const statuses = (result: OrderResult) => Object.fromEntries(result.items.map((item) => [item.product_id, item.status]));
  assert.deepEqual(statuses(paidOrder), {
    [mugId]: 'on_its_way',
    [ebookId]: 'ready_to_download',
    [notebookId]: 'on_its_way',
  });
  assert.deepEqual([await stockOf(shop, mugId), await stockOf(shop, notebookId)], [0, 22]);
  const payments = await shop.db.query('SELECT amount_euro_cents FROM payments');
  assert.deepEqual(payments.rows, [{ amount_euro_cents: order.total_euro_cents }]);

  const { content } = await shop.call<FileResult>('get_file', { purchase_code, product_id: ebookId });
  assert.equal(content, originalFile);

  // One parcel holds both physical products. The e-book has nothing to do with it.
  await letTimePass(shop, 60);
  assert.deepEqual(statuses(await shop.call<OrderResult>('get_order', { purchase_code })), {
    [mugId]: 'ready_for_pickup',
    [ebookId]: 'ready_to_download',
    [notebookId]: 'ready_for_pickup',
  });
  const collected = await shop.call<OrderResult>('collect_parcel', { purchase_code });
  assert.deepEqual(statuses(collected), {
    [mugId]: 'collected',
    [ebookId]: 'ready_to_download',
    [notebookId]: 'collected',
  });
});

test('a buyer gets a service, from find to receive', async (t) => {
  const shop = await openTestShop(t);

  const { products } = await shop.call<ProductsResult>('find_products');
  const oneClass = products.find((product) => product.product_id === classId);
  assert.equal(oneClass?.type, 'service');
  assert.equal(oneClass.stock, null);

  const { times, service_place } = await shop.call<TimesResult>('find_times', { product_id: classId });
  const service_time = times[5]!;
  assert.deepEqual(service_time, {
    start: '2027-01-04T15:00:00+01:00',
    time_zone: 'Europe/Madrid',
    label: 'Monday 4 January 2027, 15:00-16:00, Madrid time (UTC+1)',
  });

  const { purchase_code } = await shop.call<CartResult>('create_cart');
  const cart = await shop.call<CartResult>('set_time', { purchase_code, product_id: classId, start: service_time.start });
  const item = {
    product_id: classId,
    product_name: oneClass.name,
    type: 'service',
    quantity: 1,
    price_euro_cents: oneClass.price_euro_cents,
    service_time,
    service_place,
  };
  assert.deepEqual(cart.items, [item]);
  assert.deepEqual(cart.pickup_points, []);
  assert.deepEqual(await shop.call('get_cart', { purchase_code }), cart);

  const order = await shop.call<OrderResult>('checkout', { purchase_code });
  assert.partialDeepStrictEqual(order.items, [{ ...item, status: 'awaiting_payment' }]);
  assert.equal(await countRows(shop, 'booked_times'), 0, 'a checkout reserves nothing');

  const paidOrder = await shop.call<OrderResult>('pay_order', paymentFor(order));
  assert.partialDeepStrictEqual(paidOrder.items, [{ ...item, status: 'booked' }]);
  assert.match(paidOrder.items[0]!.next_action, /service_place.*service_time.*show your code: the purchase_code/);
  assert.deepEqual([paidOrder.downloads, paidOrder.parcel, paidOrder.pickup_point], [[], null, null]);
  assert.deepEqual(await shop.call('get_order', { purchase_code }), paidOrder);

  const { times: timesLeft } = await shop.call<TimesResult>('find_times', { product_id: classId });
  assert.deepEqual(timesLeft, times.filter((time) => time !== times[5]));
});

test('a buyer gets all three types of product from one order', async (t) => {
  const shop = await openTestShop(t, { secondsUntilReady: 0 });
  const order = await placeOrder(shop, {
    [ebookId]: 1,
    [notebookId]: 2,
    [classId]: '2027-01-04T15:00:00+01:00',
    [consultationId]: '2027-01-05T10:00:00+01:00',
  });
  const { purchase_code } = order;
  assert.equal(order.total_euro_cents, 490 + 2 * 650 + 2800 + 3500);

  await shop.call('pay_order', paymentFor(order));
  await shop.call('collect_parcel', { purchase_code });
  const { content } = await shop.call<FileResult>('get_file', { purchase_code, product_id: ebookId });

  assert.equal(content, originalFile);
  const received = await shop.call<OrderResult>('get_order', { purchase_code });
  const receivedItems = Object.fromEntries(
    received.items.map((item) => [item.product_id, [item.status, item.service_time?.label]]),
  );
  assert.deepEqual(receivedItems, {
    [ebookId]: ['ready_to_download', undefined],
    [notebookId]: ['collected', undefined],
    [classId]: ['booked', 'Monday 4 January 2027, 15:00-16:00, Madrid time (UTC+1)'],
    [consultationId]: ['booked', 'Tuesday 5 January 2027, 10:00-11:00, Madrid time (UTC+1)'],
  });
  assert.equal(await stockOf(shop, notebookId), 23);
  const payments = await shop.db.query('SELECT amount_euro_cents FROM payments');
  assert.deepEqual(payments.rows, [{ amount_euro_cents: order.total_euro_cents }]);
});

test('a program can look at a download without fetching it', async (t) => {
  const shop = await openTestShop(t);
  const { downloads } = await placePaidOrder(shop);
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

test('every tool refuses a field it does not know, and names the fields it does know', async (t) => {
  const shop = await openTestShop(t);
  const order = await placeOrder(shop);
  const { purchase_code } = order;
  const correctInput: Record<string, Record<string, unknown>> = {
    set_quantity: { purchase_code, product_id: ebookId, quantity: 0 },
    get_product: { product_id: ebookId },
    find_times: { product_id: classId },
    set_time: { purchase_code, product_id: classId, start: '2027-01-04T15:00:00+01:00' },
    get_cart: { purchase_code },
    checkout: { purchase_code },
    pay_order: paymentFor(order),
    get_order: { purchase_code },
    track_order: { payment_id: 'PAY-0000-0000-0000-0000' },
    get_file: { purchase_code, product_id: ebookId },
    collect_parcel: { purchase_code },
  };

  const { tools } = await shop.client.listTools();
  for (const { name, inputSchema } of tools) {
    const message = await shop.callAndFail(name, { ...correctInput[name], email: 'buyer@example.com' });
    const fields = Object.keys(inputSchema.properties ?? {}).join(', ') || 'none';
    assert.ok(message.endsWith(`Unknown field: email. The fields of this tool are: ${fields}`), message);
  }
  const almostRight = await shop.callAndFail('checkout', { purchase_code, pickup_point: 'old-market' });
  assert.match(almostRight, /Unknown field: pickup_point\. The fields of this tool are: purchase_code, pickup_point_id$/);

  // The refused calls changed nothing.
  assert.deepEqual(await shop.call('get_order', { purchase_code }), order);
  assert.equal(await countRows(shop, 'orders'), 1);
});

test('a buyer who leaves out a field reads which one, and where to find its value', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop, { [notebookId]: 1 });
  const whereToFind: Record<string, RegExp> = {
    purchase_code: /purchase_code: [^:]*: The private code from create_cart/,
    product_id: /product_id: [^:]*: The product_id from find_products/,
    quantity: /quantity: [^:]*: how many of the product/,
    start: /start: [^:]*: The start of a free time from find_times/,
    checkout_number: /checkout_number: [^:]*: the checkout_number that checkout and get_order show/,
    payment_id: /payment_id: [^:]*: The payment_id that pay_order and get_order show/,
    account_words: /account_words: [^:]*: The eight words of the account, in their order/,
    old_words: /old_words: [^:]*: The eight words that stop working/,
    new_words: /new_words: [^:]*: The eight words from create_account/,
  };

  const { tools } = await shop.client.listTools();
  for (const { name, inputSchema } of tools) {
    const required = inputSchema.required ?? [];
    if (required.length === 0) continue;
    const message = await shop.callAndFail(name, {});
    for (const field of required) assert.match(message, whereToFind[field]!, name);
    assert.doesNotMatch(message, /undefined/);
  }

  // Whether a pickup point is needed depends on the cart, so the shop itself asks for it.
  assert.match(await shop.callAndFail('checkout', { purchase_code }), /needs a pickup point.*get_cart/);
  const unknown = await shop.callAndFail('checkout', { purchase_code, pickup_point_id: 'my-home' });
  assert.match(unknown, /pickup_point_id: Give one of north-station.*get_cart/);
});

test('a refusal is two texts, any other failure is one, and none has structured content', async (t) => {
  const shop = await openTestShop(t);
  const fail = async (name: string, input = {}) => {
    const { isError, content, structuredContent } = await shop.client.callTool({ name, arguments: input });
    assert.equal(isError, true);
    // It would not match the outputSchema of the tool. Clients that check that would lose the whole answer.
    assert.equal(structuredContent, undefined);
    return content.map((block) => (block.type === 'text' ? block.text : block.type));
  };

  assert.deepEqual(await fail('get_cart', { purchase_code: 'nonsense' }), [
    'No cart or order has this purchase code.',
    'Check the code, or call create_cart to start a new cart.',
  ]);
  assert.equal((await fail('get_cart')).length, 1, 'a field is missing');

  t.mock.method(console, 'error', () => {});
  await shop.db.query('ALTER TABLE products RENAME TO lost_products');
  const fault = await fail('find_products');
  assert.equal(fault.length, 1);
  assert.match(fault[0]!, /^Something went wrong in the shop/);
});

test('a wrong simulate_decline charges nothing and says what to give', async (t) => {
  const shop = await openTestShop(t);
  const order = await placeOrder(shop);
  const message = await shop.callAndFail('pay_order', { ...paymentFor(order), simulate_decline: 'true' });
  assert.match(message, /simulate_decline: [^:]*leave it out to pay/);
  assert.equal(await countRows(shop, 'payments'), 0);
});

test('the tools explain themselves to a buyer who has no other help', async (t) => {
  const shop = await openTestShop(t, { secondsUntilReady: 0 });

  const { tools } = await shop.client.listTools();
  const instructions = shop.client.getInstructions() ?? '';
  for (const tool of tools) {
    assert.ok(tool.description, `${tool.name} has no description`);
    assert.ok(instructions.includes(tool.name), `the instructions do not mention ${tool.name}`);
  }
  assert.deepEqual(
    tools.filter((tool) => tool.annotations?.readOnlyHint).map((tool) => tool.name),
    ['find_products', 'get_product', 'find_times', 'get_cart', 'get_order', 'track_order', 'get_file', 'get_purchases'],
  );
  assert.deepEqual(tools.filter((tool) => tool.annotations?.destructiveHint).map((tool) => tool.name), ['replace_words', 'replace_code']);

  // Each result names the tool that comes next.
  const { next_step: afterFind } = await shop.call<{ next_step: string }>('find_products');
  assert.match(afterFind, /create_cart.*set_quantity.*get_product/);
  const emptyCart = await shop.call<CartResult>('create_cart');
  assert.match(emptyCart.next_step, /Save the purchase_code.*without an account it cannot be recovered.*set_quantity/);
  const cart = await fillCart(shop, { [ebookId]: 1, [notebookId]: 1 });
  assert.match(cart.next_step, /^Let the buyer choose one of the pickup_points\. Then call checkout .* its pickup_point_id/);
  const order = await placeOrder(shop, { [ebookId]: 1, [notebookId]: 1 });
  assert.match(order.next_step, /pay_order/);
  for (const item of order.items) assert.match(item.next_action, /pay_order/);
  const paidOrder = await shop.call<OrderResult>('pay_order', paymentFor(order));
  assert.match(paidOrder.next_step, /next_action of each item/);

  // A buyer hears what a payment ID shows before anybody shares it, wherever an agent reads about it.
  const getOrder = JSON.stringify(tools.find((tool) => tool.name === 'get_order'));
  for (const text of [instructions, getOrder, paidOrder.next_step]) {
    assert.match(text, /what was bought, how far it is, and where and when it is received/);
    assert.match(text, /tell the buyer (this before it is shared|what it shows)/i);
  }

  // Nobody gets an account unasked, and the old words work until the buyer has the new ones.
  const describedIn = (name: string) => tools.find((tool) => tool.name === name)?.description ?? '';
  for (const text of [instructions, describedIn('create_account')]) assert.match(text, /[Oo]nly when the buyer asks for/);
  assert.match(describedIn('create_account'), /or wants the old words to stop working/);
  const { account_words, next_step: afterAccount } = await shop.call<{ account_words: string; next_step: string }>('create_account');
  assert.match(afterAccount, /write these words down.*cannot show them again.*create_cart with them for a new purchase.*save_purchase.*replace_words/);
  for (const text of [afterAccount, describedIn('replace_words')]) assert.match(text, /once the buyer says|wait until the buyer says/);
  assert.match(describedIn('replace_words'), /new purchase waits until this is done: the old words would show its code/);
  const { next_step: afterCartInAccount } = await shop.call<CartResult>('create_cart', { account_words });
  assert.match(afterCartInAccount, /in the account.*set_quantity/);
  assert.doesNotMatch(afterCartInAccount, /cannot be recovered/);

  // Nobody loses a code unasked, and a code is never replaced while somebody else can see the new one.
  assert.match(describedIn('replace_code'), /Only when the buyer asks/);
  assert.match(describedIn('replace_code'), /somebody else may know the words too, call replace_words first: the words show the new code/);

  // A buyer hears the terms and any warning before the cart is filled, what matters about the code once there is one,
  // and the total before paying.
  assert.match(
    instructions,
    /Before filling the cart, tell the buyer: Tax and delivery.*cannot be cancelled once it is paid\. The products are examples: no parcel or booking is real, only the files are\. If a product has a warning, or needs something else, tell the buyer that too\.\nAs soon as there is a purchase_code, tell the buyer: Without an account.*\nBefore paying, tell the buyer the total and every notice of the order\./,
  );
  for (const text of [instructions, describedIn('get_product')]) assert.match(text, /[Cc]all it before .* in the cart.*what else/s);
  assert.match(describedIn('find_products'), /warnings.*Without input it does not show the whole shop.*Give an area_id to see one area/);
  assert.match(describedIn('pay_order'), /Tell the buyer first the total and every notice of the order/);

  // What a buyer must know before paying is in every place they may look at first.
  for (const text of [instructions, describedIn('pay_order'), order.notices.join(' ')]) {
    assert.match(text, /Tax and delivery are included.*cannot be cancelled.*Without an account, a lost purchase code cannot be recovered/s);
  }

  // An agent never decides for the buyer where the parcel goes, nor that it was picked up.
  assert.match(instructions, /let the buyer choose a pickup point first/);
  assert.match(await shop.callAndFail('checkout', { purchase_code: cart.purchase_code }), /let the buyer choose one/);
  assert.match(instructions, /collect_parcel stands for the buyer picking it up: call it only when the buyer says to/);
  const { next_action: whenReady } = paidOrder.items.find(({ product_id }) => product_id === notebookId)!;
  assert.match(whenReady, /^Tell the buyer that the parcel is ready.*Call collect_parcel once the buyer says to/);
});

test('the tool listing says what a buyer could misunderstand, and leaves out what only costs reading time', async (t) => {
  const shop = await openTestShop(t);
  const { tools } = await shop.client.listTools();
  const describedIn = (name: string) => JSON.stringify(tools.find((tool) => tool.name === name));

  assert.match(describedIn('find_times'), /Every listed time can be booked, public holidays included.*not listed is taken or closed/);
  assert.match(describedIn('find_products'), /or with an area_id only of that area.*Above 0, tell the buyer that there is more/);
  assert.match(describedIn('find_products'), /A danger or a limit on use\. Tell the buyer/, 'without one, the buyer may still need something else');
  assert.match(describedIn('get_product'), /Also needed is what the buyer must have already: tell the buyer/);
  assert.match(describedIn('collect_parcel'), /Collecting is simulated: this call stands for the buyer picking it up/);
  assert.match(describedIn('get_order'), /"url":\{[^}]*only to the buyer: it contains the purchase_code/);

  // Every agent pays for the whole listing. These two say nothing that the type and format do not say already.
  const outputs = JSON.stringify(tools.map((tool) => tool.outputSchema));
  assert.doesNotMatch(outputs, /"pattern"/);
  assert.ok(!outputs.includes(String(Number.MAX_SAFE_INTEGER)));
  assert.match(outputs, /"type":"integer"/);
  assert.match(outputs, /"format":"date-time"/);
});

test('an order keeps its names and prices when the catalog changes', async (t) => {
  const shop = await openTestShop(t);
  const order = await placeOrder(shop, { [notebookId]: 2 });

  await shop.db.query(`UPDATE products SET price_euro_cents = 9900, name = 'New name'`);
  const { products } = await shop.call<ProductsResult>('find_products');
  assert.equal(products[0]?.price_euro_cents, 9900);

  const paidOrder = await shop.call<OrderResult>('pay_order', paymentFor(order));
  assert.equal(paidOrder.items[0]!.product_name, 'Notebook');
  assert.equal(paidOrder.items[0]!.price_euro_cents, 650);
  assert.equal(paidOrder.total_euro_cents, 1300);
  const payments = await shop.db.query('SELECT amount_euro_cents FROM payments');
  assert.deepEqual(payments.rows, [{ amount_euro_cents: 1300 }]);
});
