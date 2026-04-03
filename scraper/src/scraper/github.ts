/**
 * GitHub API client for skill discovery
 */

import { request } from 'undici';
import { v4 as uuid } from 'uuid';
import { FileCache } from '../utils/cache.js';
import { withRetry, isRetryableHttpError, sleep } from '../utils/retry.js';
import { logger } from '../utils/logger.js';
import type {
  RepoInfo,
  TreeEntry,
  RateLimitInfo,
  ScraperConfig,
} from '../types/index.js';

const GITHUB_API = 'https://api.github.com';

export class GitHubClient {
  private cache: FileCache;
  private rateLimitRemaining = 5000;
  private rateLimitReset = 0;
  private lastRequestTime = 0;

  constructor(private readonly config: ScraperConfig) {
    this.cache = new FileCache({
      directory: config.cacheDir,
      ttlSeconds: config.cacheTtlSeconds,
      enabled: config.cacheEnabled,
    });
  }

  async init(): Promise<void> {
    await this.cache.init();
  }

  /**
   * Make authenticated GitHub API request
   */
  private async request<T>(
    path: string,
    options: { useCache?: boolean } = {}
  ): Promise<T> {
    const url = path.startsWith('http') ? path : `${GITHUB_API}${path}`;
    const cacheKey = `github:${url}`;

    // Check cache first
    if (options.useCache !== false) {
      const cached = await this.cache.get<T>(cacheKey);
      if (cached) {
        logger.debug(`Cache hit: ${url}`);
        return cached;
      }
    }

    // Rate limit check
    if (this.rateLimitRemaining < 10) {
      const waitTime = (this.rateLimitReset * 1000) - Date.now();
      if (waitTime > 0) {
        logger.warn(`Rate limit low, waiting ${Math.ceil(waitTime / 1000)}s`);
        await sleep(waitTime + 1000);
      }
    }

    // Request delay
    const timeSinceLastRequest = Date.now() - this.lastRequestTime;
    if (timeSinceLastRequest < this.config.requestDelayMs) {
      await sleep(this.config.requestDelayMs - timeSinceLastRequest);
    }

    // Make request with retry
    const response = await withRetry(
      async () => {
        this.lastRequestTime = Date.now();

        const headers: Record<string, string> = {
            Accept: 'application/vnd.github.v3+json',
            'User-Agent': 'skill-indexer',
        };
        if (this.config.githubToken) {
            headers['Authorization'] = `Bearer ${this.config.githubToken}`;
        }
        const res = await request(url, { headers });

        // Update rate limit info
        const remaining = res.headers['x-ratelimit-remaining'];
        const reset = res.headers['x-ratelimit-reset'];
        if (remaining) this.rateLimitRemaining = parseInt(String(remaining), 10);
        if (reset) this.rateLimitReset = parseInt(String(reset), 10);

        if (res.statusCode === 404) {
          throw new Error(`Not found: ${url}`);
        }

        if (res.statusCode === 403 && this.rateLimitRemaining === 0) {
          throw new Error('GitHub rate limit exceeded');
        }

        if (res.statusCode >= 400) {
          const body = await res.body.text();
          throw new Error(`GitHub API error ${res.statusCode}: ${body}`);
        }

        return res.body.json() as Promise<T>;
      },
      {
        maxRetries: this.config.maxRetries,
        shouldRetry: isRetryableHttpError,
      }
    );

    // Cache response
    await this.cache.set(cacheKey, response);

    return response;
  }

  /**
   * Get repository information
   */
  async getRepo(owner: string, name: string): Promise<RepoInfo> {
    const data = await this.request<{
      full_name: string;
      default_branch: string;
      description: string | null;
      html_url: string;
    }>(`/repos/${owner}/${name}`);

    return {
      owner,
      name,
      fullName: data.full_name,
      defaultBranch: data.default_branch,
      description: data.description ?? undefined,
      url: data.html_url,
    };
  }

  /**
   * Get repository file tree
   */
  async getTree(
    owner: string,
    name: string,
    sha: string = 'HEAD',
    recursive = true
  ): Promise<TreeEntry[]> {
    const data = await this.request<{
      tree: Array<{
        path: string;
        type: 'blob' | 'tree';
        sha: string;
        size?: number;
        url: string;
      }>;
      truncated: boolean;
    }>(`/repos/${owner}/${name}/git/trees/${sha}${recursive ? '?recursive=1' : ''}`);

    if (data.truncated) {
      logger.warn(`Tree for ${owner}/${name} was truncated`);
    }

    return data.tree.map((entry) => ({
      path: entry.path,
      type: entry.type,
      sha: entry.sha,
      size: entry.size,
      url: entry.url,
    }));
  }

  /**
   * Get file content
   */
  async getFileContent(owner: string, name: string, path: string): Promise<string> {
    const data = await this.request<{
      content: string;
      encoding: string;
    }>(`/repos/${owner}/${name}/contents/${path}`);

    if (data.encoding === 'base64') {
      return Buffer.from(data.content, 'base64').toString('utf-8');
    }

    return data.content;
  }

  /**
   * Get raw file content (for large files)
   */
  async getRawContent(owner: string, name: string, path: string, ref = 'HEAD'): Promise<string> {
    const url = `https://raw.githubusercontent.com/${owner}/${name}/${ref}/${path}`;
    const cacheKey = `raw:${url}`;

    // Check cache
    const cached = await this.cache.get<string>(cacheKey);
    if (cached) return cached;

    const response = await withRetry(
      async () => {
        const res = await request(url, {
          headers: {
            'User-Agent': 'skill-indexer',
          },
        });

        if (res.statusCode === 404) {
          throw new Error(`File not found: ${path}`);
        }

        if (res.statusCode >= 400) {
          throw new Error(`Failed to fetch ${path}: ${res.statusCode}`);
        }

        return res.body.text();
      },
      {
        maxRetries: this.config.maxRetries,
        shouldRetry: isRetryableHttpError,
      }
    );

    await this.cache.set(cacheKey, response);
    return response;
  }

  /**
   * Get README content from a repository
   */
  async getReadme(owner: string, name: string): Promise<string> {
    try {
      return await this.getRawContent(owner, name, 'README.md');
    } catch {
      try {
        return await this.getRawContent(owner, name, 'readme.md');
      } catch {
        throw new Error(`No README found in ${owner}/${name}`);
      }
    }
  }

  /**
   * Get the latest commit SHA for a repository branch
   */
  async getLatestCommit(owner: string, name: string, branch = 'HEAD'): Promise<string> {
    const data = await this.request<{
      sha: string;
      commit: { message: string };
    }>(`/repos/${owner}/${name}/commits/${branch}`, { useCache: false });

    return data.sha;
  }

  /**
   * Get current rate limit status
   */
  async getRateLimit(): Promise<RateLimitInfo> {
    const data = await this.request<{
      resources: {
        core: { remaining: number; limit: number; reset: number };
      };
    }>('/rate_limit', { useCache: false });

    return {
      remaining: data.resources.core.remaining,
      limit: data.resources.core.limit,
      resetAt: data.resources.core.reset,
      resource: 'core',
    };
  }

  /**
   * Parse owner/name from GitHub URL
   */
  static parseRepoUrl(url: string): { owner: string; name: string } | null {
    const patterns = [
      /github\.com\/([^/]+)\/([^/]+?)(?:\.git)?(?:\/|$)/,
      /^([^/]+)\/([^/]+)$/,
    ];

    for (const pattern of patterns) {
      const match = url.match(pattern);
      if (match) {
        return { owner: match[1]!, name: match[2]! };
      }
    }

    return null;
  }
}
