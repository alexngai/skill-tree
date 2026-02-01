/**
 * Storage adapters for skill persistence
 */

export { BaseStorageAdapter, MemoryStorageAdapter } from './base.js';
export { FilesystemStorageAdapter, type FilesystemStorageConfig } from './filesystem.js';
export { SQLiteStorageAdapter, type SQLiteStorageConfig } from './sqlite.js';

// Re-export types
export type { StorageAdapter, SkillFilter, StorageConfig } from '../types.js';
