import type { Pool, PoolClient } from 'pg';
import { BuyerError } from '../buyer-error.ts';

export type ProductType = 'digital' | 'physical' | 'service';

export type Product = {
  product_id: string;
  name: string;
  description: string;
  type: ProductType;
  price_euro_cents: number;
  /** How many are left. null for a digital product or a service, which have no stock. */
  stock: number | null;
};

type OrderedProduct = { product_id: string; type: ProductType; quantity: number };

const productColumns = 'id AS product_id, name, description, type, price_euro_cents, stock';

export async function findProducts(db: Pool): Promise<Product[]> {
  const products = await db.query<Product>(`SELECT ${productColumns} FROM products WHERE is_for_sale ORDER BY name`);
  return products.rows;
}

/** Finds a product, also when it is no longer for sale: a cart or an order may still hold it. */
export async function findProduct(db: Pool | PoolClient, productId: string): Promise<Product> {
  const products = await db.query<Product>(`SELECT ${productColumns} FROM products WHERE id = $1`, [productId]);
  if (!products.rows[0]) {
    throw new BuyerError('The shop does not have this product.', 'Call find_products to see the product_id of every product.');
  }
  return products.rows[0];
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
 * hold a product that the other one is waiting for.
 */
export async function lockProducts(transaction: PoolClient, productIds: string[]): Promise<void> {
  for (const productId of productIds.toSorted()) {
    // NO KEY: only other payments wait for this lock. Filling a cart and checking out go on.
    await transaction.query('SELECT 1 FROM products WHERE id = $1 FOR NO KEY UPDATE', [productId]);
  }
}
