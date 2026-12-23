// Shows the shop page in a normal browser, to try it out. A real page gets window.claude from the Claude app;
// this small web server gives it a stand-in, which passes every call to the real connector.
// Add ?simulate= to the address to see a failure. The possible ones are listed below.

import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { text } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { localhostHostValidation, localhostOriginValidation } from '@modelcontextprotocol/node';

const pageFile = new URL('../interface/index.html', import.meta.url);

/** What ?simulate= can be. Add &tool=pay_order to fail only that tool, and &times=1 to fail only once. */
export const simulations = {
  'no-capability': 'the page may not call any tool',
  'no-answer': 'Claude never says whether the page may call tools',
  'not-connected': 'the shop is not running, or not added to the Claude app',
  'needs-approval': 'the buyer did not allow the call',
  unavailable: 'the call does not reach the shop, and may be tried again',
  slow: 'every answer takes three seconds',
  'lost-answer': 'the shop does what was asked, but its answer never arrives',
};

type Answer = { result: unknown } | { error: { code: string; message: string; [more: string]: unknown } };

/** Close to what the Claude app allows an artifact: nothing from other sites, no pop-ups and no downloads. */
const artifactLimits = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline' https://fonts.googleapis.com",
  'font-src https://fonts.gstatic.com',
  'img-src data: blob:',
  "connect-src 'self'",
  'sandbox allow-scripts allow-forms allow-same-origin',
].join('; ');

/**
 * Runs in the browser, before the script of the page. It is sent there as text, so it can only use what is
 * inside it.
 */
function standInForClaude(): void {
  const settings = new URLSearchParams(location.search);
  const simulation = settings.get('simulate');
  let failuresLeft = Number(settings.get('times') ?? Infinity);

  function mustSimulate(tool: string): boolean {
    const isMeant = simulation !== null && [null, tool].includes(settings.get('tool'));
    return isMeant && failuresLeft-- > 0;
  }

  async function callTool(server: string, tool: string, input: unknown = {}): Promise<unknown> {
    const isSimulated = mustSimulate(tool);
    if (isSimulated && simulation === 'not-connected') {
      throw { code: 'server_not_connected', server, message: 'Simulated: the server is not connected' };
    }
    if (isSimulated && simulation === 'needs-approval') {
      throw { code: 'approval_required', server, message: 'Simulated: the call was not approved' };
    }
    if (isSimulated && simulation === 'unavailable') {
      throw { code: 'server_unavailable', server, message: 'Simulated: no connection', retryable: true };
    }
    if (isSimulated && simulation === 'slow') await new Promise((resolve) => setTimeout(resolve, 3000));

    const response = await fetch('/call', { method: 'POST', body: JSON.stringify({ server, tool, input }) });
    const answer = (await response.json()) as Answer;
    if (isSimulated && simulation === 'lost-answer') {
      throw { code: 'server_unavailable', server, message: 'Simulated: the answer was lost', retryable: true };
    }
    if ('error' in answer) throw answer.error;
    return answer.result;
  }

  async function use(name: string): Promise<unknown> {
    if (simulation === 'no-answer') return new Promise(() => {});
    return name === 'mcp' && simulation !== 'no-capability' ? { callTool } : null;
  }

  Object.assign(window, { claude: { use } });
}

/** Calls a tool of the shop, and answers in the words of the Claude app. */
async function callShop(mcpUrl: string, server: string, tool: string, input: Record<string, unknown>): Promise<Answer> {
  const client = new Client({ name: 'interface-stand-in', version: '1.0.0' });
  try {
    if (server !== 'host:online-shop') throw new Error(`There is no server ${server}`);
    await client.connect(new StreamableHTTPClientTransport(new URL(mcpUrl)));
  } catch (error) {
    return { error: { code: 'server_not_connected', server, message: String(error) } };
  }

  try {
    const result = await client.callTool({ name: tool, arguments: input });
    if (!result.isError) return { result: { ...result, payload: result.structuredContent } };
    const message = result.content.map((block) => (block.type === 'text' ? block.text : '')).join('\n');
    return { error: { code: 'tool_error', server, message, result } };
  } catch (error) {
    return { error: { code: 'upstream_error', server, message: String(error) } };
  } finally {
    await client.close();
  }
}

/** Serves the page on this computer only. Port 0 picks any free port. */
export async function startStandIn(mcpUrl: string, port: number) {
  const server = createServer();
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');

  // The same two checks as the connector: other websites must not reach the shop through this server.
  const isAllowedHost = localhostHostValidation();
  const isAllowedOrigin = localhostOriginValidation();

  async function answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (!isAllowedHost(request, response) || !isAllowedOrigin(request, response)) return;
    const path = request.url?.split('?')[0];
    if (request.method === 'GET' && path === '/') {
      // Read again each time, so that reloading shows the latest page.
      const page = await readFile(pageFile, 'utf8');
      response.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'content-security-policy': artifactLimits,
      });
      response.end(page.replace('<head>', () => `<head><script>(${standInForClaude})()</script>`));
    } else if (request.method === 'POST' && path === '/call') {
      const { server, tool, input } = JSON.parse(await text(request));
      const result = await callShop(mcpUrl, server, tool, input);
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify(result));
    } else {
      response.writeHead(404).end();
    }
  }

  server.on('request', (request, response) => {
    answer(request, response).catch((error) => {
      console.error('The stand-in failed:', error);
      if (!response.headersSent) response.writeHead(500);
      response.end();
    });
  });

  async function stop(): Promise<void> {
    server.close();
    server.closeAllConnections();
  }

  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, stop };
}

const isStartedByHand = process.argv[1] === fileURLToPath(import.meta.url);
if (isStartedByHand) {
  const mcpUrl = process.argv[2] ?? 'http://127.0.0.1:4870/mcp';
  const { url } = await startStandIn(mcpUrl, 4880);
  console.log(`The shop page is at ${url}\nIt calls the shop at ${mcpUrl}, which "npm run dev" starts.\n\nTo see a failure:`);
  for (const [name, meaning] of Object.entries(simulations)) console.log(`  ${url}?simulate=${name}  ${meaning}`);
  console.log('Add &tool=pay_order to fail only that tool, and &times=1 to fail only once. To see the account fail:');
  console.log(`  ${url}?simulate=unavailable&tool=get_purchases  the account does not work`);
  console.log(`  ${url}?simulate=lost-answer&tool=replace_words&times=1  nobody knows whether the new words count already`);
}
