import { readdir, readFile } from 'node:fs/promises';
import type { Pool } from 'pg';
import { inTransaction } from './connection.ts';

/**
 * Runs the numbered .sql files in this folder, in order, each one only once per database.
 * To change the tables, add a new file: a file that has already run is never run again.
 */
export async function applyTableDefinitions(db: Pool): Promise<void> {
  const folder = new URL('./', import.meta.url);
  const sqlFiles = (await readdir(folder)).filter((name) => name.endsWith('.sql')).sort();

  await inTransaction(db, async (transaction) => {
    // Makes a second program that starts at the same moment wait here until this one is done.
    await transaction.query('SELECT pg_advisory_xact_lock(1)');
    await transaction.query(`
      CREATE TABLE IF NOT EXISTS applied_sql_files (
        file_name  text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`);
    const applied = await transaction.query<{ file_name: string }>('SELECT file_name FROM applied_sql_files');
    const appliedNames = applied.rows.map((row) => row.file_name);

    for (const fileName of sqlFiles) {
      if (appliedNames.includes(fileName)) continue;
      await transaction.query(await readFile(new URL(fileName, folder), 'utf8'));
      await transaction.query('INSERT INTO applied_sql_files (file_name) VALUES ($1)', [fileName]);
    }
  });
}
