// Builds the preview, a private look at the shop without a server: "npm run preview". shop-in-page.ts says what it is,
// and what it does not prove. The result is one folder of static files, to publish as a private Claude artifact.

import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { build } from 'esbuild';

const folder = new URL('./built/', import.meta.url); // git ignores it
const databaseFolder = new URL('../../database/', import.meta.url);
const pageFile = new URL('../../interface/index.html', import.meta.url);
const pgliteFolder = new URL('./', import.meta.resolve('@electric-sql/pglite'));

/** Everything the page has to say or do differently in the preview, as [what the page has, what the preview has]. */
const pageChanges = [
  ['<title>Online Shop</title>', '<title>Online Shop preview</title>'],
  // The note grows while the preview starts. It wraps then, and the navigation beside it keeps its width. Where even the
  // longest word of the note does not fit between the two, the navigation goes below them.
  [
    '<div id="shop-name"></div>\n    <nav id="navigation"',
    '<div id="shop-name" style="flex-shrink: 0"></div>\n    <span id="preview-note" class="caption" style="flex: 1; min-width: min-content">Preview</span>\n    <nav id="navigation" style="flex-shrink: 0"',
  ],
  // "Try again" comes here again when preview.js did not load. A browser may remember that an address failed, so each
  // try has another one. The server never sees what is after the #.
  ["window.claude?.use('mcp')", "import('./preview.js#' + Date.now())"],
  // Here nobody has to allow anything in the Claude app.
  [
    'The Claude app may be asking you to allow this page to use the shop: look for that question. The page keeps waiting.',
    'The preview first loads its own database. If it is also open in another tab, close that one. The page keeps waiting.',
  ],
  ['Still waiting for the shop. The Claude app may be asking you to allow this.', 'Still waiting for the shop.'],
  [
    'Give an agent your purchase code, and it can go on with your cart or your order.',
    'Not in this preview: agents cannot reach what is in this browser. In the real shop, give an agent your purchase code, and it can go on with your cart or your order.',
  ],
  // The order is only in this browser, and the note beside the name of the shop says when not even that.
  [
    'You can come back to this order at any time with its purchase code.',
    'You can come back to this order with its purchase code, in this browser and for as long as the preview keeps it.',
  ],
  ['Follow this order with it, or share it.', 'Follow this order with it, only in this preview and in this browser.'],
  [
    'You get the payment ID when you pay.',
    'You get the payment ID when you pay. Here only the IDs of this preview work, in this browser.',
  ],
  // The words open what is stored in this browser, so they are no way back when the browser forgets it.
  [
    'They open all your purchases, also in another browser or with an AI agent.',
    'They open all your purchases, but only in this preview and in this browser. When the browser forgets the preview, they cannot help.',
  ],
  [
    'Eight words open all your purchases, so you need no codes.',
    'Eight words open all your purchases, so you need no codes. They work only in this preview and in this browser.',
  ],
] as const;

function changePage(page: string): string {
  for (const [from, to] of pageChanges) {
    const count = page.split(from).length - 1;
    if (count !== 1) throw new Error(`interface/index.html must have this text once, but has it ${count} times: ${from}`);
    page = page.replace(from, () => to);
  }
  return page;
}

/** Everything in database/ that is not a program: the tables, the products and the files, also in the folders below it. */
async function readDatabaseFiles(): Promise<Record<string, string>> {
  const names = (await readdir(databaseFolder, { recursive: true })).filter((name) => /\.(sql|json|txt)$/.test(name));
  const files = names.map(async (name) => [name, await readFile(new URL(name, databaseFolder), 'utf8')]);
  return Object.fromEntries(await Promise.all(files));
}

/** Asks PGlite itself, so that an upgrade of the package can never open data of another major version. */
async function majorVersionOfPostgres(): Promise<number> {
  const database = await PGlite.create();
  const { rows } = await database.query<{ major: number }>(
    `SELECT current_setting('server_version_num')::integer / 10000 AS major`,
  );
  await database.close();
  return rows[0]!.major;
}

/** Makes all files of the preview, as { name: content }, without writing them. */
export async function buildPreview(): Promise<Record<string, string | Uint8Array>> {
  const page = changePage(await readFile(pageFile, 'utf8'));
  const program = {
    'pglite.wasm': await readFile(new URL('pglite.wasm', pgliteFolder)),
    'initdb.wasm': await readFile(new URL('initdb.wasm', pgliteFolder)),
    'pglite.data': await readFile(new URL('pglite.data', pgliteFolder)),
  };
  const bytesToLoad = Object.values(program).reduce((total, file) => total + file.length, 0);

  const standIn = (name: string) => fileURLToPath(new URL(name, import.meta.url));
  const script = await build({
    entryPoints: [fileURLToPath(new URL('shop-in-page.ts', import.meta.url))],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    target: 'es2024',
    logLevel: 'warning',
    alias: {
      pg: standIn('pg-stand-in.ts'),
      'node:crypto': standIn('node-stand-in.ts'),
      'node:fs/promises': standIn('node-stand-in.ts'),
    },
    external: ['node:module'], // PGlite only loads it when it runs in Node
    define: {
      databaseFiles: JSON.stringify(await readDatabaseFiles()),
      databaseName: JSON.stringify(`online-shop-preview-postgresql-${await majorVersionOfPostgres()}`),
      bytesToLoad: String(bytesToLoad),
    },
  });

  return { 'index.html': page, 'preview.js': script.outputFiles[0]!.contents, ...program };
}

const isStartedByHand = process.argv[1] === fileURLToPath(import.meta.url);
if (isStartedByHand) {
  const files = await buildPreview();
  await rm(folder, { recursive: true, force: true });
  await mkdir(folder);
  for (const [name, content] of Object.entries(files)) {
    await writeFile(new URL(name, folder), content);
    console.log(`${(Buffer.byteLength(content) / 1e6).toFixed(1).padStart(5)} MB  ${name}`);
  }
  console.log(`The preview is in ${fileURLToPath(folder)}\nPublish that folder as a private Claude artifact.`);
}
