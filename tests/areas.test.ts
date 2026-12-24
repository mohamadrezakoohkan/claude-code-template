// The areas of the category Bioscience: find_products with an area_id, and the views that lead to a product in an area.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { openPage } from './page-without-browser.ts';
import { assertForPeople, fault, finishReading, openShopPage, openStandIn, page, type ShopPage, toolError, useMcp } from './shop-page.ts';
import {
  classId,
  fillCart,
  mugId,
  notebookId,
  openTestShop,
  type OrderResult,
  paymentFor,
  placeOrder,
  placePaidOrder,
  samePaymentId,
  stockOf,
  type TestShop,
} from './test-shop.ts';

type Area = { area_id: string; category: string; name: string; description: string; type: string; product_count: number };
type Products = {
  products: { product_id: string; name: string; type: string; price_euro_cents: number; stock: number | null; warning: string | null }[];
  areas: Area[];
  products_not_shown: number;
  next_step: string;
};

const labware = 'labware';
const labFiles = 'lab-files';
const beakerId = 'glass-beaker';
const crucibleId = 'porcelain-crucible-with-lid'; // it has a warning
const checklistId = 'new-lab-checklist';

const areasOfToday: Area[] = [
  { area_id: labware, category: 'Bioscience', name: 'Labware and teaching', description: 'Beakers, bottles, tubes, filters, school kits and models', type: 'physical', product_count: 44 },
  { area_id: labFiles, category: 'Bioscience', name: 'Lab guides and templates', description: 'Text files to read or to fill in', type: 'digital', product_count: 22 },
];

const findProducts = (shop: TestShop, input?: { area_id: string }) => shop.call<Products>('find_products', input);
const change = (shop: TestShop, productId: string, column: 'stock' | 'price_euro_cents' | 'is_for_sale', value: number | boolean) =>
  shop.db.query(`UPDATE products SET ${column} = $2 WHERE id = $1`, [productId, value]);
const stopSellingArea = (shop: TestShop, areaId: string) => shop.db.query('UPDATE products SET is_for_sale = false WHERE area_id = $1', [areaId]);

test('without input an agent gets the general products, the areas, and how much is not shown', async (t) => {
  const shop = await openTestShop(t);
  const { products, areas, products_not_shown, next_step } = await findProducts(shop);
  assert.deepEqual(products.map(({ product_id }) => product_id), ['class', 'consultation', 'e-book', 'mug', 'notebook']);
  assert.deepEqual(areas, areasOfToday);
  assert.equal(products_not_shown, 66);
  assert.match(next_step, /^This is not the whole shop: 66 more products are in the areas\. Call find_products with an area_id to see one area\. To buy a product, call create_cart/);
});

test('with an area_id an agent gets every product of that area, with its warning, and the areas again', async (t) => {
  const shop = await openTestShop(t);
  for (const { area_id, type, product_count } of areasOfToday) {
    const { products, areas, products_not_shown, next_step } = await findProducts(shop, { area_id });
    assert.equal(products.length, product_count);
    assert.ok(products.every((product) => product.type === type));
    assert.deepEqual(products.map(({ name }) => name), products.map(({ name }) => name).toSorted((a, b) => a.localeCompare(b, 'en')), 'in the order of a dictionary');
    assert.deepEqual(areas, areasOfToday);
    assert.equal(products_not_shown, 0);
    assert.match(next_step, /^To buy a product, call create_cart/);
  }
  const { products } = await findProducts(shop, { area_id: labware });
  assert.equal(products.find(({ product_id }) => product_id === crucibleId)?.warning, 'Gets very hot. Let it cool before you touch it.');
  assert.equal(products.find(({ product_id }) => product_id === beakerId)?.warning, null);
});

