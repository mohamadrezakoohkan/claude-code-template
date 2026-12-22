import { serveStdio } from '@modelcontextprotocol/server/stdio';
import type { Pool } from 'pg';
import { normalSecondsUntilReady } from '../delivery/parcels.ts';
import { createShopTools } from './tools.ts';

/**
 * Offers the same tools as http.ts to the one program that started this process, over stdin and stdout.
 * Only MCP messages may go to stdout, so everything for people goes to stderr: use console.error, never console.log.
 */
export function startStdioConnector(db: Pool): void {
  // Nothing here can answer a web address, so orders show no download links. get_file gives the same files.
  const shopUrl = undefined;
  serveStdio(() => createShopTools(db, shopUrl, normalSecondsUntilReady, () => new Date()), {
    onerror: (error) => console.error('The connection has a problem:', error),
  });
}
