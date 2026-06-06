/**
 * SkillNet importer — load skills from the SkillNet ecosystem into a SkillBank.
 *
 * SkillNet (https://github.com/zjunlp/SkillNet) is a public, hosted search index over
 * GitHub-hosted SKILL.md folders. Its REST API returns rows whose `skill_url` points at
 * a GitHub tree/blob path containing a `SKILL.md`. This module is a "hybrid" importer:
 *
 *   1. It queries the SkillNet search API (free, no key) to resolve a query → skill URLs.
 *   2. It fetches each skill's `SKILL.md` directly from GitHub raw (no key for public repos).
 *   3. It parses the OpenSkills frontmatter and converts to a skill-tree `Skill`.
 *
 * This avoids any dependency on the optional `scraper/` package and works entirely over
 * `fetch`, which is injectable for testing.
 */

import type { Skill, SkillStatus } from '../types.js';
import type { SkillBank } from '../skill-bank.js';
import { parseSkillMd } from '../import/skillmd.js';

/** Default public SkillNet search API base. */
export const DEFAULT_SKILLNET_API = 'http://api-skillnet.openkg.cn/v1';

/**
 * Minimal fetch surface so this module does not depend on DOM lib types.
 * The global `fetch` (Node 18+) satisfies this shape.
 */
export type FetchLike = (
  url: string,
  init?: { headers?: Record<string, string> },
) => Promise<{
  ok: boolean;
  status: number;
  statusText: string;
  text(): Promise<string>;
  json(): Promise<unknown>;
}>;

/**
 * A single result row from the SkillNet search API.
 * Mirrors the `data[]` entries documented in the SkillNet README.
 */
export interface SkillNetSearchResult {
  skillName: string;
  skillDescription?: string;
  author?: string;
  stars: number;
  skillUrl: string;
  category?: string;
  /** Optional 5-dimension quality scores, when present on the row. */
  evaluation?: Record<string, unknown>;
}

/**
 * Options for a SkillNet search query.
 */
export interface SkillNetSearchOptions {
  /** `keyword` (fuzzy) or `vector` (semantic). Defaults to keyword. */
  mode?: 'keyword' | 'vector';
  /** Category filter (Development, AIGC, Research, Science, etc.). */
  category?: string;
  /** Results per page (max 50). */
  limit?: number;
  /** Page number (keyword mode only). */
  page?: number;
  /** Minimum star count (keyword mode only). */
  minStars?: number;
  /** Sort order (keyword mode only). */
  sortBy?: 'stars' | 'recent';
  /** Similarity threshold 0.0–1.0 (vector mode only). */
  threshold?: number;
}

/**
 * Configuration for the SkillNet client.
 */
export interface SkillNetClientConfig {
  /** Search API base URL. Defaults to the public SkillNet endpoint. */
  apiBaseUrl?: string;
  /** GitHub token for raw fetches (private repos / higher rate limits). */
  githubToken?: string;
  /** Optional GitHub mirror prefix for restricted networks (e.g. `https://ghfast.top/`). */
  githubMirror?: string;
  /** Injectable fetch implementation (defaults to global `fetch`). */
  fetchImpl?: FetchLike;
}

/**
 * Result of converting one SkillNet skill into skill-tree format.
 */
export interface SkillNetConversionResult {
  skill: Skill;
  warnings: string[];
  /** The raw SKILL.md URL that was fetched. */
  rawUrl: string;
}

/**
 * Result of an import-by-search or import-by-url operation.
 */
export interface SkillNetImportResult {
  imported: number;
  failed: number;
  skills: Skill[];
  errors: string[];
}

const VALID_STATUSES: SkillStatus[] = ['draft', 'active', 'deprecated', 'experimental'];

/**
 * Convert a free-form string into a kebab-case skill id.
 */
function slugify(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'skillnet-skill';
}

/**
 * Parse a GitHub tree/blob URL into its components.
 * Returns null if the URL is not a recognizable GitHub repo URL.
 */
