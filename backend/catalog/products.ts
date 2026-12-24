import type { Pool, PoolClient } from 'pg';
import { BuyerError } from '../buyer-error.ts';
import { type Area, findAreas } from './areas.ts';

export type ProductType = 'digital' | 'physical' | 'service';

export type Product = {
  product_id: string;
  name: string;
  description: string;
  type: ProductType;
  price_euro_cents: number;
  /** How many are left. null for a digital product or a service, which have no stock. */
  stock: number | null;
  /** What a buyer must know before buying it. null for most products. */
  warning: string | null;
};

/** Something to compare products by, such as { name: 'Size', value: 'A5: 14.8 by 21 cm' }. */
export type Fact = { name: string; value: string };

type OrderedProduct = { product_id: string; type: ProductType; quantity: number };

const productColumns = 'id AS product_id, name, description, type, price_euro_cents, stock, warning';

/** An agent reads an answer in one go, so no answer holds more products than this. A test keeps every area below it. */
export const mostProductsInAnswer = 60;

export type FoundProducts = {
  products: Product[];
  areas: Area[];
  /** How many of the products that the buyer asked about are not in this answer. */
  products_not_shown: number;
};

/** Finds the products of one area. Without an area, it finds the general products, and leaves out what is in the areas. */
export async function findProducts(db: Pool, areaId?: string): Promise<FoundProducts> {
  const areas = await findAreas(db);
  if (areaId !== undefined && !areas.some((area) => area.area_id === areaId)) {
    throw new BuyerError('The shop does not have this area.', 'Call find_products without input to see the area_id of every area.');
  }
  const found = await db.query<Product>(
    `SELECT ${productColumns} FROM products WHERE is_for_sale AND area_id IS NOT DISTINCT FROM $1 ORDER BY lower(name)`,
    [areaId ?? null],
  );
  const products = found.rows.slice(0, mostProductsInAnswer);
  const countInAreas = areas.reduce((total, area) => total + area.product_count, 0);
  const leftOutOnPurpose = areaId === undefined ? countInAreas : 0;
  return { products, areas, products_not_shown: found.rows.length - products.length + leftOutOnPurpose };
}

/** Finds a product, also when it is no longer for sale: a cart or an order may still hold it. */
export async function findProduct(db: Pool | PoolClient, productId: string): Promise<Product> {
  const products = await db.query<Product>(`SELECT ${productColumns} FROM products WHERE id = $1`, [productId]);
  if (!products.rows[0]) {
    throw new BuyerError('The shop does not have this product.', 'Call find_products with an area_id to find the product_id of a product.');
  }
  return products.rows[0];
}

/** Finds a product that a buyer wants to know more about, with its facts. Refuses one that is no longer for sale. */
export async function findProductWithFacts(db: Pool, productId: string): Promise<Product & { facts: Fact[] }> {
  const product = await findProduct(db, productId);
  const forSale = await db.query<{ facts: Fact[] }>('SELECT facts FROM products WHERE id = $1 AND is_for_sale', [productId]);
  if (!forSale.rows[0]) {
    throw new BuyerError(
      `"${product.name}" is no longer for sale. If your cart already holds it, you can still buy it.`,
      'Call find_products to see what is for sale.',
    );
  }
  return { ...product, facts: forSale.rows[0].facts };
}

/** Refuses when the shop has fewer of a product than ordered, and names every such product. */
export async function refuseMissingStock(db: Pool | PoolClient, ordered: OrderedProduct[]): Promise<void> {
  const problems: string[] = [];
  for (const { product_id, quantity } of ordered) {
    const { name, stock } = await findProduct(db, product_id);
    if (stock !== null && stock < quantity) problems.push(`"${name}" has ${stock} left, but this cart holds ${quantity}`);
  }
  if (problems.length > 0) {
    throw new BuyerError(
      `Not enough in stock: ${problems.join('; ')}. Nothing was charged or taken.`,
      'Call set_quantity to lower the quantity (0 removes the product), then checkout and pay_order.',
    );
  }
}

/** Takes everything that was ordered out of stock, or refuses. Undo the whole transaction when it refuses. */
export async function takeStock(transaction: PoolClient, ordered: OrderedProduct[]): Promise<void> {
  const physical = ordered.filter((product) => product.type === 'physical');
  await lockProducts(transaction, physical.map((product) => product.product_id));
  await refuseMissingStock(transaction, physical);
  for (const { product_id, quantity } of physical) {
    await transaction.query('UPDATE products SET stock = stock - $2 WHERE id = $1', [product_id, quantity]);
  }
}

/**
 * Makes other payments for these products wait until this transaction ends. Every payment locks its physical
 * products first and then its services, each group in the order of the ids. Otherwise two payments could each
 * hold a product that the other one is waiting for. addSampleProducts() in database/ keeps to this order too.
 */
export async function lockProducts(transaction: PoolClient, productIds: string[]): Promise<void> {
  for (const productId of productIds.toSorted()) {
    // NO KEY: only other payments wait for this lock. Filling a cart and checking out go on.
    await transaction.query('SELECT 1 FROM products WHERE id = $1 FOR NO KEY UPDATE', [productId]);
  }
}
