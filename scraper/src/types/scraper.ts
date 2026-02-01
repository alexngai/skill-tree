/**
 * Scraper types - GitHub discovery and fetching
 */

/**
 * Source configuration for skill discovery
 */
export interface SkillSource {
  /** Source type */
  type: 'awesome-list' | 'repository' | 'direct';
  /** GitHub URL */
  url: string;
  /** Optional name/label */
  name?: string;
}

/**
 * Discovered skill location (before fetching content)
 */
export interface DiscoveredSkill {
  /** Repository owner/name */
  repo: string;
  /** Path to SKILL.md within repo */
  path: string;
  /** Full URL to skill */
  url: string;
  /** Whether _meta.json exists */
  hasMetaJson: boolean;
  /** Source this was discovered from */
  source: SkillSource;
}

/**
 * Scrape operation state
 */
export interface ScrapeState {
  id: string;
  /** Source URL being scraped */
  sourceUrl: string;
  /** Last successful scrape time */
  lastScrapedAt?: Date;
  /** Last commit SHA processed */
  lastCommitSha?: string;
  /** Number of skills found */
  skillCount: number;
  /** Current status */
  status: ScrapeStatus;
  /** Error message if failed */
  error?: string;
}

export type ScrapeStatus = 'pending' | 'in_progress' | 'completed' | 'failed';

/**
 * GitHub repository info
 */
export interface RepoInfo {
  owner: string;
  name: string;
  fullName: string;
  defaultBranch: string;
  description?: string;
  url: string;
}

/**
 * GitHub file tree entry
 */
export interface TreeEntry {
  path: string;
  type: 'blob' | 'tree';
  sha: string;
  size?: number;
  url: string;
}

/**
 * Parsed awesome-list entry
 */
export interface AwesomeListEntry {
  /** Display name */
  name: string;
  /** URL (repository or direct skill) */
  url: string;
  /** Description if available */
  description?: string;
  /** Category from list structure */
  category?: string;
}

/**
 * Rate limit information
 */
export interface RateLimitInfo {
  /** Remaining requests */
  remaining: number;
  /** Total limit */
  limit: number;
  /** Reset time (Unix timestamp) */
  resetAt: number;
  /** Resource type */
  resource: 'core' | 'search' | 'graphql';
}

/**
 * Cache entry
 */
export interface CacheEntry<T> {
  data: T;
  cachedAt: number;
  expiresAt: number;
  etag?: string;
}

/**
 * Scraper configuration
 */
export interface ScraperConfig {
  /** GitHub personal access token */
  githubToken: string;
  /** Enable response caching */
  cacheEnabled: boolean;
  /** Cache directory */
  cacheDir: string;
  /** Cache TTL in seconds */
  cacheTtlSeconds: number;
  /** Minimum delay between requests (ms) */
  requestDelayMs: number;
  /** Max retries on failure */
  maxRetries: number;
}
