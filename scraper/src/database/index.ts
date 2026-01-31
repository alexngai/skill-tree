/**
 * Database exports
 */

export * from './schema.js';
export { SQLiteAdapter } from './sqlite.js';

import { SQLiteAdapter } from './sqlite.js';
import type { DatabaseAdapter, DatabaseConfig } from '../types/index.js';

/**
 * Create a database adapter based on configuration
 */
export function createDatabase(config: DatabaseConfig): DatabaseAdapter {
  switch (config.type) {
    case 'sqlite':
      return new SQLiteAdapter(config.url);
    case 'postgresql':
      throw new Error('PostgreSQL adapter not yet implemented');
    default:
      throw new Error(`Unknown database type: ${config.type}`);
  }
}
