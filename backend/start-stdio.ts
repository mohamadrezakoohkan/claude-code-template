// Starts the shop for a program that talks to it over stdin and stdout, such as the Claude app, which runs this file
// itself. "Add the shop to the Claude app" in PRODUCT_RULES.md says how to set that up.
// It does not start the database. While the database is away every call fails, and once it is back they work again.

import { setTimeout as sleep } from 'node:timers/promises';
import { connectToDatabase, localDatabase } from '../database/connection.ts';
import { addSampleProducts } from '../database/sample-products.ts';
import { applyTableDefinitions } from '../database/tables.ts';
import { startStdioConnector } from './connector/stdio.ts';

const db = connectToDatabase(process.argv[2] ?? localDatabase.database); // the tests give the name of their own database

/** Keeps trying until the database is there, so that the Claude app does not need a restart after it starts. */
async function prepareDatabase(): Promise<void> {
  let lastProblem: string | undefined;
  while (!db.ending) {
    try {
      await applyTableDefinitions(db);
      await addSampleProducts(db);
      console.error('The shop is open.');
      return;
    } catch (error) {
      const problem = String(error);
      if (problem !== lastProblem && !db.ending) {
        console.error(
          `The shop cannot use its database: ${problem}\n` +
            'If the database is not running, run "colima start" and then "npm run dev" in the project folder. ' +
            'The shop keeps trying, so the Claude app does not need a restart.',
        );
      }
      lastProblem = problem;
    }
    await sleep(2000, undefined, { ref: false }); // ref: false lets the process end while it waits
  }
}

startStdioConnector(db);
// The program that started the shop closes stdin when it is done. Without open connections, this process then ends.
process.stdin.on('end', () => db.end());
prepareDatabase();
