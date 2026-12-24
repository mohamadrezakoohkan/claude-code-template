// One product in full: the tool get_product, the page of a product, and everywhere that its warning is shown.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { openPage, type PagePart } from './page-without-browser.ts';
import { assertForPeople, finishReading, openShopPage, openStandIn, page, type ShopPage, useMcp } from './shop-page.ts';
import {
  type CartResult,
  classId,
  consultationId,
  ebookId,
  fillCart,
  mugId,
  notebookId,
  openTestShop,
  type OrderResult,
  paymentFor,
  placeOrder,
  stockOf,
  type TestShop,
} from './test-shop.ts';

type Product = {
  product_id: string;
  name: string;
  description: string;
  type: 'digital' | 'physical' | 'service';
  price_euro_cents: number;
  stock: number | null;
  warning: string | null;
};

type ProductInFull = Product & {
  facts: { name: string; value: string }[];
  how_to_receive: string;
  notices: string[];
  next_step: string;
};

const terms = [
  'Tax and delivery are included in the prices.',
  'An order cannot be cancelled once it is paid.',
  'The products are examples: no parcel or booking is real, only the files are.',
];
const firstTime = '2027-01-04T10:00:00+01:00';

const findProducts = async (shop: TestShop) => (await shop.call<{ products: Product[] }>('find_products')).products;
const getProduct = (shop: TestShop, product_id: string) => shop.call<ProductInFull>('get_product', { product_id });
const rename = (shop: TestShop, productId: string, name: string) =>
  shop.db.query('UPDATE products SET name = $2 WHERE id = $1', [productId, name]);
const stopSelling = (shop: TestShop, productId: string) =>
  shop.db.query('UPDATE products SET is_for_sale = false WHERE id = $1', [productId]);
const setStock = (shop: TestShop, productId: string, stock: number) =>
  shop.db.query('UPDATE products SET stock = $2 WHERE id = $1', [productId, stock]);
const setPrice = (shop: TestShop, productId: string, cents: number) =>
  shop.db.query('UPDATE products SET price_euro_cents = $2 WHERE id = $1', [productId, cents]);
const warnAbout = (shop: TestShop, productId: string, warning: string) =>
  shop.db.query('UPDATE products SET warning = $2 WHERE id = $1', [productId, warning]);

test('get_product shows the same as find_products, with facts that can be compared', async (t) => {
  const shop = await openTestShop(t);
  const factNames = {
    physical: ['Contents', 'Material', 'Size', 'Weight', 'Keep at'],
    digital: ['Format', 'Length', 'Language'],
    service: ['Duration', 'People', 'Bring', 'You leave with'],
  };
  const products = await findProducts(shop);
  assert.equal(products.length, 5);
  for (const product of products) {
    const { facts, how_to_receive, notices, next_step, ...sameAsInList } = await getProduct(shop, product.product_id);
    assert.deepEqual(sameAsInList, product);
    const names = facts.map((fact) => fact.name);
    assert.deepEqual(names, factNames[product.type].filter((name) => names.includes(name)), 'only fixed names, in one order');
    assert.ok(facts.length >= 3 && facts.length <= 8);
    for (const { value } of facts) assertForPeople(value);
    const thingsToBring = facts.find(({ name }) => name === 'Bring')?.value;
    if (product.type === 'service') assert.match(thingsToBring ?? '', /purchase code/, 'the buyer shows it there');
    assertForPeople(how_to_receive);
    assert.deepEqual(notices, terms, 'the notice about the code is missing, because this buyer has none yet');
    assert.ok(next_step.length > 0);
  }

  await assert.rejects(shop.db.query(`UPDATE products SET facts = '[1, 2, 3, 4, 5, 6, 7, 8, 9]'`), /check constraint/);
});

