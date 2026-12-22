import { Pool, type PoolClient } from 'pg';

/**
 * The database that runs in a container on this computer. It only accepts connections from this
 * computer, so the password protects nothing and is not a secret.
 */
export const localDatabase = {
  host: '127.0.0.1',
  port: 25432,
  user: 'shop',
  password: 'local-only-password',
  database: 'shop',
};

/** A query that takes longer than the time limit fails, so nobody waits forever for a stuck database. */
export function connectToDatabase(databaseName: string, timeLimitMs = 10_000): Pool {
  const db = new Pool({
    ...localDatabase,
    database: databaseName,
    connectionTimeoutMillis: 5000,
    // First the database itself cancels the query, so the query certainly changed nothing.
    statement_timeout: timeLimitMs,
    // A database that is too stuck to do even that is given up on a moment later.
    query_timeout: timeLimitMs + 500,
  });

  // Losing a connection (for example when the container stops) ends the program if nothing listens for it.
  // While a connection is in use, its next query fails and reports the problem, so there is nothing to do here.
  db.on('connect', (connection) => connection.on('error', () => {}));
  db.on('error', (error) => console.error('Lost an unused database connection:', error.message));
  return db;
}

/** Runs all steps as one: either every change is saved, or none is. */
export async function inTransaction<Result>(
  db: Pool,
  steps: (transaction: PoolClient) => Promise<Result>,
): Promise<Result> {
  const transaction = await db.connect();
  try {
    await transaction.query('BEGIN');
    const result = await steps(transaction);
    await transaction.query('COMMIT');
    transaction.release();
    return result;
  } catch (error) {
    // Closing the connection makes PostgreSQL undo every step, even if the connection itself failed.
    transaction.release(true);
    throw error;
  }
}
