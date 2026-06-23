/**
 * Storage adapters for skill persistence
 */

export { BaseStorageAdapter, MemoryStorageAdapter } from './base.js';
export { FilesystemStorageAdapter, type FilesystemStorageConfig } from './filesystem.js';
export { SQLiteStorageAdapter, type SQLiteStorageConfig } from './sqlite.js';
export { NodeSqliteStorageAdapter } from './node-sqlite.js';
export type {
  SqliteDatabase,
  SqliteStatement,
  SqliteRunResult,
} from './sqlite-driver.js';
export { CachedStorageAdapter, type CachedStorageConfig } from './cached.js';
export {
  migrateStorage,
  type MigrationOptions,
  type MigrationResult,
  type MigrationProgressItem,
} from './migration.js';

// Re-export types
export type { StorageAdapter, SkillFilter, StorageConfig } from '../types.js';