test('get_product says how, when and where a buyer receives each type, and what to do next', async (t) => {
  const shop = await openTestShop(t, { secondsUntilReady: 45 });

  const ebook = await getProduct(shop, ebookId);
  assert.equal(ebook.how_to_receive, 'The file is in your order right after you pay. You can open it there as often as you like.');
  assert.equal(ebook.next_step, 'To buy it, call set_quantity with this product_id, the quantity and the purchase_code from create_cart.');

  const mug = await getProduct(shop, mugId);
  assert.equal(
    mug.how_to_receive,
    'You collect it yourself at a pickup point that you choose when you check out: North Station, Old Market or Harbour Kiosk. ' +
      'It is ready there 45 seconds after payment.',
  );
  assert.equal(mug.next_step, ebook.next_step);
  await setStock(shop, mugId, 0);
  assert.equal((await getProduct(shop, mugId)).next_step, 'It is sold out. Call find_products to see what else is for sale.');

  for (const [productId, place] of [[classId, 'Classroom, 8 Main Street, first floor'], [consultationId, 'Office, 21 Main Street']] as const) {
    const service = await getProduct(shop, productId);
    assert.equal(
      service.how_to_receive,
      'You choose a free time in the next two weeks, Monday to Friday between 10:00 and 16:00, Madrid time. ' +
        `At that time you go to this place and show the purchase code of your order: ${place}.`,
    );
    assert.equal(
      service.next_step,
      'To buy it, call find_times with this product_id to see when it is free, then set_time with one of those times and the ' +
        'purchase_code from create_cart.',
    );
  }
});

test('the facts of the e-book say how long its file really is', async (t) => {
  const ebook = await readFile(new URL('../database/sample-ebook.txt', import.meta.url), 'utf8');
  const words = ebook.trim().split(/\s+/).length;
  const { facts } = await getProduct(await openTestShop(t), ebookId);
  assert.equal(facts.find(({ name }) => name === 'Length')?.value, `About ${Math.round(words / 10) * 10} words`);
});

test('get_product refuses a product that is unknown or no longer for sale, and a cart that holds it goes on', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop, { [notebookId]: 1 });
  await stopSelling(shop, notebookId);
  assert.equal(
    await shop.callAndFail('get_product', { product_id: notebookId }),
    '"Notebook" is no longer for sale. If your cart already holds it, you can still buy it. Call find_products to see what is for sale.',
  );
  await shop.call('checkout', { purchase_code, pickup_point_id: 'old-market' });
  assert.equal(
    await shop.callAndFail('get_product', { product_id: 'no-such-product' }),
    'The shop does not have this product. Call find_products with an area_id to find the product_id of a product.',
  );
});

test('a warning is in the list, with the product and in the order until it is paid, and other products say nothing', async (t) => {
  const shop = await openTestShop(t);
  await warnAbout(shop, notebookId, 'The edges are sharp.');
  await warnAbout(shop, classId, 'Only for adults.');

  const warnings = Object.fromEntries((await findProducts(shop)).map((product) => [product.product_id, product.warning]));
  assert.deepEqual(warnings, {
    [classId]: 'Only for adults.',
    [consultationId]: null,
    [ebookId]: null,
    [mugId]: null,
    [notebookId]: 'The edges are sharp.',
  });
  assert.equal((await getProduct(shop, notebookId)).warning, 'The edges are sharp.');

  const order = await placeOrder(shop, { [notebookId]: 1, [classId]: firstTime, [ebookId]: 1 });
  const { notices: otherNotices } = await placeOrder(shop, { [ebookId]: 1, [mugId]: 1 });
  assert.deepEqual(order.notices, ['About "Class, 1 hour": Only for adults.', 'About "Notebook": The edges are sharp.', ...otherNotices]);
  const { purchase_code } = order;
  assert.deepEqual((await shop.call<OrderResult>('get_order', { purchase_code })).notices, order.notices);
  assert.deepEqual((await shop.call<OrderResult>('pay_order', paymentFor(order))).notices, []);
});

test('none of the five general products has a warning, because their cards have a button to buy and show none', async (t) => {
  // Before one of them gets a warning, its card must show it: see "Warning" in PRODUCT_RULES.md.
  for (const { name, warning } of await findProducts(await openTestShop(t))) assert.equal(warning, null, name);
});

const titleOf = (screen: ShopPage) => screen.part('view-title').textContent;
const focusOf = (screen: ShopPage) => screen.document.activeElement.id;

