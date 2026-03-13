/**
 * Configuration Module
 * Unified configuration for skill-tree and indexer settings
 */

export {
  SkillTreeConfig,
  PartialSkillTreeConfig,
  StorageConfig,
  IndexerConfig,
  MatchingConfig,
  SyncConfig,
  CLIConfig,
  MaterializationFileConfig,
  DEFAULT_CONFIG,
} from './types.js';

export {
  ConfigLoader,
  loadConfig,
  getConfigLoader,
  resetConfig,
  getConfigDir,
  getConfigPath,
  expandPath,
  substituteEnvVars,
  loadConfigFromFile,
  loadConfigFromEnv,
  parseSimpleYaml,
} from './loader.js';
