import type { Pool } from 'pg';

export type DigitalFile = { file_name: string; media_type: string; content: Buffer };

// The one rule for who may download: the order has a payment. Both functions below start from it.
const filesOfPaidOrder = `
  FROM orders
  JOIN payments ON payments.order_id = orders.id
  JOIN order_items ON order_items.order_id = orders.id
  JOIN digital_files ON digital_files.product_id = order_items.product_id
  WHERE orders.code = $1`;

/** Lists what the buyer may download. The list is empty until the order is paid. */
export async function listFiles(db: Pool, orderCode: string): Promise<{ product_id: string; file_name: string }[]> {
  const files = await db.query<{ product_id: string; file_name: string }>(
    `SELECT digital_files.product_id, digital_files.file_name ${filesOfPaidOrder} ORDER BY digital_files.file_name`,
    [orderCode],
  );
  return files.rows;
}

/** Returns nothing when the order is unknown, is not paid, or does not contain the product. */
export async function getFile(db: Pool, orderCode: string, productId: string): Promise<DigitalFile | undefined> {
  const files = await db.query<DigitalFile>(
    `SELECT digital_files.file_name, digital_files.media_type, digital_files.content ${filesOfPaidOrder}
     AND digital_files.product_id = $2`,
    [orderCode, productId],
  );
  return files.rows[0];
}
