// Stands in for "node:crypto" and "node:fs/promises" in the preview: the few functions of them that the shop uses.

/** The files of database/, as { name: text }. One in a folder has the folder in its name. The build puts them here. */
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

export async function readFile(file: URL, _encoding: 'utf8'): Promise<string> {
  const name = Object.keys(databaseFiles).find((name) => file.pathname.endsWith(`/${name}`));
  if (name === undefined) throw new Error(`The preview was built without the file ${file.pathname}`);
  return databaseFiles[name]!;
}
