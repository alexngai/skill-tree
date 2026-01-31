/**
 * Configuration management with Zod validation
 * Supports: environment variables, config files (skillindexer.config.ts/js/json)
 */

import { z } from 'zod';
import { config as loadEnv } from 'dotenv';
import { existsSync } from 'fs';
import { readFile } from 'fs/promises';
import { resolve, join } from 'path';
import { pathToFileURL } from 'url';

// Load environment variables
loadEnv();

/**
 * Environment configuration schema
 */
const envSchema = z.object({
  // Required (but can be provided via config file)
  GITHUB_TOKEN: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),

  // Optional with defaults
  SKILLINDEXER_DB_PATH: z.string().default('./data/skills.db'),
  SKILLINDEXER_CACHE_DIR: z.string().default('./data/cache'),
  SKILLINDEXER_LOG_LEVEL: z
    .enum(['debug', 'info', 'warn', 'error'])
    .default('info'),
  SKILLINDEXER_CLAUDE_MODEL: z.string().default('claude-sonnet-4-20250514'),
  SKILLINDEXER_CONFIG: z.string().optional(),
});

/**
 * Config file schema
 */
const configFileSchema = z.object({
  github: z.object({
    token: z.string().optional(),
  }).optional(),
  anthropic: z.object({
    apiKey: z.string().optional(),
    model: z.string().optional(),
  }).optional(),
  database: z.object({
    type: z.enum(['sqlite', 'postgresql']).optional(),
    path: z.string().optional(),
    postgres: z.object({
      host: z.string(),
      port: z.number(),
      database: z.string(),
      user: z.string(),
      password: z.string(),
      ssl: z.boolean().optional(),
    }).optional(),
  }).optional(),
  cache: z.object({
    enabled: z.boolean().optional(),
    directory: z.string().optional(),
    ttlSeconds: z.number().optional(),
  }).optional(),
  scraper: z.object({
    requestDelayMs: z.number().optional(),
    maxRetries: z.number().optional(),
    concurrency: z.number().optional(),
  }).optional(),
  indexer: z.object({
    batchSize: z.number().optional(),
    concurrency: z.number().optional(),
    minConfidence: z.number().optional(),
  }).optional(),
  logLevel: z.enum(['debug', 'info', 'warn', 'error']).optional(),
  sources: z.array(z.string()).optional(),
}).partial();

export type ConfigFile = z.infer<typeof configFileSchema>;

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
 * Config file names to search for (in order of priority)
 */
const CONFIG_FILE_NAMES = [
  'skillindexer.config.ts',
  'skillindexer.config.js',
  'skillindexer.config.mjs',
  'skillindexer.config.json',
  '.skillindexerrc.json',
];

/**
 * Find and load config file
 */
async function findConfigFile(cwd: string): Promise<ConfigFile | null> {
  for (const fileName of CONFIG_FILE_NAMES) {
    const filePath = join(cwd, fileName);
    if (existsSync(filePath)) {
      try {
        if (fileName.endsWith('.json')) {
          const content = await readFile(filePath, 'utf-8');
          const data = JSON.parse(content);
          return configFileSchema.parse(data);
        } else {
          // Dynamic import for .ts, .js, .mjs files
          const fileUrl = pathToFileURL(resolve(filePath)).href;
          const module = await import(fileUrl);
          const config = module.default || module;
          return configFileSchema.parse(config);
        }
      } catch (err) {
        throw new Error(`Failed to load config file ${filePath}: ${err}`);
      }
    }
  }
  return null;
}

/**
 * Load config file synchronously (for initial load)
 */
function loadConfigFileSync(cwd: string): ConfigFile | null {
  for (const fileName of CONFIG_FILE_NAMES) {
    const filePath = join(cwd, fileName);
    if (existsSync(filePath) && fileName.endsWith('.json')) {
      try {
        const { readFileSync } = require('fs');
        const content = readFileSync(filePath, 'utf-8');
        const data = JSON.parse(content);
        return configFileSchema.parse(data);
      } catch {
        // Ignore errors, will try other files
      }
    }
  }
  return null;
}