export function parseGitHubUrl(url: string): {
  owner: string;
  repo: string;
  ref: string;
  path: string;
} | null {
  const m = url.match(
    /github\.com\/([^/]+)\/([^/]+?)(?:\.git)?(?:\/(?:tree|blob)\/([^/]+)\/(.*))?$/,
  );
  if (!m) return null;
  const [, owner, repo, ref, path] = m;
  return {
    owner,
    repo,
    ref: ref || 'main',
    path: (path || '').replace(/\/$/, ''),
  };
}

/**
 * SkillNet client: search the index, fetch SKILL.md, and import into a SkillBank.
 */
export class SkillNetClient {
  private readonly apiBaseUrl: string;
  private readonly githubToken?: string;
  private readonly githubMirror?: string;
  private readonly fetchImpl: FetchLike;

  constructor(config: SkillNetClientConfig = {}) {
    this.apiBaseUrl = (config.apiBaseUrl || DEFAULT_SKILLNET_API).replace(/\/$/, '');
    this.githubToken = config.githubToken;
    this.githubMirror = config.githubMirror;

    const resolved =
      config.fetchImpl ||
      (globalThis as { fetch?: FetchLike }).fetch;
    if (!resolved) {
      throw new Error(
        'No fetch implementation available. Provide config.fetchImpl or run on Node 18+.',
      );
    }
    this.fetchImpl = resolved;
  }

  /**
   * Search the SkillNet index. Free and requires no API key.
   */
  async search(
    query: string,
    options: SkillNetSearchOptions = {},
  ): Promise<SkillNetSearchResult[]> {
    const params = new URLSearchParams({ q: query });
    if (options.mode) params.set('mode', options.mode);
    if (options.category) params.set('category', options.category);
    if (options.limit != null) params.set('limit', String(options.limit));
    if (options.page != null) params.set('page', String(options.page));
    if (options.minStars != null) params.set('min_stars', String(options.minStars));
    if (options.sortBy) params.set('sort_by', options.sortBy);
    if (options.threshold != null) params.set('threshold', String(options.threshold));

    const url = `${this.apiBaseUrl}/search?${params.toString()}`;
    const res = await this.fetchImpl(url);
    if (!res.ok) {
      throw new Error(`SkillNet search failed: ${res.status} ${res.statusText}`);
    }

    const body = (await res.json()) as {
      data?: Array<Record<string, unknown>>;
      success?: boolean;
    };

    const rows = Array.isArray(body.data) ? body.data : [];
    return rows.map((row) => ({
      skillName: String(row.skill_name ?? ''),
      skillDescription:
        row.skill_description != null ? String(row.skill_description) : undefined,
      author: row.author != null ? String(row.author) : undefined,
      stars: typeof row.stars === 'number' ? row.stars : Number(row.stars) || 0,
      skillUrl: String(row.skill_url ?? ''),
      category: row.category != null ? String(row.category) : undefined,
      evaluation:
        row.evaluation && typeof row.evaluation === 'object'
          ? (row.evaluation as Record<string, unknown>)
          : undefined,
    }));
  }

  /**
   * Convert a GitHub skill URL into the raw URL for its SKILL.md.
   * Applies the configured mirror prefix when set.
   */
  toRawSkillMdUrl(skillUrl: string): string {
    const parsed = parseGitHubUrl(skillUrl);
    if (!parsed) {
      throw new Error(`Not a recognizable GitHub skill URL: ${skillUrl}`);
    }
    const { owner, repo, ref, path } = parsed;

    // If the URL already points at a SKILL.md file, use its path directly;
    // otherwise treat the path as a skill folder and append SKILL.md.
    const filePath = /SKILL\.md$/i.test(path)
      ? path
      : path
        ? `${path}/SKILL.md`
        : 'SKILL.md';

    const raw = `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${filePath}`;
    return this.githubMirror
      ? `${this.githubMirror.replace(/\/$/, '')}/${raw}`
      : raw;
  }

  /**
   * Fetch the raw SKILL.md content for a skill URL.
   */
  async fetchSkillMd(skillUrl: string): Promise<{ content: string; rawUrl: string }> {
    const rawUrl = this.toRawSkillMdUrl(skillUrl);
    const headers: Record<string, string> = {};
    if (this.githubToken) {
      headers.Authorization = `Bearer ${this.githubToken}`;
    }
    const res = await this.fetchImpl(rawUrl, { headers });
    if (!res.ok) {
      throw new Error(
        `Failed to fetch SKILL.md (${res.status} ${res.statusText}): ${rawUrl}`,
      );
    }
    return { content: await res.text(), rawUrl };
  }