test('an agent is sent to get_product before it buys, because only that says what else a product needs', async (t) => {
  const shop = await openTestShop(t);
  const { products, next_step } = await findProducts(shop, { area_id: labware });
  assert.match(next_step, /But first call get_product: only there you see what else the buyer needs/);
  const filters = products.find(({ product_id }) => product_id === 'membrane-filters')!;
  assert.doesNotMatch(JSON.stringify(filters), /pump/);
  const { facts } = await shop.call<{ facts: { name: string; value: string }[] }>('get_product', { product_id: 'membrane-filters' });
  assert.match(facts.find(({ name }) => name === 'Also needed')!.value, /holder.*flask.*pump/);
});

test('one answer never holds more than 60 products, and says how many it leaves out', async (t) => {
  const shop = await openTestShop(t);
  const addProducts = (areaId: string | null, count: number) =>
    shop.db.query(
      `INSERT INTO products (id, name, description, type, price_euro_cents, is_for_sale, area_id)
       SELECT 'more-' || coalesce($1, 'general') || number, 'More', 'More of it.', 'digital', 490, true, $1 FROM generate_series(1, $2) AS number`,
      [areaId, count],
    );
  await addProducts(labFiles, 38);
  assert.deepEqual([(await findProducts(shop, { area_id: labFiles })).products.length, (await findProducts(shop, { area_id: labFiles })).products_not_shown], [60, 0]);
  await addProducts(null, 58);
  const general = await findProducts(shop);
  assert.deepEqual([general.products.length, general.products_not_shown], [60, 3 + 44 + 60]);
  await shop.db.query(`UPDATE products SET area_id = $1 WHERE area_id IS NULL AND name = 'More'`, [labFiles]);
  const area = await findProducts(shop, { area_id: labFiles });
  assert.deepEqual([area.products.length, area.products_not_shown], [60, 58]);
});

test('an area that is unknown, or has nothing for sale, is refused with a way on, and is not in the list', async (t) => {
  const shop = await openTestShop(t);
  const refusal = 'The shop does not have this area. Call find_products without input to see the area_id of every area.';
  for (const area_id of ['no-such-area', 'Labware']) assert.equal(await shop.callAndFail('find_products', { area_id }), refusal);
  assert.match(await shop.callAndFail('find_products', { area_id: '' }), /area_id/);
  assert.match(await shop.callAndFail('find_products', { words: 'beaker' }), /words/, 'nothing pretends to search');

  await change(shop, beakerId, 'is_for_sale', false);
  assert.deepEqual((await findProducts(shop)).areas.map(({ product_count }) => product_count), [43, 22]);
  assert.equal((await findProducts(shop, { area_id: labware })).products.length, 43);
  await stopSellingArea(shop, labware);
  assert.deepEqual((await findProducts(shop)).areas.map(({ area_id }) => area_id), [labFiles]);
  assert.equal((await findProducts(shop)).products_not_shown, 22);
  assert.equal(await shop.callAndFail('find_products', { area_id: labware }), refusal);
  await stopSellingArea(shop, labFiles);
  const withoutAreas = await findProducts(shop);
  assert.deepEqual([withoutAreas.areas, withoutAreas.products_not_shown], [[], 0]);
  assert.match(withoutAreas.next_step, /^To buy a product/);
});

test('an agent buys a thing and a file of Bioscience together with a general product, from find to receive', async (t) => {
  const shop = await openTestShop(t, { secondsUntilReady: 0 });
  const order = await placeOrder(shop, { [crucibleId]: 2, [checklistId]: 1, [mugId]: 1 });
  assert.equal(order.notices[0], 'About "Porcelain crucible with lid, 30 ml": Gets very hot. Let it cool before you touch it.');
  const { purchase_code } = await shop.call<OrderResult>('pay_order', paymentFor(order));
  assert.equal(await stockOf(shop, crucibleId), 28);

  const file = await shop.call<{ content: string; file_name: string }>('get_file', { purchase_code, product_id: checklistId });
  assert.equal(file.content, await readFile(new URL(`../database/bioscience/files/${checklistId}.txt`, import.meta.url), 'utf8'));
  assert.equal(file.file_name, 'new-lab-checklist.txt');
  const received = await shop.call<OrderResult>('collect_parcel', { purchase_code });
  assert.deepEqual(received.items.map(({ status }) => status), ['collected', 'ready_to_download', 'collected']);
});

