// Stands in for the "pg" package in the preview: it gives the backend the few things it uses of a pool, on PGlite.

import { type PGlite, types } from '@electric-sql/pglite';

/** The "pg" package gives a bigint as text, because not every bigint fits in a number. */
const sameAsPg = { parsers: { [types.INT8]: (value: string) => value } };

/**
 * PGlite has one connection. Whoever has it is alone, and everybody else waits in line, even for a single query:
 * otherwise that query would become part of a transaction of somebody else.
 */
export class Pool {
  #database: PGlite;
  #secondsToWait: number;
  /** Done when everybody who is in line now has had the connection. */
  #endOfLine: Promise<void> = Promise.resolve();

  constructor(database: PGlite, secondsToWait = 10) {
    this.#database = database;
    this.#secondsToWait = secondsToWait;
  }

  async connect() {
    const turn = this.#endOfLine;
    const { promise: isReleased, resolve: giveBack } = Promise.withResolvers<void>();
    this.#endOfLine = turn.then(() => isReleased);
    try {
      await this.#waitFor(turn);
    } catch (error) {
      giveBack(); // the next in line still waits for everybody before this one
      throw error;
    }

    return {
      query: (sql: string, values?: unknown[]) => this.#run(sql, values),
      /** With true, "pg" closes the connection, which undoes an open transaction. Here a rollback does that. */
      release: (mustClose = false) => {
        if (!mustClose) return giveBack();
        // When even the rollback fails, nobody gets the connection again: they would continue the open transaction.
        this.#database.exec('ROLLBACK').then(() => giveBack(), (error) => console.error('The database is broken:', error));
      },
    };
  }

  async query(sql: string, values?: unknown[]) {
    const connection = await this.connect();
    try {
      return await connection.query(sql, values);
    } finally {
      connection.release();
    }
  }

  /** The limit ends a wait that would last forever, such as for a transaction that itself waits for this query. */
  async #waitFor(turn: Promise<void>): Promise<void> {
    const { promise: isTooLate, reject } = Promise.withResolvers<never>();
    const timer = setTimeout(
      () => reject(new Error(`The database connection was not free within ${this.#secondsToWait} seconds`)),
      this.#secondsToWait * 1000,
    );
    await Promise.race([turn, isTooLate]).finally(() => clearTimeout(timer));
  }

  /** Only text without values can hold more than one statement, such as a whole .sql file. The last one gives the result. */
  async #run(sql: string, values?: unknown[]) {
    if (values) return this.#database.query(sql, values, sameAsPg);
    return (await this.#database.exec(sql, sameAsPg)).at(-1)!;
  }
}
