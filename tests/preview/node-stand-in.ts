// Stands in for "node:crypto" and "node:fs/promises" in the preview: the few functions of them that the shop uses.

/** The .sql and .txt files of database/, as { name: text }. The build puts them here. */
declare const databaseFiles: Record<string, string>;

export function randomBytes(size: number) {
  const bytes = crypto.getRandomValues(new Uint8Array(size));
  return {
    toString: (_encoding: 'hex') => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(''),
  };
}

export async function readdir(_folder: URL): Promise<string[]> {
  return Object.keys(databaseFiles);
}

export async function readFile(file: URL, encoding?: 'utf8'): Promise<string | Uint8Array> {
  const name = file.pathname.split('/').at(-1)!;
  const text = databaseFiles[name];
  if (text === undefined) throw new Error(`The preview was built without the file ${name}`);
  return encoding ? text : new TextEncoder().encode(text);
}
