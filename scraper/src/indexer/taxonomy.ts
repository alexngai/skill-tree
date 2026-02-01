/**
 * Taxonomy management operations
 */

import { v4 as uuid } from 'uuid';
import { logger } from '../utils/logger.js';
import type {
  DatabaseAdapter,
  TaxonomyNode,
  TaxonomyTree,
  CategorySuggestion,
} from '../types/index.js';

export class TaxonomyManager {
  constructor(private readonly db: DatabaseAdapter) {}

  /**
   * Get or create a taxonomy path
   * Creates any missing intermediate nodes
   */
  async ensurePath(
    path: string[],
    options: {
      createdBy: 'ai' | 'manual';
      reasoning?: string;
    }
  ): Promise<TaxonomyNode> {
    let parentId: string | null = null;

    for (let i = 0; i < path.length; i++) {
      const currentPath = path.slice(0, i + 1);
      const fullPath = currentPath.join('/');
      const name = currentPath[currentPath.length - 1]!;

      // Check if node exists
      let node = await this.db.getTaxonomyNodeByPath(currentPath);

      if (!node) {
        // Create the node
        const now = new Date();
        const id = await this.db.insertTaxonomyNode({
          name,
          path: currentPath,
          fullPath,
          parentId,
          depth: i,
          childCount: 0,
          skillCount: 0,
          createdBy: options.createdBy,
          creationReasoning: i === path.length - 1 ? options.reasoning : undefined,
          createdAt: now,
          updatedAt: now,
        });

        // Update parent's child count
        if (parentId) {
          const parent = await this.db.getTaxonomyNode(parentId);
          if (parent) {
            await this.db.updateTaxonomyNode(parentId, {
              childCount: parent.childCount + 1,
            });
          }
        }

        node = await this.db.getTaxonomyNode(id);
        if (!node) throw new Error('Failed to create taxonomy node');

        logger.debug(`Created taxonomy node: ${fullPath}`);
      }

      parentId = node.id;
    }

    // Return the leaf node
    const leafNode = await this.db.getTaxonomyNodeByPath(path);
    if (!leafNode) throw new Error('Failed to get leaf node');

    return leafNode;
  }

  /**
   * Get the full taxonomy tree
   */
  async getTree(rootPath?: string[]): Promise<TaxonomyTree> {
    return this.db.getTaxonomyTree(rootPath);
  }

  /**
   * Apply suggested new categories from AI
   */
  async applySuggestions(
    suggestions: CategorySuggestion[] | undefined
  ): Promise<TaxonomyNode[]> {
    if (!suggestions || suggestions.length === 0) {
      return [];
    }

    const created: TaxonomyNode[] = [];

    for (const suggestion of suggestions) {
      const existing = await this.db.getTaxonomyNodeByPath(suggestion.path);
      if (existing) {
        logger.debug(`Category already exists: ${suggestion.path.join('/')}`);
        continue;
      }

      const node = await this.ensurePath(suggestion.path, {
        createdBy: 'ai',
        reasoning: suggestion.reasoning,
      });

      created.push(node);
      logger.info(`Created new category: ${node.fullPath}`);
    }

    return created;
  }

  /**
   * Increment skill count for a node
   */
  async incrementSkillCount(nodeId: string): Promise<void> {
    const node = await this.db.getTaxonomyNode(nodeId);
    if (node) {
      await this.db.updateTaxonomyNode(nodeId, {
        skillCount: node.skillCount + 1,
      });
    }
  }

  /**
   * Decrement skill count for a node
   */
  async decrementSkillCount(nodeId: string): Promise<void> {
    const node = await this.db.getTaxonomyNode(nodeId);
    if (node && node.skillCount > 0) {
      await this.db.updateTaxonomyNode(nodeId, {
        skillCount: node.skillCount - 1,
      });
    }
  }

  /**
   * Get nodes at a specific depth
   */
  async getNodesAtDepth(depth: number): Promise<TaxonomyNode[]> {
    const allNodes = await this.db.listTaxonomyNodes();
    return allNodes.filter((n) => n.depth === depth);
  }

  /**
   * Get root categories
   */
  async getRootCategories(): Promise<TaxonomyNode[]> {
    return this.db.listTaxonomyNodes(null);
  }

  /**
   * Get children of a node
   */
  async getChildren(nodeId: string): Promise<TaxonomyNode[]> {
    return this.db.listTaxonomyNodes(nodeId);
  }

  /**
   * Format tree for display
   */
  formatTree(tree: TaxonomyTree, indent = 0): string[] {
    const lines: string[] = [];
    const prefix = indent === 0 ? '' : '│  '.repeat(indent - 1) + '├─ ';

    if (tree.node.name !== 'Root') {
      const skillInfo = tree.node.skillCount > 0 ? ` (${tree.node.skillCount})` : '';
      lines.push(`${prefix}${tree.node.name}${skillInfo}`);
    }

    for (let i = 0; i < tree.children.length; i++) {
      const isLast = i === tree.children.length - 1;
      const childPrefix = isLast ? '└─ ' : '├─ ';
      const childLines = this.formatTree(tree.children[i]!, indent + 1);
      lines.push(...childLines);
    }

    return lines;
  }
}
