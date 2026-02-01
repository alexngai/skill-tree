/**
 * Database exports
 */

export * from './schema.js';
export { SQLiteAdapter } from './sqlite.js';
export { PostgresAdapter, type PostgresConfig } from './postgres.js';

import { SQLiteAdapter } from './sqlite.js';
import { PostgresAdapter } from './postgres.js';
import type { DatabaseAdapter, DatabaseConfig } from '../types/index.js';

/**
 * Create a database adapter based on configuration
 */
export function createDatabase(config: DatabaseConfig): DatabaseAdapter {
  switch (config.type) {
    case 'sqlite':
      return new SQLiteAdapter(config.path);
    case 'postgresql':
      if (!config.postgres) {
        throw new Error('PostgreSQL configuration required');
      }
      return new PostgresAdapter(config.postgres);
    default:
      throw new Error(`Unknown database type: ${config.type}`);
  }
}
