/**
 * Configuration Types
 * Unified configuration schema for skill-tree and indexer settings
 */

/**
 * Storage configuration
 */
export interface StorageConfig {
  /** Storage type */
  type: 'sqlite' | 'filesystem' | 'memory';
  /** Path to storage (for sqlite and filesystem) */
  path: string;
}

/**
 * Indexer configuration
 */
export interface IndexerConfig {
  /** GitHub personal access token */
  github_token?: string;
  /** Anthropic API key for classification */
  anthropic_key?: string;
  /** Default sources to scrape */
  sources: string[];
  /** Batch size for processing */
  batch_size: number;
  /** Minimum confidence threshold for classification */
  min_confidence: number;
}

/**
 * Matching configuration
 */
export interface MatchingConfig {
  /** Embedding model to use */
  embedding_model: string;
  /** Similarity threshold for matching */
  similarity_threshold: number;
}

/**
 * Sync configuration
 */
export interface SyncConfig {
  /** Enable automatic sync checks */
  auto_check: boolean;
  /** Sync check interval in hours */
  check_interval_hours: number;
  /** Default conflict resolution strategy */
  conflict_resolution: 'local' | 'remote' | 'prompt';
}

/**
 * CLI configuration
 */
export interface CLIConfig {
  /** Default output format */
  output_format: 'table' | 'json' | 'yaml';
  /** Enable colored output */
  color: boolean;
  /** Quiet mode (minimal output) */
  quiet: boolean;
}

/**
 * Complete skill-tree configuration
 */
export interface SkillTreeConfig {
  /** Storage settings */
  storage: StorageConfig;
  /** Indexer settings */
  indexer: IndexerConfig;
  /** Matching settings */
  matching: MatchingConfig;
  /** Sync settings */
  sync: SyncConfig;
  /** CLI settings */
  cli: CLIConfig;
}

/**
 * Partial configuration for overrides
 */
export type PartialSkillTreeConfig = {
  storage?: Partial<StorageConfig>;
  indexer?: Partial<IndexerConfig>;
  matching?: Partial<MatchingConfig>;
  sync?: Partial<SyncConfig>;
  cli?: Partial<CLIConfig>;
};

/**
 * Default configuration values
 */
export const DEFAULT_CONFIG: SkillTreeConfig = {
  storage: {
    type: 'sqlite',
    path: '~/.skill-tree/skills.db',
  },
  indexer: {
    sources: [],
    batch_size: 10,
    min_confidence: 0.7,
  },
  matching: {
    embedding_model: 'text-embedding-3-small',
    similarity_threshold: 0.8,
  },
  sync: {
    auto_check: false,
    check_interval_hours: 24,
    conflict_resolution: 'prompt',
  },
  cli: {
    output_format: 'table',
    color: true,
    quiet: false,
  },
};
