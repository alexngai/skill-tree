/**
 * AGENTS.md Integration Module
 */

export {
  type SkillFormat,
  type AgentsGeneratorConfig,
  type SkillSelector,
  type ParsedAgentSkill,
  type ParsedAgentsFile,
  type SyncResult,
  DEFAULT_AGENTS_CONFIG,
} from './types.js';

export {
  AgentsGenerator,
  createAgentsGenerator,
} from './generator.js';

export {
  AgentsParser,
  createAgentsParser,
} from './parser.js';

export {
  AgentsSync,
  createAgentsSync,
  generateAgentsMd,
  writeAgentsMd,
  importFromAgentsMd,
  type SyncOptions,
} from './sync.js';
