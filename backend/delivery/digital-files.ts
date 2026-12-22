import type { Pool } from 'pg';
import { BuyerError } from '../buyer-error.ts';
import { getOrder } from '../orders/orders.ts';

export type DigitalFile = { file_name: string; media_type: string; content: Buffer };

// The one rule for who may download: the order has a payment. Every query below starts from it.
const filesOfPaidOrder = `
  FROM carts
  JOIN orders ON orders.cart_id = carts.id
  JOIN payments ON payments.order_id = orders.id
  JOIN order_items ON order_items.order_id = orders.id
  JOIN digital_files ON digital_files.product_id = order_items.product_id
  WHERE carts.code = $1`;

/** Lists what the buyer may download. The list is empty until the order is paid. */
export async function listFiles(db: Pool, purchaseCode: string): Promise<{ product_id: string; file_name: string }[]> {
  const files = await db.query<{ product_id: string; file_name: string }>(
    `SELECT digital_files.product_id, digital_files.file_name ${filesOfPaidOrder} ORDER BY digital_files.file_name`,
    [purchaseCode],
  );
  return files.rows;
}

/** Returns nothing when the code is unknown, the order is not paid, or it does not contain the product. */
export async function findFile(db: Pool, purchaseCode: string, productId: string): Promise<DigitalFile | undefined> {
  const files = await db.query<DigitalFile>(
    `SELECT digital_files.file_name, digital_files.media_type, digital_files.content ${filesOfPaidOrder}
     AND digital_files.product_id = $2`,
    [purchaseCode, productId],
  );
  return files.rows[0];
}

/** Gets a file for a buyer. Refuses when there is none, and says why and what to do next. */
export async function getFile(db: Pool, purchaseCode: string, productId: string): Promise<DigitalFile> {
  const order = await getOrder(db, purchaseCode); // refuses a wrong code
  const item = order.items.find((item) => item.product_id === productId);
  if (!item) {
    throw new BuyerError(
      'There is no file to get: this order does not hold this product.',
      'Call get_order to see what it holds.',
    );
  }
  if (item.type !== 'digital') {
    throw new BuyerError(
      `There is no file to get: "${item.product_name}" is not a digital product.`,
      'Call get_order to see its next action.',
    );
  }
  if (order.status !== 'paid') {
    throw new BuyerError('There is no file to get yet: this order is not paid.', 'Call get_order to see what to do next.');
  }
  const file = await findFile(db, purchaseCode, productId);
  if (!file) throw new Error(`The digital product ${productId} has no file`);
  return file;
}