test('a person reads about a product of each type on its page, buys it there and stays there', async (t) => {
  const shop = await openTestShop(t);
  const screen = await openShopPage(t, shop);
  await screen.press('door-everything');
  for (const productId of [ebookId, notebookId, classId]) {
    const product = await getProduct(shop, productId);
    assert.equal(screen.part(`details-${productId}`).getAttribute('aria-label'), `See details: ${product.name}`);
    await screen.press(`details-${productId}`);
    assert.equal(titleOf(screen), product.name);
    assert.equal(focusOf(screen), 'view-title');
    const text = screen.text();
    const shown = [product.description, product.how_to_receive, ...product.facts.flatMap(Object.values), ...product.notices];
    for (const words of [...shown, 'How you receive it', 'Before you buy', `€${(product.price_euro_cents / 100).toFixed(2)}`]) {
      assert.ok(text.includes(words), words);
    }
    assert.doesNotMatch(text, /Important:/, 'it has no warning');
    assertForPeople(text);

    if (productId === classId) {
      await screen.press(`times-${classId}`);
      await screen.press('back-from-times');
      assert.equal(titleOf(screen), product.name);
      await screen.press(`times-${classId}`);
      await screen.press(`time-${firstTime}`);
    } else {
      await screen.press(`set-${productId}`);
    }
    assert.equal(titleOf(screen), product.name, 'the buyer stays on the product');
    assert.match(screen.part(`in-cart-${productId}`).textContent, /In your cart/);
    assert.match(screen.part('cart-bar').textContent, /Go to cart/);
    await screen.press('back-to-products');
  }

  await screen.press(`details-${notebookId}`);
  assert.match(screen.text(), /Physical product · 25 left/);
  await screen.press(`remove-${notebookId}`);
  assert.equal(focusOf(screen), `set-${notebookId}`);
  await screen.press('go-to-cart');
  await screen.press('checkout');
  await screen.press('pay');
  assert.equal(titleOf(screen), 'Your order is paid');
});

test('going back leads to the products of the same door, and to the button that was pressed', async (t) => {
  const screen = await openShopPage(t, await openTestShop(t));
  for (const [door, productId, backText, title] of [
    ['everything', mugId, 'Back to products', 'Products'],
    ['physical', mugId, 'Back to physical products', 'Physical products'],
    ['digital', ebookId, 'Back to digital products', 'Digital products'],
    ['service', classId, 'Back to services', 'Services'],
  ] as const) {
    await screen.press(`door-${door}`);
    await screen.press(`details-${productId}`);
    assert.equal(screen.part('back-to-products').textContent, backText);
    await screen.press('back-to-products');
    assert.equal(titleOf(screen), title);
    assert.equal(focusOf(screen), `details-${productId}`);
    await screen.press('to-landing');
  }

  // Only that button does this: any other way to the products starts at their title.
  await screen.press('door-service');
  await screen.press(`details-${classId}`);
  await screen.press('to-products');
  assert.deepEqual([titleOf(screen), focusOf(screen)], ['Products', 'view-title']);
  await finishReading(screen);
});

test('the page of a product that is sold out leads to the other products, and its card still opens it', async (t) => {
  const shop = await openTestShop(t);
  await setStock(shop, mugId, 0);
  const screen = await openShopPage(t, shop);
  await screen.press('door-physical');
  assert.equal(screen.has('see-products'), false, 'on the card "Sold out" is enough');
  await screen.press(`details-${mugId}`);
  assert.match(screen.text(), /Sold out\s+See the products/);
  await screen.press('see-products');
  assert.deepEqual([titleOf(screen), focusOf(screen)], ['Products', 'view-title']);
  await finishReading(screen);
});

test('a warning is on the page of its product, and again before the payment', async (t) => {
  const shop = await openTestShop(t);
  await warnAbout(shop, ebookId, 'Not for children.');
  const screen = await openShopPage(t, shop);
  await screen.press('door-digital');
  await screen.press(`details-${ebookId}`);
  assert.match(screen.part('warning').textContent, /^\s*Important:\s+Not for children\.\s*$/);
  await screen.press(`set-${ebookId}`);
  await screen.press('go-to-cart');
  await screen.press('checkout');
  assert.match(screen.part('notices').textContent, /^\s*About "E-book": Not for children\./);
});

test('a product that is withdrawn before its page opens has the text of the shop there, and a way on', async (t) => {
  const shop = await openTestShop(t);
  const screen = await openShopPage(t, shop);
  await screen.press('door-physical');
  await stopSelling(shop, notebookId);
  await screen.press(`details-${notebookId}`);
  const refusal = '"Notebook" is no longer for sale. If your cart already holds it, you can still buy it.';
  assert.equal(titleOf(screen), 'Product');
  assert.ok(screen.text().includes(refusal));
  assert.equal(screen.part('announcements').textContent, refusal);
  assertForPeople(screen.text());
  await screen.press('see-products');
  assert.equal(titleOf(screen), 'Products');
  await finishReading(screen);
  assert.equal(screen.has(`product-${notebookId}`), false);
});