  /**
   * Convert a SkillNet search result + its SKILL.md content into a skill-tree Skill.
   */
  convertSkillNetSkill(
    result: SkillNetSearchResult,
    content: string,
    rawUrl: string,
  ): SkillNetConversionResult {
    const warnings: string[] = [];
    const parsed = parseSkillMd(content);

    if (!parsed.hasFrontmatter) {
      warnings.push('SKILL.md has no YAML frontmatter; using search metadata as fallback');
    }
    if (!parsed.body) {
      warnings.push('SKILL.md body is empty; instructions will be empty');
    }

    const gh = parseGitHubUrl(result.skillUrl);

    // Prefer the skill folder name for a stable id, then frontmatter name, then search name.
    const folderName = gh?.path ? gh.path.split('/').filter(Boolean).pop() : undefined;
    const id = slugify(folderName || parsed.name || result.skillName);

    // Build tags from frontmatter, category, and repo name.
    const tags = new Set<string>(parsed.tags);
    if (result.category) tags.add(result.category.toLowerCase());
    if (gh?.repo) tags.add(gh.repo);

    // Validate frontmatter status; SkillNet skills are curated/published → default active.
    const status: SkillStatus =
      parsed.status && VALID_STATUSES.includes(parsed.status as SkillStatus)
        ? (parsed.status as SkillStatus)
        : 'active';

    const now = new Date();
    const skill: Skill = {
      id,
      name: parsed.name || result.skillName || id,
      version: parsed.version || '1.0.0',
      description: parsed.description || result.skillDescription || '',
      instructions: parsed.body,
      author: parsed.author || result.author || 'skillnet',
      tags: Array.from(tags),
      createdAt: now,
      updatedAt: now,
      status,
      source: {
        type: 'imported',
        location: result.skillUrl,
        importedAt: now,
      },
      taxonomy: result.category ? { primaryPath: [result.category] } : undefined,
      externalSource: {
        url: result.skillUrl,
        repo: gh ? `${gh.owner}/${gh.repo}` : '',
        scrapedAt: now,
      },
    };

    return { skill, warnings, rawUrl };
  }

  /**
   * Import a single skill by its SkillNet/GitHub URL into a SkillBank.
   */
  async importSkill(
    skillUrl: string,
    bank: SkillBank,
    meta: Partial<SkillNetSearchResult> = {},
  ): Promise<SkillNetConversionResult> {
    const { content, rawUrl } = await this.fetchSkillMd(skillUrl);
    const result: SkillNetSearchResult = {
      skillName: meta.skillName || '',
      skillDescription: meta.skillDescription,
      author: meta.author,
      stars: meta.stars ?? 0,
      skillUrl,
      category: meta.category,
      evaluation: meta.evaluation,
    };
    const converted = this.convertSkillNetSkill(result, content, rawUrl);
    await bank.saveSkill(converted.skill);
    return converted;
  }

  /**
   * Search SkillNet and import the matching skills into a SkillBank.
   */
  async importFromSearch(
    query: string,
    bank: SkillBank,
    options: SkillNetSearchOptions & { limit?: number } = {},
  ): Promise<SkillNetImportResult> {
    const result: SkillNetImportResult = {
      imported: 0,
      failed: 0,
      skills: [],
      errors: [],
    };

    const results = await this.search(query, options);
    for (const row of results) {
      if (!row.skillUrl) {
        result.failed++;
        result.errors.push(`Skipped "${row.skillName}": no skill_url`);
        continue;
      }
      try {
        const converted = await this.importSkill(row.skillUrl, bank, row);
        result.imported++;
        result.skills.push(converted.skill);
      } catch (err) {
        result.failed++;
        result.errors.push(
          `Failed to import ${row.skillUrl}: ${(err as Error).message}`,
        );
      }
    }

    return result;
  }
}

/**
 * Create a SkillNet client.
 */
export function createSkillNetClient(
  config: SkillNetClientConfig = {},
): SkillNetClient {
  return new SkillNetClient(config);
}
