/**
 * File-based cache for HTTP responses
 */

import { mkdir, readFile, writeFile, stat, unlink } from 'fs/promises';
import { join } from 'path';
import { createHash } from 'crypto';
import type { CacheEntry } from '../types/index.js';

export interface CacheConfig {
  directory: string;
  ttlSeconds: number;
  enabled: boolean;
}

export class FileCache {
  constructor(private readonly config: CacheConfig) {}

  /**
   * Initialize cache directory
   */
  async init(): Promise<void> {
    if (this.config.enabled) {
      await mkdir(this.config.directory, { recursive: true });
    }
  }

  /**
   * Generate cache key from URL
   */
  private getCacheKey(key: string): string {
    const hash = createHash('sha256').update(key).digest('hex');
    return hash.substring(0, 16);
  }

  /**
   * Get cache file path
   */
  private getCachePath(key: string): string {
    const cacheKey = this.getCacheKey(key);
    return join(this.config.directory, `${cacheKey}.json`);
  }

  /**
   * Get cached value
   */
  async get<T>(key: string): Promise<T | null> {
    if (!this.config.enabled) return null;

    try {
      const path = this.getCachePath(key);
      const data = await readFile(path, 'utf-8');
      const entry: CacheEntry<T> = JSON.parse(data);

      // Check expiration
      if (Date.now() > entry.expiresAt) {
        await this.delete(key);
        return null;
      }

      return entry.data;
    } catch {
      return null;
    }
  }

  /**
   * Set cached value
   */
  async set<T>(key: string, data: T, etag?: string): Promise<void> {
    if (!this.config.enabled) return;

    const entry: CacheEntry<T> = {
      data,
      cachedAt: Date.now(),
      expiresAt: Date.now() + this.config.ttlSeconds * 1000,
      etag,
    };

    const path = this.getCachePath(key);
    await writeFile(path, JSON.stringify(entry), 'utf-8');
  }

  /**
   * Delete cached value
   */
  async delete(key: string): Promise<void> {
    if (!this.config.enabled) return;

    try {
      const path = this.getCachePath(key);
      await unlink(path);
    } catch {
      // Ignore errors if file doesn't exist
    }
  }

  /**
   * Check if cache entry exists and is valid
   */
  async has(key: string): Promise<boolean> {
    if (!this.config.enabled) return false;

    try {
      const path = this.getCachePath(key);
      const stats = await stat(path);
      const data = await readFile(path, 'utf-8');
      const entry: CacheEntry<unknown> = JSON.parse(data);

      return Date.now() <= entry.expiresAt;
    } catch {
      return false;
    }
  }

  /**
   * Get ETag for cache entry
   */
  async getEtag(key: string): Promise<string | null> {
    if (!this.config.enabled) return null;

    try {
      const path = this.getCachePath(key);
      const data = await readFile(path, 'utf-8');
      const entry: CacheEntry<unknown> = JSON.parse(data);
      return entry.etag ?? null;
    } catch {
      return null;
    }
  }
}
