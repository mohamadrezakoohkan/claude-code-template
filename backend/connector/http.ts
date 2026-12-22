import { once } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { localhostHostValidation, localhostOriginValidation, toNodeHandler } from '@modelcontextprotocol/node';
import { createMcpHandler } from '@modelcontextprotocol/server';
import type { Pool } from 'pg';
import { normalSecondsUntilReady } from '../delivery/parcels.ts';
import type { Clock } from '../delivery/shop-time.ts';
import { sendDownload } from './downloads.ts';
import { createShopTools } from './tools.ts';

/**
 * Starts the only way into the shop from outside: /mcp for the tools, /downloads for the files.
 * Port 0 picks any free port. A parcel is ready secondsUntilReady after its payment. The clock decides which
 * times of a service have started or ended, wherever that matters: when listing, choosing, checking out and
 * paying, and in the status of a booked service.
 */
export async function startConnector(
  db: Pool,
  port: number,
  secondsUntilReady = normalSecondsUntilReady,
  now: Clock = () => new Date(),
) {
  const server = createServer();
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');

  const shopUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const mcpHandler = createMcpHandler(() => createShopTools(db, shopUrl, secondsUntilReady, now));
  const answerMcp = toNodeHandler(mcpHandler);

  // These two refuse web pages from other sites that try to reach this server through a visitor's browser.
  const isAllowedHost = localhostHostValidation();
  const isAllowedOrigin = localhostOriginValidation();

  async function answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (!isAllowedHost(request, response) || !isAllowedOrigin(request, response)) return;
    const path = request.url?.split('?')[0] ?? '/';
    if (path === '/mcp') return answerMcp(request, response);
    // Node leaves the content out of every answer to HEAD, so HEAD needs nothing else.
    const isReading = request.method === 'GET' || request.method === 'HEAD';
    if (path.startsWith('/downloads/') && isReading) return sendDownload(db, path, response);
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('Not found. The shop is an MCP server at /mcp.\n');
  }

  server.on('request', (request, response) => {
    answer(request, response).catch((error) => {
      console.error('A request failed:', error);
      if (!response.headersSent) response.writeHead(500);
      response.end();
    });
  });

  async function stop(): Promise<void> {
    await mcpHandler.close();
    server.close();
    server.closeAllConnections();
  }

  return { mcpUrl: `${shopUrl}/mcp`, stop };
}
