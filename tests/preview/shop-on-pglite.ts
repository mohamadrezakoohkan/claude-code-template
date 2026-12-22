import type { PGlite } from '@electric-sql/pglite';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import type { Pool as PgPool } from 'pg';
import { createShopTools } from '../../backend/connector/tools.ts';
import { normalSecondsUntilReady } from '../../backend/delivery/parcels.ts';
import type { Clock } from '../../backend/delivery/shop-time.ts';
import { addSampleProducts } from '../../database/sample-products.ts';
import { applyTableDefinitions } from '../../database/tables.ts';
import { Pool } from './pg-stand-in.ts';

/** Opens the real shop on PGlite, without any server, and connects a client to its tools. */
export async function openShopOnPglite(
  database: PGlite,
  secondsUntilReady = normalSecondsUntilReady,
  now: Clock = () => new Date(),
) {
  const db = new Pool(database) as unknown as PgPool; // it has only what the shop uses
  await applyTableDefinitions(db);
  await addSampleProducts(db);

  const shopUrl = undefined; // nothing here can answer a download link, so orders show none
  const client = new Client({ name: 'preview', version: '1.0.0' });
  const [clientSide, shopSide] = InMemoryTransport.createLinkedPair();
  await createShopTools(db, shopUrl, secondsUntilReady, now).connect(shopSide);
  await client.connect(clientSide);
  return { db, client };
}
