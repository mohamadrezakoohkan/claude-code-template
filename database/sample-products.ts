import { readFile } from 'node:fs/promises';
import type { Pool } from 'pg';
import { inTransaction } from './connection.ts';

const sampleProducts = [
  {
    id: 'e-book',
    name: 'E-book',
    description:
      'A short sample e-book about how this shop works. ' +
      'A digital product: a plain text file (.txt) in English that you receive after paying.',
    type: 'digital',
    price_euro_cents: 490,
    stock: null,
  },
  {
    id: 'notebook',
    name: 'Notebook',
    description:
      'A lined notebook with a hard cover, A5, 96 pages. ' +
      'A physical product: you collect it at a pickup point.',
    type: 'physical',
    price_euro_cents: 650,
    stock: 25,
  },
  {
    id: 'mug',
    name: 'Mug',
    description:
      'A white ceramic mug for 300 ml. ' +
      'A physical product: you collect it at a pickup point.',
    type: 'physical',
    price_euro_cents: 1200,
    stock: 1,
  },
  {
    id: 'class',
    name: 'Class, 1 hour',
    description:
      'One hour of teaching for one person, on a topic you choose. ' +
      'A service: you choose a time and come to our classroom.',
    type: 'service',
    price_euro_cents: 2800,
    stock: null,
  },
  {
    id: 'consultation',
    name: 'Consultation, 1 hour',
    description:
      'One hour of advice for one person, on a question you bring. ' +
      'A service: you choose a time and come to our office.',
    type: 'service',
    price_euro_cents: 3500,
    stock: null,
  },
];

/** Where each sample service happens. The places are made up. */
const servicePlaces = [
  { product_id: 'class', place: 'Classroom, 8 Main Street, first floor' },
  { product_id: 'consultation', place: 'Office, 21 Main Street' },
];

/** Puts the sample products in the catalog. A product that is already there keeps its price and stock. */
export async function addSampleProducts(db: Pool): Promise<void> {
  const ebook = await readFile(new URL('./sample-ebook.txt', import.meta.url));

  await inTransaction(db, async (transaction) => {
    for (const product of sampleProducts) {
      await transaction.query(
        `INSERT INTO products (id, name, description, type, price_euro_cents, stock, is_for_sale)
         VALUES ($1, $2, $3, $4, $5, $6, true)
         ON CONFLICT (id) DO NOTHING`,
        [product.id, product.name, product.description, product.type, product.price_euro_cents, product.stock],
      );
    }
    for (const service of servicePlaces) {
      await transaction.query(
        'INSERT INTO services (product_id, place) VALUES ($1, $2) ON CONFLICT (product_id) DO NOTHING',
        [service.product_id, service.place],
      );
    }
    await transaction.query(
      `INSERT INTO digital_files (product_id, file_name, media_type, content)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (product_id) DO NOTHING`,
      ['e-book', 'e-book.txt', 'text/plain; charset=utf-8', ebook],
    );
  });
}
