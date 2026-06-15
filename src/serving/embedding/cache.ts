/**
 * Content-keyed caching wrapper for any {@link EmbeddingProvider}.
 *
 * Skill texts are stable across tasks, so without caching every
 * `setLoadoutForTask` would re-embed the entire library. This wrapper
 * memoizes embeddings by text content: skills are embedded once (a one-time
 * warmup), and subsequent task scoring only sends the new query to the
 * backend. De-duplicates within a single batch as well.
 *
 * @packageDocumentation
 */

import type { EmbeddingProvider } from '../types.js';

export interface CachingEmbeddingConfig {
  /**
   * Maximum number of cached vectors. When exceeded, oldest entries are
   * evicted (insertion-order). Default: 50000 (effectively unbounded for
   * typical libraries). Set to 0 to disable the bound.
   */
  maxEntries?: number;
}

/**
 * Wraps an EmbeddingProvider with an in-memory, content-keyed LRU-ish cache.
 */
export class CachingEmbeddingProvider implements EmbeddingProvider {
  private cache = new Map<string, number[]>();
  private maxEntries: number;

  constructor(
    private inner: EmbeddingProvider,
    config: CachingEmbeddingConfig = {},
  ) {
    this.maxEntries = config.maxEntries ?? 50000;
  }

  async embed(texts: string[]): Promise<number[][]> {
    // Collect the distinct texts we haven't embedded yet.
    const needed: string[] = [];
    const seen = new Set<string>();
    for (const t of texts) {
      if (!this.cache.has(t) && !seen.has(t)) {
        seen.add(t);
        needed.push(t);
      }
    }

    if (needed.length > 0) {
      const fresh = await this.inner.embed(needed);
      needed.forEach((t, i) => this.set(t, fresh[i]));
    }

    return texts.map(t => this.cache.get(t)!);
  }

  private set(text: string, vector: number[]): void {
    // Refresh insertion order on overwrite so the bound behaves LRU-ish.
    if (this.cache.has(text)) this.cache.delete(text);
    this.cache.set(text, vector);
    if (this.maxEntries > 0 && this.cache.size > this.maxEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
  }

  /** Number of cached vectors (useful for tests/diagnostics). */
  get size(): number {
    return this.cache.size;
  }

  /** Drop all cached vectors. */
  clear(): void {
    this.cache.clear();
  }
}
