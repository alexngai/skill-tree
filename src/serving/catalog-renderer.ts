/**
 * CatalogRenderer - Renders compressed, browsable skill catalog views
 *
 * Provides hierarchical discovery for large skill libraries by rendering
 * taxonomy trees or tag-based groupings at minimal token cost. Agents can
 * browse categories level by level instead of seeing a flat list.
 *
 * Two strategies:
 * 1. Taxonomy-based: Uses taxonomy_nodes from SQLite (preferred)
 * 2. Tag-based fallback: Groups skills by primary tag when no taxonomy exists
 *
 * @packageDocumentation
 */

import type { Skill, StorageAdapter } from '../types.js';
import type { CatalogRendererConfig } from './types.js';
import { escapeXml, getSkillSummary } from './xml-utils.js';

/**
 * Taxonomy tree node shape (compatible with SQLiteStorageAdapter.getTaxonomyTree)
 */
export interface TaxonomyTreeNode {
  id: string;
  name: string;
  path: string[];
  skillCount: number;
  children: TaxonomyTreeNode[];
}

/**
 * Extended storage interface for catalog operations.
 * Only SQLiteStorageAdapter implements these; other adapters fall back to tag grouping.
 */
interface CatalogStorage extends StorageAdapter {
  getTaxonomyTree(rootPath?: string[]): Promise<TaxonomyTreeNode[]>;
  getSkillsInTaxonomyNode(nodeId: string): Promise<Skill[]>;
}

/**
 * Check if a storage adapter supports taxonomy operations
 */
function hasCatalogSupport(storage: StorageAdapter): storage is CatalogStorage {
  const s = storage as unknown as Record<string, unknown>;
  return typeof s.getTaxonomyTree === 'function' && typeof s.getSkillsInTaxonomyNode === 'function';
}

const UNTAGGED_CATEGORY = 'other';

const CATALOG_USAGE_LINES = [
  '  Use skill_browse to explore categories.',
  '  Use skill_search to find by keyword.',
  '  Use skill_expand to load a skill into your context.',
];

/**
 * Default configuration
 */
const DEFAULT_CONFIG: Omit<CatalogRendererConfig, 'format'> & { format: string } = {
  maxCategoriesPerLevel: 12,
  maxSkillsAtLeaf: 8,
  maxSummaryLength: 80,
  format: 'xml',
};

/**
 * Renders compressed, browsable skill catalog views for agent consumption
 */
export class CatalogRenderer {
  private config: CatalogRendererConfig;
  private overviewCache: { value: string; timestamp: number } | null = null;
  private static readonly CACHE_TTL_MS = 60_000;

  constructor(
    private storage: StorageAdapter,
    config?: Partial<CatalogRendererConfig>,
  ) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  /**
   * Render level-0 catalog overview for system prompt injection.
   * Shows top-level categories with counts. ~200 tokens.
   * Returns empty string if no skills exist.
   * Results are cached for 60 seconds to avoid repeated storage queries.
   */
  async renderOverview(): Promise<string> {
    // Return cached overview if fresh
    if (this.overviewCache && (Date.now() - this.overviewCache.timestamp) < CatalogRenderer.CACHE_TTL_MS) {
      return this.overviewCache.value;
    }

    let result: string;

    if (hasCatalogSupport(this.storage)) {
      const tree = await this.storage.getTaxonomyTree();
      if (tree.length > 0) {
        result = this.renderOverviewFromNodes(tree);
        this.overviewCache = { value: result, timestamp: Date.now() };
        return result;
      }
    }

    result = await this.renderOverviewFromTags();
    this.overviewCache = { value: result, timestamp: Date.now() };
    return result;
  }

  /**
   * Render a specific category path for browse drill-down.
   * Shows subcategories at intermediate nodes, or skill summaries at leaf nodes.
   */
  async renderCategory(path: string[]): Promise<string> {
    if (hasCatalogSupport(this.storage)) {
      return this.renderCategoryFromTaxonomy(this.storage, path);
    }

    return this.renderCategoryFromTags(path);
  }

  /**
   * Invalidate the overview cache (e.g., after skill changes).
   */
  invalidateCache(): void {
    this.overviewCache = null;
  }

  // ===========================================================================
  // OVERVIEW RENDERING (shared structure)
  // ===========================================================================

  /**
   * Render the overview XML shell with a list of categories.
   * Used by both taxonomy-based and tag-based paths.
   */
  private renderOverviewXml(totalSkills: number, categories: Array<{ name: string; count: number }>): string {
    const lines: string[] = [];
    lines.push(`<skill_catalog total="${totalSkills}">`);
    lines.push('  <usage>');
    lines.push(...CATALOG_USAGE_LINES);
    lines.push('  </usage>');
    lines.push('  <categories>');

    for (const cat of categories) {
      lines.push(`    <category path="${escapeXml(cat.name)}" count="${cat.count}" />`);
    }

    lines.push('  </categories>');
    lines.push('</skill_catalog>');
    return lines.join('\n');
  }