test('one cart with a service, a file and a thing of Bioscience goes from find to receive, in one order', async (t) => {
  const shop = await openTestShop(t, { secondsUntilReady: 0 });
  const start = '2027-01-05T10:00:00+01:00';
  const order = await placeOrder(shop, { [classId]: start, [checklistId]: 1, [crucibleId]: 2 });
  assert.equal(order.total_euro_cents, 2800 + 390 + 2 * 890);
  const { purchase_code, status, items } = await shop.call<OrderResult>('pay_order', paymentFor(order));
  assert.equal(status, 'paid');
  assert.deepEqual(
    Object.fromEntries(items.map((item) => [item.product_id, item.status])),
    { [classId]: 'booked', [checklistId]: 'ready_to_download', [crucibleId]: 'ready_for_pickup' },
  );
  assert.equal(items.find(({ product_id }) => product_id === classId)?.service_time?.start, start);
  const { items: received } = await shop.call<OrderResult>('collect_parcel', { purchase_code });
  assert.equal(received.find(({ product_id }) => product_id === crucibleId)?.status, 'collected');
});

test('every file of Bioscience can be bought, read in full and downloaded', async (t) => {
  const shop = await openTestShop(t);
  const { products } = await findProducts(shop, { area_id: labFiles });
  const { purchase_code } = await placePaidOrder(shop, Object.fromEntries(products.map(({ product_id }) => [product_id, 1])));
  for (const { product_id } of products) {
    const text = await readFile(new URL(`../database/bioscience/files/${product_id}.txt`, import.meta.url), 'utf8');
    const file = await shop.call<{ content: string; media_type: string }>('get_file', { purchase_code, product_id });
    assert.equal(file.content, text);
    const download = await fetch(new URL(`/downloads/${purchase_code}/${product_id}`, shop.mcpUrl));
    assert.equal(download.headers.get('content-type'), 'text/plain; charset=utf-8');
    assert.equal(await download.text(), text);
  }
});

// The page

const titleOf = (screen: ShopPage) => screen.part('view-title').textContent;
const focusOf = (screen: ShopPage) => screen.document.activeElement.id;
const rowsOf = (screen: ShopPage) => screen.part('area-products').childNodes.map(({ id }) => id.replace('product-', ''));

test('a person buys a product and a file of Bioscience in the page, from find to receive', async (t) => {
  const shop = await openTestShop(t, { secondsUntilReady: 0 });
  const screen = await openShopPage(t, shop);
  await screen.press('door-everything');
  assert.match(screen.part('door-bioscience').textContent, /^\s*Bioscience\s+Products and files for a laboratory\s*$/);
  await screen.press('door-bioscience');
  assert.equal(titleOf(screen), 'Bioscience');
  assert.equal(focusOf(screen), 'view-title');
  assert.match(screen.text(), /Products and files for a laboratory\./);
  assert.match(screen.part(`door-area-${labware}`).textContent, /Labware and teaching\s+Beakers, bottles, tubes, filters, school kits and models\s+44 products/);
  assert.match(screen.part(`door-area-${labFiles}`).textContent, /Lab guides and templates\s+Text files to read or to fill in\s+22 products/);
  assertForPeople(screen.text());

  await screen.press(`door-area-${labware}`);
  assert.equal(titleOf(screen), 'Labware and teaching');
  assert.equal(focusOf(screen), 'view-title');
  assert.match(screen.text(), /Beakers, bottles, tubes, filters, school kits and models\./);
  assert.deepEqual(rowsOf(screen), (await findProducts(shop, { area_id: labware })).products.map(({ product_id }) => product_id));
  assert.equal(screen.has(`set-${crucibleId}`), false, 'a row has no button to buy: the page of the product shows the warning first');
  assertForPeople(screen.text());

  await screen.press(`details-${crucibleId}`);
  assert.equal(titleOf(screen), 'Porcelain crucible with lid, 30 ml');
  assert.match(screen.part('warning').textContent, /Gets very hot\. Let it cool before you touch it\./);
  assert.match(screen.text(), /The products are examples: no parcel or booking is real, only the files are\./);
  await screen.press(`set-${crucibleId}`);
  await screen.press('back-to-area');
  await screen.press('back-to-bioscience');
  await screen.press(`door-area-${labFiles}`);
  await screen.press(`details-${checklistId}`);
  await screen.press(`set-${checklistId}`);
  await screen.press('go-to-cart');
  screen.choose('point-old-market');
  await screen.press('checkout');
  assert.match(screen.part('notices').textContent, /About "Porcelain crucible with lid, 30 ml": Gets very hot\./);
  await screen.press('pay');
  assert.equal(titleOf(screen), 'Your order is paid');
  await screen.press('collect');
  await screen.press(`read-${checklistId}`);
  assert.match(screen.text(), /THE END/);
});

