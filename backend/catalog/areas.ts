import type { Pool } from 'pg';
import type { ProductType } from './products.ts';

/** A part of a category, such as "Labware and teaching" in Bioscience. All its products are of one type. */
export type Area = {
  area_id: string;
  category: string;
  name: string;
  /** What is in it, in one line. */
  description: string;
  type: ProductType;
  product_count: number;
};

/** Lists the areas in the order in which a buyer sees them. An area with nothing for sale is left out. */
export async function findAreas(db: Pool): Promise<Area[]> {
  const areas = await db.query<Area>(
    `SELECT areas.id AS area_id, areas.category, areas.name, areas.description, products.type,
       count(*)::integer AS product_count
     FROM areas
     JOIN products ON products.area_id = areas.id
     WHERE products.is_for_sale
     GROUP BY areas.id, products.type
     ORDER BY areas.position`,
  );
  return areas.rows;
}
