/**
 * Configuration Types
 * Unified configuration schema for skill-tree and indexer settings
 */

/**
 * Storage configuration
 */
export interface StorageConfig {
  /** Path to .skilltree directory */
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
 * Materialization configuration (config file schema)
 * Controls how skills are materialized to agent-discoverable locations.
 */
export interface MaterializationFileConfig {
  /** Enable automatic materialization on skill changes (default: false) */
  enabled: boolean;
  /** Materialization mode: 'symlink' creates symlinks, 'copy' copies directories */
  mode: 'symlink' | 'copy';
  /** Directories to symlink/copy skill dirs into (e.g. ['.claude/skills', '.agent/skills']) */
  symlink_paths: string[];
  /** Path to write AGENTS.md (e.g. './AGENTS.md'). Empty string means disabled */
  agents_md_path: string;
  /** Format for AGENTS.md generation */
  agents_md_format: 'xml' | 'markdown' | 'json';
  /** Debounce interval in ms for batch updates */
  debounce_ms: number;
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
  /** Materialization settings */
  materialization: MaterializationFileConfig;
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
  materialization?: Partial<MaterializationFileConfig>;
};

/**
 * Default configuration values
 */
export const DEFAULT_CONFIG: SkillTreeConfig = {
  storage: {
    path: '~/.skill-tree',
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
  materialization: {
    enabled: false,
    mode: 'symlink',
    symlink_paths: [],
    agents_md_path: '',
    agents_md_format: 'xml',
    debounce_ms: 500,
  },
};
