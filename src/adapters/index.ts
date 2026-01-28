/**
 * Session adapters for parsing different agent trajectory formats
 */

export { BaseSessionAdapter, AdapterRegistry, adapterRegistry } from './base.js';
export { ClaudeCodeAdapter, claudeCodeAdapter } from './claude-code.js';

// Re-export types
export type { SessionAdapter } from '../types.js';