test('from each view of Bioscience a buyer goes back one step at a time, to what was pressed', async (t) => {
  const screen = await openShopPage(t, await openTestShop(t));
  await screen.press('door-everything');
  await screen.press('door-bioscience');
  await screen.press(`door-area-${labware}`);
  await screen.press(`details-${beakerId}`);
  const steps = [
    ['back-to-area', 'Back to Labware and teaching', 'Labware and teaching', `details-${beakerId}`],
    ['back-to-bioscience', 'Back to Bioscience', 'Bioscience', `door-area-${labware}`],
    ['back-to-products', 'Back to products', 'Products', 'door-bioscience'],
  ] as const;
  for (const [button, words, title, focus] of steps) {
    assert.equal(screen.part(button).textContent, words);
    await screen.press(button);
    assert.deepEqual([titleOf(screen), focusOf(screen)], [title, focus]);
  }

  // A general product leads back to its card, also after an area was open.
  await screen.press(`details-${mugId}`);
  assert.equal(screen.has('back-to-area'), false);
  await screen.press('back-to-products');
  assert.deepEqual([titleOf(screen), focusOf(screen)], ['Products', `details-${mugId}`]);
  await finishReading(screen);
});

test('behind a door with only one area, the row leads straight to it, and back', async (t) => {
  const screen = await openShopPage(t, await openTestShop(t));
  for (const [door, line, area, back, title] of [
    ['physical', 'Physical products for a laboratory', 'Labware and teaching', 'Back to physical products', 'Physical products'],
    ['digital', 'Text files for a laboratory', 'Lab guides and templates', 'Back to digital products', 'Digital products'],
  ] as const) {
    await screen.press(`door-${door}`);
    assert.ok(screen.part('door-bioscience').textContent.includes(line));
    await screen.press('door-bioscience');
    assert.deepEqual([titleOf(screen), focusOf(screen)], [area, 'view-title']);
    assert.equal(screen.has('back-to-bioscience'), false);
    assert.equal(screen.part('back-to-products').textContent, back);
    await screen.press('back-to-products');
    assert.deepEqual([titleOf(screen), focusOf(screen)], [title, 'door-bioscience']);
    await screen.press('to-landing');
  }
  await screen.press('door-service');
  assert.equal(screen.has('door-bioscience'), false, 'Bioscience has no services yet');
  await finishReading(screen);
});

