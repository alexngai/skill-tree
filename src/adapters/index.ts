/**
 * Session adapters for parsing different agent trajectory formats
 */

export { BaseSessionAdapter, AdapterRegistry, adapterRegistry } from './base.js';
export { ClaudeCodeAdapter, claudeCodeAdapter } from './claude-code.js';
export { OpenAIAdapter, openAIAdapter } from './openai.js';
export { AnthropicAdapter, anthropicAdapter } from './anthropic.js';
export {
  GenericAdapter,
  genericAdapter,
  createGenericAdapter,
  type GenericAdapterConfig,
} from './generic.js';

// Re-export types
export type { SessionAdapter } from '../types.js';

// Register all adapters with the global registry
import { adapterRegistry } from './base.js';
import { claudeCodeAdapter } from './claude-code.js';
import { openAIAdapter } from './openai.js';
import { anthropicAdapter } from './anthropic.js';
import { genericAdapter } from './generic.js';

// Note: Order matters - more specific adapters should be registered first
// so they get priority in auto-detection
adapterRegistry.register(claudeCodeAdapter);
adapterRegistry.register(openAIAdapter);
adapterRegistry.register(anthropicAdapter);
adapterRegistry.register(genericAdapter);
