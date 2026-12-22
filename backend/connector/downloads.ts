import type { ServerResponse } from 'node:http';
import type { Pool } from 'pg';
import { getFile } from '../delivery/digital-files.ts';

/** The link a buyer opens to receive a file. The order code inside it is what gives access. */
export function downloadLink(shopUrl: string, orderCode: string, productId: string): string {
  return `${shopUrl}/downloads/${orderCode}/${productId}`;
}

/** Answers a request for a download link. Every refusal looks the same, so it reveals nothing. */
export async function sendDownload(db: Pool, path: string, response: ServerResponse): Promise<void> {
  const [, orderCode, productId] = path.match(/^\/downloads\/([\w-]+)\/([\w-]+)$/) ?? [];
  const file = orderCode && productId ? await getFile(db, orderCode, productId) : undefined;
  if (!file) {
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('There is no download here. Check the link, and that the order is paid.\n');
    return;
  }
  response.writeHead(200, {
    'content-type': file.media_type,
    'content-length': file.content.length,
    'content-disposition': `attachment; filename="${file.file_name}"`,
    'cache-control': 'private, no-store',
  });
  response.end(file.content);
}
