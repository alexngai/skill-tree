/**
 * Main scraper service - coordinates discovery and parsing
 */

import { GitHubClient } from './github.js';
import { SkillDiscovery } from './discovery.js';
import {
  parseSkillMd,
  parseSkillJson,
  parseMetaJson,
  getSkillFileType,
  extractAuthorFromPath,
} from './parser.js';
import { logger } from '../utils/logger.js';
import type {
  DatabaseAdapter,
  RawSkill,
  SkillSource,
  DiscoveredSkill,
  ScrapeState,
  ScraperConfig,
} from '../types/index.js';

export interface ScrapeResult {
  discovered: number;
  scraped: number;
  skipped: number;
  failed: number;
  errors: string[];
}

export class ScraperService {
  private github: GitHubClient;
  private discovery: SkillDiscovery;

  constructor(
    private readonly db: DatabaseAdapter,
    private readonly config: ScraperConfig
  ) {
    this.github = new GitHubClient(config);
    this.discovery = new SkillDiscovery(this.github);
  }

  async init(): Promise<void> {
    await this.github.init();
  }

  /**
   * Scrape skills from a source
   */
  async scrape(source: SkillSource): Promise<ScrapeResult> {
    const result: ScrapeResult = {
      discovered: 0,
      scraped: 0,
      skipped: 0,
      failed: 0,
      errors: [],
    };

    // Update scrape state
    await this.db.upsertScrapeState({
      sourceUrl: source.url,
      status: 'in_progress',
      skillCount: 0,
    });

    try {
      // Discover skills
      for await (const discovered of this.discovery.discover(source)) {
        result.discovered++;

        try {
          // Check if skill already exists
          const slug = this.generateSlug(discovered);
          if (await this.db.skillExists(slug)) {
            logger.debug(`Skipping existing skill: ${slug}`);
            result.skipped++;
            continue;
          }

          // Fetch and parse skill
          const skill = await this.fetchSkill(discovered);
          if (skill) {
            await this.db.insertSkill(skill);
            result.scraped++;
            logger.info(`Scraped: ${skill.name} (${skill.slug})`);
          }
        } catch (err) {
          result.failed++;
          const errorMsg = `Failed to scrape ${discovered.path}: ${err}`;
          result.errors.push(errorMsg);
          logger.error(errorMsg);
        }
      }

      // Update scrape state
      await this.db.upsertScrapeState({
        sourceUrl: source.url,
        status: 'completed',
        skillCount: result.scraped,
        lastScrapedAt: new Date(),
      });
    } catch (err) {
      await this.db.upsertScrapeState({
        sourceUrl: source.url,
        status: 'failed',
        skillCount: result.scraped,
        error: String(err),
      });
      throw err;
    }

    return result;
  }

  /**
   * Scrape skills from multiple sources
   */
  async scrapeAll(sources: SkillSource[]): Promise<Map<string, ScrapeResult>> {
    const results = new Map<string, ScrapeResult>();

    for (const source of sources) {
      try {
        const result = await this.scrape(source);
        results.set(source.url, result);
      } catch (err) {
        logger.error(`Failed to scrape ${source.url}: ${err}`);
        results.set(source.url, {
          discovered: 0,
          scraped: 0,
          skipped: 0,
          failed: 1,
          errors: [String(err)],
        });
      }
    }

    return results;
  }

  /**
   * Scrape a single skill by URL
   */
  async scrapeOne(url: string): Promise<RawSkill | null> {
    const source: SkillSource = {
      type: 'direct',
      url,
    };

    for await (const discovered of this.discovery.discover(source)) {
      return await this.fetchSkill(discovered);
    }

    return null;
  }

  /**
   * Fetch and parse a discovered skill
   */
  private async fetchSkill(discovered: DiscoveredSkill): Promise<RawSkill> {
    const [owner, name] = discovered.repo.split('/');
    if (!owner || !name) {
      throw new Error(`Invalid repo format: ${discovered.repo}`);
    }

    const fileType = getSkillFileType(discovered.path);
    if (!fileType) {
      throw new Error(`Unknown skill file type: ${discovered.path}`);
    }

    // Fetch skill file content
    const content = await this.github.getRawContent(owner, name, discovered.path);

    // Fetch _meta.json if available
    let meta;
    if (discovered.hasMetaJson) {
      try {
        const metaPath = discovered.path.replace(/SKILL\.(md|json)$/i, '_meta.json');
        const metaContent = await this.github.getRawContent(owner, name, metaPath);
        meta = parseMetaJson(metaContent);
      } catch (err) {
        logger.warn(`Failed to fetch _meta.json for ${discovered.path}: ${err}`);
      }
    }

    const author = meta?.owner || extractAuthorFromPath(discovered.path);
    const sourceUrl = `https://github.com/${discovered.repo}/blob/main/${discovered.path}`;

    // Parse based on file type
    if (fileType === 'md') {
      return parseSkillMd(content, {
        sourceRepo: discovered.repo,
        sourcePath: discovered.path,
        sourceUrl,
        author,
        meta,
      });
    } else {
      return parseSkillJson(content, {
        sourceRepo: discovered.repo,
        sourcePath: discovered.path,
        sourceUrl,
        author,
      });
    }
  }

  /**
   * Generate a temporary slug for duplicate checking
   */
  private generateSlug(discovered: DiscoveredSkill): string {
    // Use path-based slug until we can parse the actual content
    const parts = discovered.path.split('/');
    return parts
      .filter((p) => p.toLowerCase() !== 'skill.md' && p.toLowerCase() !== 'skill.json')
      .join('-')
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, '');
  }
}
