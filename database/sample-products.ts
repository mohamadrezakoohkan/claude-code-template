import { readFile } from 'node:fs/promises';
import type { Pool } from 'pg';
import { bioscienceAreas, readBioscienceProducts } from './bioscience-products.ts';
import { inTransaction } from './connection.ts';

export type SampleProduct = {
  id: string;
  name: string;
  description: string;
  facts: { name: string; value: string }[];
  warning: string | null;
  type: 'digital' | 'physical' | 'service';
  price_euro_cents: number;
  /** null for a digital product or a service. */
  stock: number | null;
  /** Where a service happens. The places are made up. */
  place?: string | null;
  /** The file in this folder that a buyer of a digital product receives. */
  textFile?: string | undefined;
  /** Left out for a general product, which is in no area. */
  area_id?: string;
};

/** The products that fit any shop. Before one of them gets a warning, its card must show it: see PRODUCT_RULES.md. */
export const generalProducts: SampleProduct[] = [
  {
    id: 'e-book',
    name: 'E-book',
    description:
      'A short sample e-book about how this shop works. ' +
      'A digital product: a plain text file (.txt) in English that you receive after paying.',
    facts: [
      { name: 'Format', value: 'Plain text file (.txt)' },
      { name: 'Length', value: 'About 330 words' },
      { name: 'Language', value: 'English' },
    ],
    warning: null,
    type: 'digital',
    price_euro_cents: 490,
    stock: null,
    textFile: 'sample-ebook.txt',
  },
  {
    id: 'notebook',
    name: 'Notebook',
    description:
      'A lined notebook with a hard cover, A5, 96 pages. ' +
      'A physical product: you collect it at a pickup point.',
    facts: [
      { name: 'Contents', value: '1 notebook with 96 lined pages' },
      { name: 'Material', value: 'Paper, with a hard cover' },
      { name: 'Size', value: 'A5: 14.8 by 21 cm' },
      { name: 'Weight', value: 'About 220 g' },
    ],
    warning: null,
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
    facts: [
      { name: 'Contents', value: '1 mug for 300 ml' },
      { name: 'Material', value: 'White ceramic' },
      { name: 'Size', value: '9.5 cm high, 8 cm wide without the handle' },
      { name: 'Weight', value: 'About 350 g' },
    ],
    warning: null,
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
    facts: [
      { name: 'Duration', value: '1 hour' },
      { name: 'People', value: '1 person' },
      { name: 'Bring', value: 'Your purchase code, and a topic that you tell the teacher when you arrive' },
      { name: 'You leave with', value: 'What you learned: there is no certificate' },
    ],
    warning: null,
    type: 'service',
    price_euro_cents: 2800,
    stock: null,
    place: 'Classroom, 8 Main Street, first floor',
  },
  {
    id: 'consultation',
    name: 'Consultation, 1 hour',
    description:
      'One hour of advice for one person, on a question you bring. ' +
      'A service: you choose a time and come to our office.',
    facts: [
      { name: 'Duration', value: '1 hour' },
      { name: 'People', value: '1 person' },
      { name: 'Bring', value: 'Your purchase code, and a question that you ask when you arrive' },
      { name: 'You leave with', value: 'Spoken advice: nothing is sent to you later' },
    ],
    warning: null,
    type: 'service',
    price_euro_cents: 3500,
    stock: null,
    place: 'Office, 21 Main Street',
  },
];

/**
 * Puts the sample products and their areas in the catalog. One that is already there gets the texts of today, and keeps
 * its price, stock, place and file.
 */
export async function addSampleProducts(db: Pool): Promise<void> {
  const products = [...generalProducts, ...(await readBioscienceProducts())].map(async ({ textFile, ...product }) => ({
    ...product,
    text: textFile && (await readFile(new URL(textFile, import.meta.url), 'utf8')),
  }));
  const sampleProducts = JSON.stringify(await Promise.all(products));
  const areas = JSON.stringify(bioscienceAreas.map((area, position) => ({ ...area, position })));

  await inTransaction(db, async (transaction) => {
    await transaction.query(
      `INSERT INTO areas (id, category, name, description, position)
       SELECT id, 'Bioscience', name, description, position
       FROM jsonb_to_recordset($1) AS areas_of_today (id text, name text, description text, position integer)
       ORDER BY id COLLATE "C" -- two shops that start at once then never wait for each other
       ON CONFLICT (id) DO UPDATE SET
         name = excluded.name,
         description = excluded.description,
         position = excluded.position`,
      [areas],
    );
    // A payment may be busy now. So this locks the products in the same order as lockProducts() in backend/catalog/:
    // the physical ones first, each group in the order of the ids. Otherwise the two could wait for each other forever.
    await transaction.query(
      `INSERT INTO products (id, name, description, facts, warning, type, price_euro_cents, stock, area_id, is_for_sale)
       SELECT id, name, description, facts, warning, type, price_euro_cents, stock, area_id, true
       FROM jsonb_to_recordset($1) AS sample_products (
         id text, name text, description text, facts jsonb, warning text, type text, price_euro_cents integer,
         stock integer, area_id text
       )
       ORDER BY type <> 'physical', id COLLATE "C"
       ON CONFLICT (id) DO UPDATE SET
         name = excluded.name,
         description = excluded.description,
         facts = excluded.facts,
         warning = excluded.warning,
         area_id = excluded.area_id`,
      [sampleProducts],
    );
    await transaction.query(
      `INSERT INTO services (product_id, place)
       SELECT id, place FROM jsonb_to_recordset($1) AS sample_products (id text, place text)
       WHERE place IS NOT NULL
       ON CONFLICT (product_id) DO NOTHING`,
      [sampleProducts],
    );
    await transaction.query(
      `INSERT INTO digital_files (product_id, file_name, media_type, content)
       SELECT id, id || '.txt', 'text/plain; charset=utf-8', convert_to(text, 'UTF8')
       FROM jsonb_to_recordset($1) AS sample_products (id text, text text)
       WHERE text IS NOT NULL
       ON CONFLICT (product_id) DO NOTHING`,
      [sampleProducts],
    );
  });
}
