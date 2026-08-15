/**
 * Database migration script
 */

import { config } from 'dotenv';
import { SQLiteAdapter } from './sqlite.js';
import { mkdir } from 'fs/promises';
import { dirname } from 'path';

config();

async function main() {
  const dbPath = process.env['SKILLINDEXER_DB_PATH'] || './data/skills.db';

  // Ensure data directory exists
  await mkdir(dirname(dbPath), { recursive: true });

  console.log(`Migrating database at ${dbPath}...`);

  const db = new SQLiteAdapter(dbPath);
  await db.connect();
  await db.migrate();
  await db.disconnect();

  console.log('Migration complete!');
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
