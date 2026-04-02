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

/**
 * Default configuration
 */
const DEFAULT_CONFIG: CatalogRendererConfig = {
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
   */
  async renderOverview(): Promise<string> {
    if (hasCatalogSupport(this.storage)) {
      const tree = await this.storage.getTaxonomyTree();
      if (tree.length > 0) {
        return this.renderOverviewFromTree(tree);
      }
    }

    // Fallback: group by primary tag
    return this.renderOverviewFromTags();
  }

  /**
   * Render a specific category path for browse drill-down.
   * Shows subcategories at intermediate nodes, or skill summaries at leaf nodes.
   */
  async renderCategory(path: string[]): Promise<string> {
    if (hasCatalogSupport(this.storage)) {
      return this.renderCategoryFromTaxonomy(path);
    }

    // Fallback: tag-based browsing
    return this.renderCategoryFromTags(path);
  }

  // ===========================================================================
  // TAXONOMY-BASED RENDERING
  // ===========================================================================

  private renderOverviewFromTree(roots: TaxonomyTreeNode[]): string {
    const totalSkills = this.countTreeSkills(roots);
    const categories = roots
      .sort((a, b) => this.countNodeSkills(b) - this.countNodeSkills(a))
      .slice(0, this.config.maxCategoriesPerLevel);

    const lines: string[] = [];
    lines.push(`<skill_catalog total="${totalSkills}">`);
    lines.push('  <usage>');
    lines.push('  Use skill_browse to explore categories.');
    lines.push('  Use skill_search to find by keyword.');
    lines.push('  Use skill_expand to load a skill into your context.');
    lines.push('  </usage>');
    lines.push('  <categories>');

    for (const node of categories) {
      const count = this.countNodeSkills(node);
      lines.push(`    <category path="${this.escapeXml(node.name)}" count="${count}" />`);
    }

    lines.push('  </categories>');
    lines.push('</skill_catalog>');

    return lines.join('\n');
  }

  private async renderCategoryFromTaxonomy(path: string[]): Promise<string> {
    const storage = this.storage as CatalogStorage;
    const tree = await storage.getTaxonomyTree(path);
    const pathStr = path.join('/');

    // If tree has nodes with children, render as subcategories
    if (tree.length > 0 && tree.some(n => n.children.length > 0)) {
      // We got a subtree rooted at path — show immediate children
      const root = tree[0];
      const children = root.children
        .sort((a, b) => this.countNodeSkills(b) - this.countNodeSkills(a))
        .slice(0, this.config.maxCategoriesPerLevel);

      const totalCount = this.countNodeSkills(root);
      const lines: string[] = [];
      lines.push(`<catalog_browse path="${this.escapeXml(pathStr)}" count="${totalCount}">`);
      lines.push('  <subcategories>');

      for (const child of children) {
        const childPath = [...path, child.name].join('/');
        const count = this.countNodeSkills(child);
        lines.push(`    <category path="${this.escapeXml(childPath)}" count="${count}" />`);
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
    return `<catalog_browse path="${this.escapeXml(pathStr)}" count="0" />`;
  }

  // ===========================================================================
  // TAG-BASED FALLBACK
  // ===========================================================================

  private async renderOverviewFromTags(): Promise<string> {
    const skills = await this.storage.listSkills({ status: ['active'] });
    if (skills.length === 0) return '';

    const tagCounts = this.groupByPrimaryTag(skills);
    const sorted = Array.from(tagCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, this.config.maxCategoriesPerLevel);

    const lines: string[] = [];
    lines.push(`<skill_catalog total="${skills.length}">`);
    lines.push('  <usage>');
    lines.push('  Use skill_browse to explore categories.');
    lines.push('  Use skill_search to find by keyword.');
    lines.push('  Use skill_expand to load a skill into your context.');
    lines.push('  </usage>');
    lines.push('  <categories>');

    for (const [tag, count] of sorted) {
      lines.push(`    <category path="${this.escapeXml(tag)}" count="${count}" />`);
    }

    lines.push('  </categories>');
    lines.push('</skill_catalog>');

    return lines.join('\n');
  }

  private async renderCategoryFromTags(path: string[]): Promise<string> {
    if (path.length === 0) {
      return this.renderOverviewFromTags();
    }

    const tag = path[0];
    const skills = await this.storage.listSkills({ status: ['active'] });
    const matching = skills.filter(s =>
      s.tags.some(t => t.toLowerCase() === tag.toLowerCase())
    );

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
    lines.push(`<catalog_browse path="${this.escapeXml(pathStr)}" count="${totalCount}">`);
    lines.push('  <skills>');

    for (const skill of displayed) {
      const tags = skill.tags.length > 0 ? ` tags="${this.escapeXml(skill.tags.join(', '))}"` : '';
      const desc = this.truncate(skill.description, this.config.maxSummaryLength);
      lines.push(`    <skill id="${this.escapeXml(skill.id)}"${tags}>`);
      lines.push(`      ${this.escapeXml(desc)}`);
      lines.push('    </skill>');
    }

    lines.push('  </skills>');

    if (remaining > 0) {
      lines.push(`  <more remaining="${remaining}">`);
      lines.push('    Use skill_search for more, or skill_expand &lt;id&gt; to load.');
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
      const tag = skill.tags[0] || 'other';
      tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
    }
    return tagCounts;
  }

  private countTreeSkills(nodes: TaxonomyTreeNode[]): number {
    return nodes.reduce((sum, n) => sum + this.countNodeSkills(n), 0);
  }

  private countNodeSkills(node: TaxonomyTreeNode): number {
    let count = node.skillCount;
    for (const child of node.children) {
      count += this.countNodeSkills(child);
    }
    return count;
  }

  private truncate(text: string, maxLen: number): string {
    if (text.length <= maxLen) return text;
    return text.substring(0, maxLen - 3) + '...';
  }

  private escapeXml(text: string): string {
    return text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }
}