test('Products has a row for Bioscience only while the shop has products there', async (t) => {
  const shop = await openTestShop(t);
  await stopSellingArea(shop, labware);
  await stopSellingArea(shop, labFiles);
  const screen = await openShopPage(t, shop);
  await screen.press('door-everything');
  assert.equal(screen.has('door-bioscience'), false);
  assert.doesNotMatch(screen.text(), /Bioscience/);

  // Without a general product of this type, the row is what there is.
  await shop.db.query(`UPDATE products SET is_for_sale = (area_id IS NOT NULL) WHERE type = 'digital'`);
  await screen.press('to-landing');
  await screen.press('door-digital');
  await finishReading(screen);
  assert.ok(screen.has('door-bioscience'));
  assert.doesNotMatch(screen.text(), /There is nothing here/);
  await stopSellingArea(shop, labFiles);
  await screen.press('to-landing');
  await screen.press('door-digital');
  await finishReading(screen);
  assert.match(screen.text(), /There is nothing here at the moment\./);
});

test('a row says that a product is in the cart or sold out, with the price of the cart, and the cart bar is on every view', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop, { [beakerId]: 1 });
  await change(shop, beakerId, 'price_euro_cents', 900);
  await change(shop, crucibleId, 'stock', 0);
  const screen = await openShopPage(t, shop, { code: purchase_code, earlierCodes: [] });
  await shop.call('set_quantity', { purchase_code, product_id: beakerId, quantity: 1 });
  await change(shop, beakerId, 'price_euro_cents', 990);
  await change(shop, beakerId, 'stock', 0);
  await screen.press('to-products');
  await screen.press('door-bioscience');
  assert.match(screen.part('cart-bar').textContent, /Go to cart/);
  await screen.press(`door-area-${labware}`);
  assert.match(screen.part('cart-bar').textContent, /Go to cart/);
  const row = (productId: string) => screen.part(`details-${productId}`).textContent;
  assert.match(row(beakerId), /^\s*Glass beaker, 250 ml\s+€\d\.\d0\s+In your cart\s*$/, 'the cart wins from "Sold out"');
  assert.match(row(crucibleId), /^\s*Porcelain crucible with lid, 30 ml\s+€\d+\.\d\d\s+Sold out\s*$/);
  assert.match(row('glass-funnel'), /^\s*Glass funnel\b.*€\d+\.\d\d\s*$/);

  const priceIn = (text: string) => /€\d+\.\d\d/.exec(text)?.[0];
  assert.equal(priceIn(row(beakerId)), priceIn(screen.part('cart-bar').textContent));
  await screen.press('go-to-cart');
  assert.equal(titleOf(screen), 'Your cart');
  await finishReading(screen);
});

test('a row says that it opens, and shows what goes wrong below itself', async (t) => {
  const screen = await openShopPage(t, await openTestShop(t));
  await screen.press('door-digital');
  await screen.press('door-bioscience');
  await finishReading(screen);
  const { arrived, release, letThrough } = screen.hold('get_product');
  const opening = screen.press(`details-${checklistId}`);
  await arrived;
  assert.match(screen.part(`details-${checklistId}`).textContent, /Opening…/);
  assert.doesNotMatch(screen.part(`details-${checklistId}`).textContent, /€/);
  letThrough();
  release();
  await opening;
  await screen.press('back-to-area');

  screen.errors.get_product = fault;
  await screen.press(`details-${checklistId}`);
  assert.equal(titleOf(screen), 'Lab guides and templates');
  const { childNodes } = screen.part(`product-${checklistId}`);
  assert.equal(childNodes.length, 2, 'the message stands below the row');
  assertForPeople(childNodes[1]!.textContent);
});

test('an area without products any more has the text of the shop, and a way on', async (t) => {
  const shop = await openTestShop(t);
  const screen = await openShopPage(t, shop);
  await screen.press('door-everything');
  await screen.press('door-bioscience');
  await finishReading(screen);
  await stopSellingArea(shop, labware);
  await screen.press(`door-area-${labware}`);
  assert.match(screen.text(), /The shop does not have this area\.\s+See the products/);
  assert.equal(screen.part('announcements').textContent, 'The shop does not have this area.');
  assert.equal(screen.has('area-products'), false);
  assertForPeople(screen.text());
  await screen.press('see-products');
  await finishReading(screen);
  await screen.press('door-bioscience');
  assert.equal(titleOf(screen), 'Lab guides and templates', 'the only area that is left');
});