/**
 * Merge config file with defaults and environment
 */
function mergeConfig(env: z.infer<typeof envSchema>, fileConfig: ConfigFile | null): Config {
  const config: Config = {
    github: {
      token: fileConfig?.github?.token || env.GITHUB_TOKEN || '',
    },
    anthropic: {
      apiKey: fileConfig?.anthropic?.apiKey || env.ANTHROPIC_API_KEY || '',
      model: fileConfig?.anthropic?.model || env.SKILLINDEXER_CLAUDE_MODEL,
    },
    database: {
      type: fileConfig?.database?.type || 'sqlite',
      path: fileConfig?.database?.path || env.SKILLINDEXER_DB_PATH,
    },
    cache: {
      enabled: fileConfig?.cache?.enabled ?? true,
      directory: fileConfig?.cache?.directory || env.SKILLINDEXER_CACHE_DIR,
      ttlSeconds: fileConfig?.cache?.ttlSeconds ?? 86400, // 24 hours
    },
    scraper: {
      requestDelayMs: fileConfig?.scraper?.requestDelayMs ?? 100,
      maxRetries: fileConfig?.scraper?.maxRetries ?? 3,
      concurrency: fileConfig?.scraper?.concurrency ?? 5,
    },
    indexer: {
      batchSize: fileConfig?.indexer?.batchSize ?? 10,
      concurrency: fileConfig?.indexer?.concurrency ?? 3,
      minConfidence: fileConfig?.indexer?.minConfidence ?? 0.7,
    },
    logLevel: fileConfig?.logLevel || env.SKILLINDEXER_LOG_LEVEL,
    sources: fileConfig?.sources || DEFAULT_SOURCES,
  };

  // Validate required fields
  if (!config.github.token) {
    throw new Error('GitHub token is required. Set GITHUB_TOKEN env var or add to config file.');
  }
  if (!config.anthropic.apiKey) {
    throw new Error('Anthropic API key is required. Set ANTHROPIC_API_KEY env var or add to config file.');
  }

  return config;
}

/**
 * Load and validate configuration from environment and config file
 */
export function loadConfig(cwd?: string): Config {
  const env = envSchema.parse(process.env);
  const workingDir = cwd || process.cwd();

  // Try to load config file specified by env var or search for default names
  let fileConfig: ConfigFile | null = null;

  if (env.SKILLINDEXER_CONFIG) {
    const configPath = resolve(workingDir, env.SKILLINDEXER_CONFIG);
    if (existsSync(configPath)) {
      try {
        if (configPath.endsWith('.json')) {
          const { readFileSync } = require('fs');
          const content = readFileSync(configPath, 'utf-8');
          fileConfig = configFileSchema.parse(JSON.parse(content));
        }
      } catch (err) {
        throw new Error(`Failed to load config file ${configPath}: ${err}`);
      }
    }
  } else {
    fileConfig = loadConfigFileSync(workingDir);
  }

  return mergeConfig(env, fileConfig);
}

/**
 * Load configuration asynchronously (supports .ts/.js config files)
 */
export async function loadConfigAsync(cwd?: string): Promise<Config> {
  const env = envSchema.parse(process.env);
  const workingDir = cwd || process.cwd();

  // Try to load config file
  let fileConfig: ConfigFile | null = null;

  if (env.SKILLINDEXER_CONFIG) {
    const configPath = resolve(workingDir, env.SKILLINDEXER_CONFIG);
    if (existsSync(configPath)) {
      try {
        if (configPath.endsWith('.json')) {
          const content = await readFile(configPath, 'utf-8');
          fileConfig = configFileSchema.parse(JSON.parse(content));
        } else {
          const fileUrl = pathToFileURL(configPath).href;
          const module = await import(fileUrl);
          fileConfig = configFileSchema.parse(module.default || module);
        }
      } catch (err) {
        throw new Error(`Failed to load config file ${configPath}: ${err}`);
      }
    }
  } else {
    fileConfig = await findConfigFile(workingDir);
  }

  return mergeConfig(env, fileConfig);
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