  // ===========================================================================
  // TAXONOMY-BASED RENDERING
  // ===========================================================================

  private renderOverviewFromNodes(roots: TaxonomyTreeNode[]): string {
    const counted = this.withCounts(roots);
    const totalSkills = counted.reduce((sum, c) => sum + c.count, 0);
    const categories = counted
      .sort((a, b) => b.count - a.count)
      .slice(0, this.config.maxCategoriesPerLevel)
      .map(c => ({ name: c.node.name, count: c.count }));

    return this.renderOverviewXml(totalSkills, categories);
  }

  private async renderCategoryFromTaxonomy(storage: CatalogStorage, path: string[]): Promise<string> {
    const tree = await storage.getTaxonomyTree(path);
    const pathStr = path.join('/');

    // If tree has nodes with children, render as subcategories
    if (tree.length > 0 && tree.some(n => n.children.length > 0)) {
      const root = tree[0];
      const rootCount = this.countNodeSkills(root);
      const counted = this.withCounts(root.children);
      const children = counted
        .sort((a, b) => b.count - a.count)
        .slice(0, this.config.maxCategoriesPerLevel);

      const lines: string[] = [];
      lines.push(`<catalog_browse path="${escapeXml(pathStr)}" count="${rootCount}">`);
      lines.push('  <subcategories>');

      for (const { node: child, count } of children) {
        const childPath = [...path, child.name].join('/');
        lines.push(`    <category path="${escapeXml(childPath)}" count="${count}" />`);
      }

      lines.push('  </subcategories>');
      lines.push('</catalog_browse>');
      return lines.join('\n');
    }

    // Leaf node — get skills placed in this taxonomy node
    if (tree.length > 0) {
      const nodeId = tree[0].id;
      const skills = await storage.getSkillsInTaxonomyNode(nodeId);
      return this.renderLeafSkills(skills, pathStr, tree[0].skillCount);
    }

    // No results
    return `<catalog_browse path="${escapeXml(pathStr)}" count="0" />`;
  }

  // ===========================================================================
  // TAG-BASED FALLBACK
  // ===========================================================================

  private async renderOverviewFromTags(): Promise<string> {
    const skills = await this.storage.listSkills({ status: ['active'] });
    if (skills.length === 0) return '';

    const tagCounts = this.groupByPrimaryTag(skills);
    const categories = Array.from(tagCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, this.config.maxCategoriesPerLevel)
      .map(([name, count]) => ({ name, count }));

    return this.renderOverviewXml(skills.length, categories);
  }

  private async renderCategoryFromTags(path: string[]): Promise<string> {
    if (path.length === 0) {
      return this.renderOverviewFromTags();
    }

    const tag = path[0];
    // Use storage-level tag filtering instead of loading all skills
    const matching = await this.storage.listSkills({ status: ['active'], tags: [tag] });

    const pathStr = path.join('/');
    return this.renderLeafSkills(matching, pathStr, matching.length);
  }

  // ===========================================================================
  // SHARED RENDERING HELPERS
  // ===========================================================================

  private renderLeafSkills(skills: Skill[], pathStr: string, totalCount: number): string {
    const displayed = skills.slice(0, this.config.maxSkillsAtLeaf);
    const remaining = totalCount - displayed.length;

    const lines: string[] = [];
    lines.push(`<catalog_browse path="${escapeXml(pathStr)}" count="${totalCount}">`);
    lines.push('  <skills>');

    for (const skill of displayed) {
      const tags = skill.tags.length > 0 ? ` tags="${escapeXml(skill.tags.join(', '))}"` : '';
      const desc = getSkillSummary(skill, this.config.maxSummaryLength);
      lines.push(`    <skill id="${escapeXml(skill.id)}"${tags}>`);
      lines.push(`      ${escapeXml(desc)}`);
      lines.push('    </skill>');
    }

    lines.push('  </skills>');

    if (remaining > 0) {
      lines.push(`  <more remaining="${remaining}">`);
      lines.push('    Use skill_search for more, or skill_expand {id} to load.');
      lines.push('  </more>');
    }

    lines.push('</catalog_browse>');
    return lines.join('\n');
  }

  // ===========================================================================
  // UTILITIES
  // ===========================================================================

  private groupByPrimaryTag(skills: Skill[]): Map<string, number> {
    const tagCounts = new Map<string, number>();
    for (const skill of skills) {
      const tag = skill.tags[0] || UNTAGGED_CATEGORY;
      tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
    }
    return tagCounts;
  }

  /**
   * Pre-compute counts for a list of nodes, avoiding redundant recursive walks.
   */
  private withCounts(nodes: TaxonomyTreeNode[]): Array<{ node: TaxonomyTreeNode; count: number }> {
    return nodes.map(node => ({ node, count: this.countNodeSkills(node) }));
  }

  private countNodeSkills(node: TaxonomyTreeNode): number {
    let count = node.skillCount;
    for (const child of node.children) {
      count += this.countNodeSkills(child);
    }
    return count;
  }
}