test('a product that is withdrawn or sold out while its area is open says so, and the area then agrees', async (t) => {
  const shop = await openTestShop(t);
  const screen = await openShopPage(t, shop);
  await screen.press('door-physical');
  await screen.press('door-bioscience');
  await finishReading(screen);
  await change(shop, crucibleId, 'is_for_sale', false);
  await change(shop, beakerId, 'stock', 0);

  await screen.press(`details-${crucibleId}`);
  assert.match(screen.text(), /"Porcelain crucible with lid, 30 ml" is no longer for sale\./);
  assert.equal(screen.has(`set-${crucibleId}`), false);
  assert.ok(screen.has('see-products'));
  await screen.press('back-to-area');
  await finishReading(screen);
  assert.equal(titleOf(screen), 'Labware and teaching');
  assert.equal(rowsOf(screen).length, 43);
  assert.equal(screen.has(`details-${crucibleId}`), false);
  assert.match(screen.part(`details-${beakerId}`).textContent, /Sold out/);

  await screen.press(`details-${beakerId}`);
  assert.match(screen.text(), /Sold out\s+See the products/);
  assert.equal(screen.has(`set-${beakerId}`), false);
});

test('a buyer who goes back to a product that has left its list keeps their place there', async (t) => {
  const shop = await openTestShop(t);
  const screen = await openShopPage(t, shop);
  const goBackWithout = async (productId: string, back: string) => {
    await screen.press(`details-${productId}`);
    await change(shop, productId, 'is_for_sale', false);
    await screen.press(back);
    await finishReading(screen);
    assert.equal(screen.has(`details-${productId}`), false);
    return focusOf(screen);
  };
  await screen.press('door-physical');
  assert.equal(await goBackWithout(notebookId, 'back-to-products'), `details-${mugId}`);
  await screen.press('door-bioscience');
  const rows = rowsOf(screen);
  assert.equal(await goBackWithout(rows[10]!, 'back-to-area'), `details-${rows[11]}`, 'the next one');
  assert.equal(await goBackWithout(rows.at(-1)!, 'back-to-area'), `details-${rows.at(-2)}`, 'after the last one, the one before it');

  // The page scrolls to what has the focus now, unless the buyer has scrolled away from it.
  screen.part(`details-${rows[21]}`).place = { top: 790, bottom: 834 }; // the screen ends at 800
  screen.part(`details-${rows[20]}`).place = { top: 400, bottom: 444 };
  assert.equal(await goBackWithout(rows[20]!, 'back-to-area'), `details-${rows[21]}`);
  assert.equal(screen.part(`details-${rows[21]}`).isScrolledTo, true);
  screen.part(`details-${rows[31]}`).place = { top: 790, bottom: 834 };
  screen.part(`details-${rows[30]}`).place = { top: -500, bottom: -456 };
  assert.equal(await goBackWithout(rows[30]!, 'back-to-area'), `details-${rows[31]}`);
  assert.equal(screen.part(`details-${rows[31]}`).isScrolledTo, false);

  await screen.press(`details-${rows[0]}`);
  await stopSellingArea(shop, labware);
  await screen.press('back-to-area');
  await finishReading(screen);
  assert.equal(focusOf(screen), 'view-title', 'no product is left');
});

test('a general product leads back to the products, also after an area was open and the shop refused the times of a service', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop, { [classId]: '2027-01-05T10:00:00+01:00' });
  const screen = await openShopPage(t, shop, { code: purchase_code, earlierCodes: [] });
  await screen.press('to-products');
  await screen.press('door-bioscience');
  await screen.press(`door-area-${labware}`);
  await screen.press('go-to-cart');
  await screen.press(`times-${classId}`);
  screen.errors.set_time = { code: 'server_unavailable' };
  screen.errors.find_times = toolError('The shop does not have this product.', 'Call find_products.');
  await screen.press('time-2027-01-05T11:00:00+01:00');
  assert.equal(titleOf(screen), 'Products');
  await screen.press(`details-${mugId}`);
  assert.equal(screen.has('back-to-area'), false);
  assert.equal(screen.part('back-to-products').textContent, 'Back to products');
});

