import type { Pool } from 'pg';

export type Product = {
  product_id: string;
  name: string;
  description: string;
  price_euro_cents: number;
};

export async function findProducts(db: Pool): Promise<Product[]> {
  const products = await db.query<Product>(
    'SELECT id AS product_id, name, description, price_euro_cents FROM products ORDER BY name',
  );
  return products.rows;
}