test('a product that is withdrawn while its page is open says so once', async (t) => {
  const shop = await openTestShop(t);
  await rename(shop, notebookId, 'Notebook no. 2'); // a full stop in a name does not end the reason
  const countReasons = (screen: ShopPage) => screen.text().split('is no longer for sale').length - 1;
  for (const productId of [notebookId, classId]) {
    const screen = await openShopPage(t, shop);
    await screen.press('door-everything');
    await screen.press(`details-${productId}`);
    if (productId === classId) await screen.press(`times-${classId}`);
    await stopSelling(shop, productId);
    await screen.press(productId === classId ? `time-${firstTime}` : `set-${productId}`);
    assert.match(screen.part('message').textContent, /is no longer for sale\. The cart was not changed\./);
    if (productId === classId) await screen.press('back-from-times');
    assert.equal(titleOf(screen), 'Product');
    assert.equal(countReasons(screen), 1);
    assert.ok(screen.has('see-products'));
    assert.equal(screen.has(`set-${productId}`), false);
  }
});

test('a product in the cart that is withdrawn says so beside another refusal', async (t) => {
  const shop = await openTestShop(t);
  await rename(shop, notebookId, 'Notebook no. 2'); // both texts start with the name, also up to its full stop
  const screen = await openShopPage(t, shop);
  await screen.press('door-physical');
  await screen.press(`details-${notebookId}`);
  await screen.press(`set-${notebookId}`);
  await stopSelling(shop, notebookId);
  screen.type(`quantity-${notebookId}`, '99');
  await screen.press(`set-${notebookId}`);
  assert.match(screen.text(), /"Notebook no\. 2" has only 25 left\. The cart was not changed\./);
  assert.match(screen.text(), /"Notebook no\. 2" is no longer for sale\. If your cart already holds it, you can still buy it\./);
  await screen.press('go-to-cart');
  assert.match(screen.part('cart-items').textContent, /Notebook/);
});

test('a button that a press leaves under the cart bar is scrolled into view, and any other stays where it is', async (t) => {
  const screen = await openShopPage(t, await openTestShop(t));
  await screen.press('door-physical');
  screen.part('cart-bar').place = { top: 740, bottom: 800 };
  const [button, otherButton] = [notebookId, mugId].map((id) => screen.part(`set-${id}`)) as [PagePart, PagePart];
  otherButton.place = { top: 650, bottom: 694 };
  await screen.press(`set-${mugId}`);
  assert.equal(otherButton.isScrolledTo, false);

  button.place = { top: 730, bottom: 774 };
  await screen.press(`set-${notebookId}`);
  assert.equal(button.isScrolledTo, true);
});

test('the styles hear how high the cart bar is, so that it covers nothing when enlarged text makes it higher', async (t) => {
  assert.match(page, /html \{ scroll-padding-block: [^;]*var\(--cart-bar-height/);
  const screen = await openShopPage(t, await openTestShop(t));
  const height = () => screen.document.sizes.get('--cart-bar-height');
  await screen.press('door-physical');
  assert.equal(height(), '0px');
  screen.part('cart-bar').place = { top: 649, bottom: 800 };
  await screen.press(`set-${mugId}`);
  assert.equal(height(), '151px');
});

test('when the shop cannot be reached, the page stays at the card that says why, not at the button that was pressed', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop, { [ebookId]: 1 }); // so the cart bar is there
  const screen = await openShopPage(t, shop, { code: purchase_code, earlierCodes: [] });
  await screen.press('to-products');
  await screen.press(`details-${notebookId}`);
  screen.part('cart-bar').place = { top: 740, bottom: 800 };
  const button = screen.part(`set-${notebookId}`) as PagePart;
  button.place = { top: 1430, bottom: 1474 }; // the page is long, and the card stands at its top
  for (const tool of ['set_quantity', 'get_cart', 'find_products', 'get_product']) screen.errors[tool] = { code: 'server_not_connected' };
  await screen.press(`set-${notebookId}`);
  assert.match(screen.part('problem').textContent, /The shop is not connected/);
  assert.equal(focusOf(screen), 'problem-title');
  assert.equal(button.isScrolledTo, false, 'otherwise the card is far above the screen, and nothing seems to happen');
});

test('each press that ends at the card of a problem leads there, also when the same card was there, except "Try again" on it', async (t) => {
  const screen = await openShopPage(t, await openTestShop(t));
  await screen.press('door-physical');
  await screen.press(`set-${mugId}`);
  screen.part('cart-bar').place = { top: 740, bottom: 800 };
  const button = screen.part(`set-${notebookId}`) as PagePart;
  button.place = { top: 730, bottom: 774 }; // some of it is on the screen
  screen.errors.set_quantity = { code: 'server_not_connected' };
  for (const time of ['first', 'second']) {
    await screen.press(`set-${notebookId}`);
    assert.equal(focusOf(screen), 'problem-title', `${time} press`);
  }
  assert.equal(button.isScrolledTo, false);

  screen.errors.find_products = { code: 'server_not_connected' };
  await screen.press('try-again');
  assert.equal(focusOf(screen), 'try-again', 'the buyer is at the card already');
});