test('when somebody else signs in to Claude, nothing of the area or the product stays on the page', async (t) => {
  const shop = await openTestShop(t);
  for (const isProductOpen of [false, true]) {
    let snapshot!: () => { areaId: string | null; productId: string | null };
    const hot = { data: {}, snapshot: (take: typeof snapshot) => (snapshot = take) };
    const screen = await openShopPage(t, shop, undefined, {}, false, hot);
    await screen.press('door-physical');
    await screen.press('door-bioscience');
    await screen.press(`details-${crucibleId}`);
    await screen.press(`set-${crucibleId}`);
    if (!isProductOpen) await screen.press('back-to-area');
    await finishReading(screen);
    assert.equal(snapshot().areaId, labware);

    screen.errors.find_products = screen.errors.get_product = screen.errors.set_quantity = { code: 'user_changed' };
    await Promise.race([screen.press(isProductOpen ? `set-${crucibleId}` : `details-${beakerId}`), sleep(200)]); // it never ends
    assert.match(screen.text(), /Someone else signed in/);
    assert.doesNotMatch(screen.text(), /Bioscience|Labware|crucible|beaker|purchase_|In your cart/i);
    assert.deepEqual([snapshot().areaId, snapshot().productId], [null, null]);
  }
});

test('an area opens at once, and shows only its own products, also when the shop is slow', async (t) => {
  const screen = await openShopPage(t, await openTestShop(t));
  await screen.press('door-everything');
  await screen.press('door-bioscience');
  await finishReading(screen);

  const { arrived, release, letThrough } = screen.hold('find_products');
  const opening = screen.press(`door-area-${labware}`);
  await arrived;
  assert.equal(titleOf(screen), 'Labware and teaching');
  assert.equal(screen.has('area-products'), false);
  letThrough();
  await screen.press('back-to-bioscience');
  await screen.press(`door-area-${labFiles}`);
  assert.equal(rowsOf(screen).length, 22);
  release(); // the answer for the first area comes last
  await opening;
  await finishReading(screen);
  assert.equal(titleOf(screen), 'Lab guides and templates');
  assert.equal(rowsOf(screen).length, 22);
});

test('a buyer who opens an area while the page is still opening gets that area', async (t) => {
  const shop = await openTestShop(t);
  const screen = await openShopPage(t, shop, undefined, {}, true); // the first answer of the shop stays back
  await screen.press('door-physical');
  await screen.press('door-bioscience');
  screen.firstRead.release();
  await finishReading(screen);
  assert.equal(titleOf(screen), 'Labware and teaching');
  assert.equal(rowsOf(screen).length, 44);
  const asked = screen.calls.filter(({ input }) => input && 'area_id' in input);
  assert.ok(asked.every(({ input }) => input.area_id === labware), 'the first read never asks for another area');
});

test('an area that cannot be read says why, and "Try again" reads it', async (t) => {
  const screen = await openShopPage(t, await openTestShop(t));
  await screen.press('door-everything');
  await screen.press('door-bioscience');
  await finishReading(screen);
  screen.errors.find_products = { code: 'server_not_connected' };
  await screen.press(`door-area-${labware}`);
  assert.match(screen.part('problem').textContent, /The shop is not connected/);
  assert.equal(titleOf(screen), 'Labware and teaching');
  delete screen.errors.find_products;
  await screen.press('try-again');
  assert.equal(screen.has('problem'), false);
  assert.equal(rowsOf(screen).length, 44);
});

