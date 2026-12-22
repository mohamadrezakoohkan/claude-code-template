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
  {
    id: 'mending-lesson',
    name: 'Mending Lesson',
    description:
      'One hour alone with a teacher, who shows you how to darn a hole, sew on a button and close a seam. ' +
      'Bring something that needs mending. A service: you choose a time and come to our workshop.',
    type: 'service',
    price_euro_cents: 3500,
    stock: null,
  },
  {
    id: 'repair-while-you-wait',
    name: 'Repair While You Wait',
    description:
      'Bring one torn or worn piece of clothing, and a mender repairs it within the hour while you have tea. ' +
      'A service: you choose a time and come to our repair counter.',
    type: 'service',
    price_euro_cents: 2800,
    stock: null,
  },
];

/** Where each sample service happens. The places are made up. */
const servicePlaces = [
  { product_id: 'mending-lesson', place: 'The Mending Room, 8 Thimble Lane, first floor' },
  { product_id: 'repair-while-you-wait', place: 'Repair Counter, 21 Button Row' },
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
      ['the-mending-hour', 'the-mending-hour.txt', 'text/plain; charset=utf-8', ebook],
    );
  });
}
