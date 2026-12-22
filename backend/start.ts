// Starts the shop on this computer. The database container must already be running.

import { connectToDatabase, localDatabase } from '../database/connection.ts';
import { addSampleProducts } from '../database/sample-products.ts';
import { applyTableDefinitions } from '../database/tables.ts';
import { startConnector } from './connector/http.ts';

const port = 4870;

const db = connectToDatabase(localDatabase.database);
await applyTableDefinitions(db);
await addSampleProducts(db);

const connector = await startConnector(db, port).catch((error) => {
  if (error.code !== 'EADDRINUSE') throw error;
  console.error(`Port ${port} is already in use: the shop may already be running.`);
  process.exit(1);
});
console.log(`The shop is open. Connect an MCP client to ${connector.mcpUrl}`);