test('a buyer who scrolled away while the shop was answering stays there', async (t) => {
  const screen = await openShopPage(t, await openTestShop(t));
  await screen.press('door-physical');
  screen.part('cart-bar').place = { top: 740, bottom: 800 };
  const button = screen.part(`set-${notebookId}`) as PagePart;
  button.place = { top: 730, bottom: 774 };
  const { arrived, release } = screen.hold('set_quantity');
  const adding = screen.press(`set-${notebookId}`);
  await arrived;
  button.place = { top: 1430, bottom: 1474 };
  release();
  await adding;
  assert.match(screen.part(`in-cart-${notebookId}`).textContent, /In your cart: 1/);
  assert.equal(button.isScrolledTo, false);
});

test('a product page opens with the name in view, with and without the cart bar', async (t) => {
  const screen = await openShopPage(t, await openTestShop(t));
  await screen.press('door-everything');
  await screen.press(`set-${ebookId}`);
  screen.part('cart-bar').place = { top: 740, bottom: 800 }; // the screen ends at 800
  const isNameScrolledTo = async (place: PagePart['place']) => {
    screen.part('view-title').place = place;
    await screen.press(`details-${mugId}`);
    const { isScrolledTo } = screen.part('view-title');
    await screen.press('back-to-products');
    return isScrolledTo;
  };
  assert.equal(await isNameScrolledTo({ top: 700, bottom: 731 }), false);
  assert.equal(await isNameScrolledTo({ top: 720, bottom: 751 }), true, 'some of it is under the cart bar');
  await screen.press(`remove-${ebookId}`);
  assert.equal(await isNameScrolledTo({ top: 720, bottom: 751 }), false, 'the cart bar is gone');
  assert.equal(await isNameScrolledTo({ top: 790, bottom: 821 }), true);
  await finishReading(screen);
});

test('a product in the cart has the price of the cart on its card and on its page, and keeps it when it is removed', async (t) => {
  const shop = await openTestShop(t);
  const screen = await openShopPage(t, shop);
  await screen.press('door-physical');
  const card = () => screen.part(`product-${notebookId}`).textContent;
  assert.match(card(), /€6\.50/);
  await setPrice(shop, notebookId, 700);
  await screen.press(`set-${notebookId}`);
  assert.match(card(), /€7\.00/);
  assert.match(screen.part('cart-bar').textContent, /€7\.00/);

  // The products are read again now, but the cart still has the price from before.
  await setPrice(shop, notebookId, 800);
  await screen.press('to-products');
  await finishReading(screen);
  assert.match(card(), /€7\.00/);

  await screen.press(`details-${notebookId}`);
  const page = () => screen.part('main').textContent;
  assert.match(page(), /€7\.00/);
  screen.type(`quantity-${notebookId}`, '2');
  await screen.press(`set-${notebookId}`);
  assert.match(page(), /€8\.00/);
  await screen.press(`remove-${notebookId}`);
  assert.match(page(), /€8\.00/);
  assert.doesNotMatch(page(), /€7\.00/);
});

test('after a refusal or a lost answer, the page of a product shows it as it is now', async (t) => {
  const shop = await openTestShop(t);
  const screen = await openShopPage(t, shop);
  await screen.press('door-physical');
  await screen.press(`details-${mugId}`);
  await setStock(shop, mugId, 0);
  await screen.press(`set-${mugId}`);
  assert.match(screen.text(), /"Mug" is sold out\. The cart was not changed\./);
  assert.match(screen.text(), /Sold out\s+See the products/);

  await screen.press('back-to-products');
  await screen.press(`details-${notebookId}`);
  await setStock(shop, notebookId, 7);
  const { arrived, release, letThrough } = screen.hold('set_quantity');
  screen.errorsAfterHold.set_quantity = { code: 'server_unavailable' };
  const adding = screen.press(`set-${notebookId}`);
  await arrived;
  letThrough();
  release();
  await adding;
  assert.match(screen.text(), /so this page looked again/);
  assert.equal(titleOf(screen), 'Notebook');
  assert.match(screen.text(), /7 left/);
  assert.match(screen.part(`in-cart-${notebookId}`).textContent, /In your cart: 1/, 'the shop did what was asked');
});

