import { readFile } from 'node:fs/promises';
import type { Pool } from 'pg';
import { inTransaction } from './connection.ts';

/** Puts the sample e-book in the catalog. A product that is already there is left as it is. */
export async function addSampleProducts(db: Pool): Promise<void> {
  const ebook = await readFile(new URL('./sample-ebook.txt', import.meta.url));

  await inTransaction(db, async (transaction) => {
    await transaction.query(
      `INSERT INTO products (id, name, description, price_euro_cents)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (id) DO NOTHING`,
      [
        'the-mending-hour',
        'The Mending Hour (e-book)',
        'A short e-book about repairing the things you own, one quiet hour a week. ' +
          'A digital product: a plain text file (.txt) in English that you download after paying.',
        490,
      ],
    );
    await transaction.query(
      `INSERT INTO digital_files (product_id, file_name, media_type, content)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (product_id) DO NOTHING`,
      ['the-mending-hour', 'the-mending-hour.txt', 'text/plain; charset=utf-8', ebook],
    );
  });
}
