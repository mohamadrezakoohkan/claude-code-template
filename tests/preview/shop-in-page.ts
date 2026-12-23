// The preview: the whole shop inside its page, to look at it where the real one cannot be reached. It has the real page
// and the real backend, on PGlite: PostgreSQL compiled for the browser. build.ts makes it.
//
// Its limits: it is for one person on one device, and its database has one connection. So it never proves that stock or
// payments are safe when buyers come at the same time: npm test does. Agents cannot reach it.

import { PGlite } from '@electric-sql/pglite';
import type { Client } from '@modelcontextprotocol/client';
import { openShopOnPglite } from './shop-on-pglite.ts';

/** Both come from the build. The name holds the major version of PostgreSQL, which cannot open data of another one. */
declare const databaseName: string;
declare const bytesToLoad: number;

/** Shows how the preview is doing, next to the name of the shop. */
function showNote(note: string): void {
  document.querySelector('#preview-note')!.textContent = note;
}

/**
 * Waits until no other tab uses the stored database, and then keeps it until this tab closes: two tabs at once would
 * damage it. Says whether this tab may store anything. Some browsers and private windows do not allow it.
 */
async function waitForStorage(): Promise<boolean> {
  if (!navigator.locks) return false;
  const { promise: isAllowed, resolve } = Promise.withResolvers<boolean>();

  function keep(lock: Lock | null) {
    if (!lock) return;
    resolve(true);
    return new Promise(() => {}); // never done, so the lock stays
  }

  async function askForLock() {
    await navigator.locks.request(databaseName, { ifAvailable: true }, keep); // only done when another tab has the lock
    showNote('Preview: waiting for another tab');
    await navigator.locks.request(databaseName, keep);
  }

  askForLock().catch(() => resolve(false));
  return isAllowed;
}

/** Remembers that this browser has a stored shop. That can fail, but then the page cannot remember a purchase either. */
function rememberStoredShop(): void {
  try {
    localStorage.setItem(databaseName, 'stored');
  } catch {
    // Not every browser allows it.
  }
}

function hasStoredShop(): boolean {
  try {
    return localStorage.getItem(databaseName) !== null;
  } catch {
    return false;
  }
}

/**
 * A shop that is not stored is gone after a reload, and its codes and words open nothing any more. So the page may not
 * keep them either: without localStorage it says by itself that nothing is remembered.
 */
function keepNothingInPage(): void {
  try {
    for (const name of ['purchase', 'account']) localStorage.removeItem(name);
  } catch {
    // Not every browser allows it.
  }
  Object.defineProperty(globalThis, 'localStorage', { value: undefined, configurable: true });
}

async function loadDatabaseProgram() {
  let bytesLoaded = 0;
  const inMegabytes = (bytes: number) => Math.round(bytes / 1e6);
  const showProgress = () => showNote(`Preview: loading ${inMegabytes(bytesLoaded)} of ${inMegabytes(bytesToLoad)} MB`);

  async function load(fileName: string): Promise<Blob> {
    const response = await fetch(fileName);
    if (!response.ok || !response.body) throw new Error(`${fileName} did not load: ${response.status}`);
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    const reader = response.body.getReader();
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      chunks.push(part.value);
      bytesLoaded += part.value.length;
      showProgress();
    }
    return new Blob(chunks);
  }

  showProgress();
  // One after the other, so that nothing goes on loading after one of them fails.
  return {
    pgliteWasmModule: await WebAssembly.compile(await (await load('pglite.wasm')).arrayBuffer()),
    initdbWasmModule: await WebAssembly.compile(await (await load('initdb.wasm')).arrayBuffer()),
    fsBundle: await load('pglite.data'),
  };
}

const mayStore = waitForStorage();

async function openShop(): Promise<Client> {
  const isStored = await mayStore;
  const program = await loadDatabaseProgram();
  showNote('Preview: starting');
  if (isStored) {
    try {
      const { client } = await openShopOnPglite(await PGlite.create(`idb://${databaseName}`, program));
      rememberStoredShop();
      showNote('Preview');
      return client;
    } catch (error) {
      console.warn('The stored shop does not open:', error);
    }
  }
  // In an empty shop no purchase code works, so the page would forget the code of a purchase that is still stored.
  if (hasStoredShop()) throw new Error('This browser has a stored shop, but it does not open now');
  const { client } = await openShopOnPglite(await PGlite.create('memory://', program));
  keepNothingInPage();
  showNote('Preview: forgets all on reload');
  return client;
}

let opening: Promise<Client> | undefined;

/** Opens the shop at the first call. If that fails, the next call tries again. */
function openedShop(): Promise<Client> {
  opening ??= openShop().catch((error) => {
    console.error('The preview could not start:', error);
    showNote('Preview');
    opening = undefined;
    throw error;
  });
  return opening;
}

/** Calls a tool of the shop, and answers in the words of the Claude app. The page uses this module in its place. */
export async function callTool(server: string, tool: string, input: Record<string, unknown> = {}) {
  let result;
  try {
    const shop = await openedShop();
    result = await shop.callTool({ name: tool, arguments: input });
  } catch (error) {
    throw { code: 'upstream_error', server, message: String(error) };
  }
  if (result.isError) throw { code: 'tool_error', server, message: 'The tool failed', result };
  return { ...result, payload: result.structuredContent };
}
