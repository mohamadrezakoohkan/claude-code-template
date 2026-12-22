import { readFile } from 'node:fs/promises';
import type { Pool } from 'pg';
import { inTransaction } from './connection.ts';

const sampleProducts = [
  {
    id: 'the-mending-hour',
    name: 'The Mending Hour (e-book)',
    description:
      'A short e-book about repairing the things you own, one quiet hour a week. ' +
      'A digital product: a plain text file (.txt) in English that you receive after paying.',
    type: 'digital',
    price_euro_cents: 490,
    stock: null,
  },
  {
    id: 'sewing-tin',
    name: 'Sewing Tin',
    description:
      'A small blue metal tin with ten needles, six colours of strong thread, spare buttons and scissors. ' +
      'A physical product: you collect it at a pickup point.',
    type: 'physical',
    price_euro_cents: 1850,
    stock: 25,
  },
  {
    id: 'repaired-stoneware-bowl',
    name: 'Repaired Stoneware Bowl',
    description:
      'A grey stoneware bowl, 22 cm wide, with one crack repaired in gold. There is only one. ' +
      'A physical product: you collect it at a pickup point.',
    type: 'physical',
    price_euro_cents: 6400,
    stock: 1,
  },
];

/** Puts the sample products in the catalog. A product that is already there keeps its price and stock. */
export async function addSampleProducts(db: Pool): Promise<void> {
  const ebook = await readFile(new URL('./sample-ebook.txt', import.meta.url));

  await inTransaction(db, async (transaction) => {
    for (const product of sampleProducts) {
      await transaction.query(
        `INSERT INTO products (id, name, description, type, price_euro_cents, stock)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (id) DO NOTHING`,
        [product.id, product.name, product.description, product.type, product.price_euro_cents, product.stock],
      );
    }
    await transaction.query(
      `INSERT INTO digital_files (product_id, file_name, media_type, content)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (product_id) DO NOTHING`,
      ['the-mending-hour', 'the-mending-hour.txt', 'text/plain; charset=utf-8', ebook],
    );
  });
}
