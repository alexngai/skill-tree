/**
 * Configuration management with Zod validation
 */

import { z } from 'zod';
import { config as loadEnv } from 'dotenv';

// Load environment variables
loadEnv();

/**
 * Environment configuration schema
 */
const envSchema = z.object({
  // Required
  GITHUB_TOKEN: z.string().min(1, 'GitHub token is required'),
  ANTHROPIC_API_KEY: z.string().min(1, 'Anthropic API key is required'),

  // Optional with defaults
  SKILLINDEXER_DB_PATH: z.string().default('./data/skills.db'),
  SKILLINDEXER_CACHE_DIR: z.string().default('./data/cache'),
  SKILLINDEXER_LOG_LEVEL: z
    .enum(['debug', 'info', 'warn', 'error'])
    .default('info'),
  SKILLINDEXER_CLAUDE_MODEL: z.string().default('claude-sonnet-4-20250514'),
});

/**
 * Application configuration
 */
export interface Config {
  github: {
    token: string;
  };
  anthropic: {
    apiKey: string;
    model: string;
  };
  database: {
    type: 'sqlite' | 'postgresql';
    path: string;
  };
  cache: {
    enabled: boolean;
    directory: string;
    ttlSeconds: number;
  };
  scraper: {
    requestDelayMs: number;
    maxRetries: number;
    concurrency: number;
  };
  indexer: {
    batchSize: number;
    concurrency: number;
    minConfidence: number;
  };
  logLevel: 'debug' | 'info' | 'warn' | 'error';
  sources: string[];
}

/**
 * Default skill sources
 */
const DEFAULT_SOURCES = [
  'https://github.com/VoltAgent/awesome-agent-skills',
  'https://github.com/VoltAgent/awesome-openclaw-skills',
];

/**
 * Load and validate configuration from environment
 */
export function loadConfig(): Config {
  const env = envSchema.parse(process.env);

  return {
    github: {
      token: env.GITHUB_TOKEN,
    },
    anthropic: {
      apiKey: env.ANTHROPIC_API_KEY,
      model: env.SKILLINDEXER_CLAUDE_MODEL,
    },
    database: {
      type: 'sqlite',
      path: env.SKILLINDEXER_DB_PATH,
    },
    cache: {
      enabled: true,
      directory: env.SKILLINDEXER_CACHE_DIR,
      ttlSeconds: 86400, // 24 hours
    },
    scraper: {
      requestDelayMs: 100,
      maxRetries: 3,
      concurrency: 5,
    },
    indexer: {
      batchSize: 10,
      concurrency: 3,
      minConfidence: 0.7,
    },
    logLevel: env.SKILLINDEXER_LOG_LEVEL,
    sources: DEFAULT_SOURCES,
  };
}

/**
 * Get configuration (singleton)
 */
let _config: Config | null = null;

export function getConfig(): Config {
  if (!_config) {
    _config = loadConfig();
  }
  return _config;
}

/**
 * Reset configuration (for testing)
 */
export function resetConfig(): void {
  _config = null;
}
