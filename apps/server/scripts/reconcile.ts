/** Offline only. Pass an explicit database target. Dry runs do not run migrations. */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { connectDb } from '../src/db/db';
import { loadEconomyConfig, validateEconomy, type EconomyConfig } from '../src/economy/config';
import { reconcilePlayer } from '../src/economy/reconcile';

const { values } = parseArgs({ options: { pglite: { type: 'string' }, postgres: { type: 'boolean' }, apply: { type: 'boolean' } } });
if (!!values.pglite === !!values.postgres || (values.postgres && !process.env.DATABASE_URL)) {
  throw new Error('Choose --pglite <offline database directory> or --postgres with DATABASE_URL');
}
if (values.pglite && !existsSync(join(values.pglite, 'PG_VERSION'))) throw new Error('Expected an existing offline PGlite directory');
const db = connectDb(values.postgres ? { databaseUrl: process.env.DATABASE_URL } : { dataDir: values.pglite });
try {
  const economy = loadEconomyConfig();
  const [override] = await db.query<{ value: EconomyConfig }>("SELECT value FROM settings WHERE key = 'economy'");
  if (override) {
    if (validateEconomy(override.value).length) throw new Error('Invalid economy settings');
    Object.assign(economy, override.value);
  }
  const players = await db.query<{ id: string }>('SELECT id FROM players ORDER BY id');
  for (const { id } of players) {
    const report = await reconcilePlayer(db, id, economy, values.apply);
    console.log(JSON.stringify({ playerId: id, mode: values.apply ? 'apply' : 'audit', ...report }));
  }
} finally {
  await db.close();
}