test('an order that is paid elsewhere, such as in another tab, closes the page of a product at the next press', async (t) => {
  const shop = await openTestShop(t);
  const order = await placeOrder(shop, { [ebookId]: 1 });
  const screen = await openShopPage(t, shop, { code: order.purchase_code, earlierCodes: [] });
  await screen.press('to-products');
  await screen.press(`details-${notebookId}`);
  await shop.call('pay_order', paymentFor(order));
  await screen.press(`set-${notebookId}`);
  assert.equal(titleOf(screen), 'Your order is paid');
  assert.match(screen.part('message').textContent, /already paid/);
  assert.equal(await stockOf(shop, notebookId), 25);
});

test('when the shop does not answer about a product, the buyer stays at its card and reads why', async (t) => {
  const screen = await openShopPage(t, await openTestShop(t));
  await screen.press('door-physical');
  screen.errors.get_product = { code: 'server_unavailable' };
  await screen.press(`details-${notebookId}`);
  assert.equal(titleOf(screen), 'Physical products');
  assert.match(screen.part(`product-${notebookId}`).textContent, /The shop did not answer\. Wait a moment, then try again\./);
  delete screen.errors.get_product;
  await screen.press(`details-${notebookId}`);
  assert.equal(titleOf(screen), 'Notebook');
});

/** What the Claude app gives to a page that it reloads while this product was open. */
function reloadedAt(productId: string, code: string | null = null) {
  let snapshot!: () => object;
  const data = { code, view: 'product', productType: 'physical', areaId: null, productId };
  return { hot: { data, snapshot: (take: () => object) => (snapshot = take) }, data, snapshot: () => ({ ...snapshot() }) };
}

test('a new version of the page keeps the buyer at the product, with and without a purchase', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop, { [ebookId]: 1 });
  for (const code of [null, purchase_code]) {
    const { hot, data, snapshot } = reloadedAt(notebookId, code);
    const screen = await openShopPage(t, shop, undefined, {}, false, hot);
    assert.equal(titleOf(screen), 'Notebook');
    assert.deepEqual(snapshot(), data);
    await screen.press('back-to-products');
    assert.deepEqual([titleOf(screen), focusOf(screen)], ['Physical products', `details-${notebookId}`]);
    await finishReading(screen);
  }

  // When the shop cannot be reached, the page says so, and "Try again" brings the product.
  const { hot } = reloadedAt(notebookId);
  const screen = await openShopPage(t, shop, undefined, { get_product: { code: 'server_not_connected' } }, false, hot);
  assert.match(screen.text(), /The shop is not connected/);
  assert.equal(titleOf(screen), 'Product');
  delete screen.errors.get_product;
  await screen.press('try-again');
  assert.equal(titleOf(screen), 'Notebook');
  assert.equal(screen.has('problem'), false);

  await stopSelling(shop, notebookId);
  const withdrawn = await openShopPage(t, shop, undefined, {}, false, reloadedAt(notebookId).hot);
  assert.match(withdrawn.text(), /Product\s+"Notebook" is no longer for sale/);
});

test('while a product is on its way, grey shapes stand there, and its late answer never replaces a newer product', async (t) => {
  const mcp = await useMcp(await openStandIn(t, await openTestShop(t)));
  const { promise: notebookIsAsked, resolve: noteQuestion } = Promise.withResolvers<void>();
  const { promise: notebookArrives, resolve: letNotebookArrive } = Promise.withResolvers<void>();
  const callTool = async (server: string, tool: string, input: any) => {
    const answer = await mcp!.callTool(server, tool, input);
    if (input?.product_id === notebookId) {
      noteQuestion();
      await notebookArrives;
    }
    return answer;
  };
  const screen = await openPage(page, callTool, {}, reloadedAt(notebookId).hot, false);
  const greyShape = () => screen.document.body.find((part) => part.getAttribute('class') === 'grey-shape');
  assert.equal(screen.part('view-title').textContent, 'Product');
  assert.ok(greyShape());
  void screen.letTimePass(10);
  assert.match(screen.text(), /This takes longer than usual/);

  await notebookIsAsked;
  await screen.press('back-to-products');
  await screen.press(`details-${mugId}`);
  assert.equal(screen.part('view-title').textContent, 'Mug');
  assert.equal(greyShape(), null);
  letNotebookArrive();
  await sleep(100);
  assert.equal(screen.part('view-title').textContent, 'Mug');
});
