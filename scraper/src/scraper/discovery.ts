/**
 * Skill discovery from awesome-lists and repositories
 */

import { GitHubClient } from './github.js';
import { getSkillFileType, extractAuthorFromPath } from './parser.js';
import { logger } from '../utils/logger.js';
import type {
  SkillSource,
  DiscoveredSkill,
  AwesomeListEntry,
  TreeEntry,
} from '../types/index.js';

export class SkillDiscovery {
  constructor(private readonly github: GitHubClient) {}

  /**
   * Discover skills from a source
   */
  async *discover(source: SkillSource): AsyncGenerator<DiscoveredSkill> {
    logger.info(`Discovering skills from ${source.url}`);

    switch (source.type) {
      case 'awesome-list':
        yield* this.discoverFromAwesomeList(source);
        break;
      case 'repository':
        yield* this.discoverFromRepository(source);
        break;
      case 'direct':
        yield* this.discoverDirect(source);
        break;
    }
  }

  /**
   * Discover skills from an awesome-list README
   */
  private async *discoverFromAwesomeList(
    source: SkillSource
  ): AsyncGenerator<DiscoveredSkill> {
    const parsed = GitHubClient.parseRepoUrl(source.url);
    if (!parsed) {
      throw new Error(`Invalid repository URL: ${source.url}`);
    }

    const readme = await this.github.getReadme(parsed.owner, parsed.name);
    const entries = this.parseAwesomeList(readme);

    logger.info(`Found ${entries.length} entries in awesome-list`);

    // Group entries by type
    const repoEntries: AwesomeListEntry[] = [];
    const directEntries: AwesomeListEntry[] = [];

    for (const entry of entries) {
      if (this.isSkillUrl(entry.url)) {
        directEntries.push(entry);
      } else if (this.isRepoUrl(entry.url)) {
        repoEntries.push(entry);
      }
    }

    // Discover from linked repositories
    for (const entry of repoEntries) {
      try {
        yield* this.discoverFromRepository({
          type: 'repository',
          url: entry.url,
          name: entry.name,
        });
      } catch (err) {
        logger.warn(`Failed to discover from ${entry.url}: ${err}`);
      }
    }

    // Direct skill links
    for (const entry of directEntries) {
      try {
        yield* this.discoverDirect({
          type: 'direct',
          url: entry.url,
          name: entry.name,
        });
      } catch (err) {
        logger.warn(`Failed to discover direct skill ${entry.url}: ${err}`);
      }
    }
  }

  /**
   * Discover skills from a repository
   */
  private async *discoverFromRepository(
    source: SkillSource
  ): AsyncGenerator<DiscoveredSkill> {
    const parsed = GitHubClient.parseRepoUrl(source.url);
    if (!parsed) {
      throw new Error(`Invalid repository URL: ${source.url}`);
    }

    const { owner, name } = parsed;
    logger.info(`Scanning repository ${owner}/${name}`);

    try {
      const tree = await this.github.getTree(owner, name);
      const skillFiles = this.findSkillFiles(tree);

      logger.info(`Found ${skillFiles.length} skill files in ${owner}/${name}`);

      for (const file of skillFiles) {
        const hasMetaJson = this.hasMetaJson(tree, file.path);
        const author = extractAuthorFromPath(file.path);

        yield {
          repo: `${owner}/${name}`,
          path: file.path,
          url: `https://github.com/${owner}/${name}/blob/main/${file.path}`,
          hasMetaJson,
          source,
        };
      }
    } catch (err) {
      logger.error(`Failed to scan repository ${owner}/${name}: ${err}`);
    }
  }

  /**
   * Discover a single skill from direct URL
   */
  private async *discoverDirect(source: SkillSource): AsyncGenerator<DiscoveredSkill> {
    const parsed = this.parseSkillUrl(source.url);
    if (!parsed) {
      throw new Error(`Invalid skill URL: ${source.url}`);
    }

    // Check if meta.json exists in the same directory
    const metaPath = parsed.path.replace(/SKILL\.(md|json)$/i, '_meta.json');
    let hasMetaJson = false;

    try {
      await this.github.getFileContent(parsed.owner, parsed.name, metaPath);
      hasMetaJson = true;
    } catch {
      // No meta.json
    }

    yield {
      repo: `${parsed.owner}/${parsed.name}`,
      path: parsed.path,
      url: source.url,
      hasMetaJson,
      source,
    };
  }

  /**
   * Parse awesome-list README to extract entries
   */
  private parseAwesomeList(content: string): AwesomeListEntry[] {
    const entries: AwesomeListEntry[] = [];
    const lines = content.split('\n');

    let currentCategory = '';

    for (const line of lines) {
      // Track category headers
      const headerMatch = line.match(/^#+\s+(.+)$/);
      if (headerMatch) {
        currentCategory = headerMatch[1]!.trim();
        continue;
      }

      // Parse list items with links
      const linkMatch = line.match(/[-*]\s*\[([^\]]+)\]\(([^)]+)\)(?:\s*[-–—]\s*(.+))?/);
      if (linkMatch) {
        const [, name, url, description] = linkMatch;
        if (name && url && this.isGitHubUrl(url)) {
          entries.push({
            name: name.trim(),
            url: url.trim(),
            description: description?.trim(),
            category: currentCategory || undefined,
          });
        }
      }
    }

    return entries;
  }

  /**
   * Find SKILL.md/json files in tree
   */
  private findSkillFiles(tree: TreeEntry[]): TreeEntry[] {
    return tree.filter((entry) => {
      if (entry.type !== 'blob') return false;
      const fileType = getSkillFileType(entry.path);
      return fileType !== null;
    });
  }

  /**
   * Check if _meta.json exists for a skill
   */
  private hasMetaJson(tree: TreeEntry[], skillPath: string): boolean {
    const dir = skillPath.substring(0, skillPath.lastIndexOf('/'));
    const metaPath = `${dir}/_meta.json`;
    return tree.some((entry) => entry.path === metaPath);
  }

  /**
   * Check if URL is a GitHub URL
   */
  private isGitHubUrl(url: string): boolean {
    return url.includes('github.com');
  }

  /**
   * Check if URL points to a repository (not a specific file)
   */
  private isRepoUrl(url: string): boolean {
    // Repository URLs typically end with owner/repo or owner/repo.git
    return /github\.com\/[^/]+\/[^/]+\/?(?:\.git)?$/.test(url);
  }

  /**
   * Check if URL points to a skill file
   */
  private isSkillUrl(url: string): boolean {
    const lower = url.toLowerCase();
    return lower.includes('skill.md') || lower.includes('skill.json');
  }

  /**
   * Parse skill file URL to extract repo and path
   */
  private parseSkillUrl(
    url: string
  ): { owner: string; name: string; path: string } | null {
    // Match: github.com/owner/repo/blob/branch/path/to/SKILL.md
    const match = url.match(
      /github\.com\/([^/]+)\/([^/]+)\/blob\/[^/]+\/(.+)/
    );
    if (match) {
      return {
        owner: match[1]!,
        name: match[2]!,
        path: match[3]!,
      };
    }
    return null;
  }
}