test('a new version of the page keeps the buyer in Bioscience, in its area and at its product, with and without a purchase', async (t) => {
  const shop = await openTestShop(t);
  const { purchase_code } = await fillCart(shop, { [mugId]: 1 });
  for (const code of [null, purchase_code]) {
    let snapshot!: () => object;
    const open = (view: string, areaId: string | null = null, productId: string | null = null) => {
      const data = { code, view, productType: 'everything', areaId, productId };
      return openShopPage(t, shop, undefined, {}, false, { data, snapshot: (take: () => object) => (snapshot = take) });
    };
    assert.equal(titleOf(await open('bioscience')), 'Bioscience');
    const area = await open('area', labFiles);
    assert.equal(titleOf(area), 'Lab guides and templates');
    assert.equal(rowsOf(area).length, 22);
    const product = await open('product', labware, beakerId);
    assert.equal(titleOf(product), 'Glass beaker, 250 ml');
    assert.deepEqual({ ...snapshot() }, { code, view: 'product', productType: 'everything', areaId: labware, productId: beakerId });
    await product.press('back-to-area');
    assert.equal(titleOf(product), 'Labware and teaching');
    assert.equal(rowsOf(product).length, 44);
    const nowhere = await open('area');
    assert.equal(nowhere.has('view-area'), false, 'there is no area to show');
    for (const screen of [product, nowhere]) await finishReading(screen);
  }
});

test('the page still works with a shop from before the areas, which gives none', async (t) => {
  const mcp = await useMcp(await openStandIn(t, await openTestShop(t)));
  const screen = await openPage(page, async (server, tool, input) => {
    const answer = await mcp!.callTool<Partial<Products>>(server, tool, input);
    if (tool === 'find_products') delete answer.payload.areas;
    return answer;
  });
  await screen.press('door-everything');
  assert.ok(screen.has(`product-${mugId}`));
  assert.equal(screen.has('door-bioscience'), false);
  await screen.press(`details-${mugId}`);
  await screen.press('back-to-products');
  assert.equal(screen.part('view-title').textContent, 'Products');
});

test('the card "The shop is not connected" goes as soon as the shop answers, also when it answers with a refusal', async (t) => {
  const shop = await openTestShop(t);
  const screen = await openShopPage(t, shop);
  await screen.press('door-physical');
  await finishReading(screen); // a late answer would show that the shop is there after all
  await screen.press(`details-${mugId}`);
  screen.errors.set_quantity = { code: 'server_not_connected' };
  await screen.press(`set-${mugId}`);
  assert.match(screen.part('problem').textContent, /The shop is not connected/);

  delete screen.errors.set_quantity;
  await change(shop, mugId, 'stock', 0);
  await screen.press(`set-${mugId}`);
  assert.match(screen.part('message').textContent, /"Mug" is sold out\./);
  assert.equal(screen.has('problem'), false);
  assert.match(screen.text(), /Sold out\s+See the products/, 'the product was read again');

  // A refused question changes nothing, so then the page reads nothing again that would take the card away.
  await screen.press('to-landing');
  await screen.press('door-track');
  screen.type('track-id', samePaymentId.id);
  screen.errors.track_order = { code: 'server_not_connected' };
  await screen.press('track');
  assert.match(screen.part('problem').textContent, /The shop is not connected/);
  delete screen.errors.track_order;
  await screen.press('track');
  assert.match(screen.text(), /No paid order has this payment ID\./);
  assert.equal(screen.has('problem'), false);
});

test('after the shop refuses a question, such as for the free times, the product is read again', async (t) => {
  const shop = await openTestShop(t);
  const screen = await openShopPage(t, shop);
  await screen.press('door-service');
  await screen.press('details-class');
  await change(shop, 'class', 'is_for_sale', false);
  screen.errors.find_times = toolError('The class has no free times.', 'Call find_products.');
  await screen.press('times-class');
  assert.match(screen.text(), /The class has no free times\./);
  assert.match(screen.text(), /"Class, 1 hour" is no longer for sale\./);
  assert.ok(screen.has('see-products'));
});
