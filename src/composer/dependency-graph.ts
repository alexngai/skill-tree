/**
 * Dependency graph for skill composition
 * Tracks relationships and dependencies between skills
 */

import type { Skill } from '../types.js';

/**
 * Type of dependency relationship
 */
export type DependencyType =
  | 'requires' // Skill A requires skill B to be present
  | 'extends' // Skill A extends/builds upon skill B
  | 'conflicts' // Skill A conflicts with skill B
  | 'enhances' // Skill A enhances skill B when used together
  | 'precedes' // Skill A should run before skill B
  | 'follows'; // Skill A should run after skill B

/**
 * A node in the dependency graph
 */
export interface GraphNode {
  /** Skill ID */
  skillId: string;
  /** Skill version */
  version: string;
  /** Reference to the skill */
  skill: Skill;
  /** Metadata about this node */
  metadata?: Record<string, unknown>;
}

/**
 * An edge in the dependency graph
 */
export interface GraphEdge {
  /** Source skill ID */
  from: string;
  /** Target skill ID */
  to: string;
  /** Type of dependency */
  type: DependencyType;
  /** Whether this dependency is required */
  required: boolean;
  /** Description of the relationship */
  description?: string;
}

/**
 * Result of cycle detection
 */
interface CycleResult {
  hasCycle: boolean;
  cycle?: string[];
}

/**
 * Dependency graph for managing skill relationships
 */
export class DependencyGraph {
  private nodes = new Map<string, GraphNode>();
  private edges: GraphEdge[] = [];
  private adjacencyList = new Map<string, Set<string>>();
  private reverseAdjacencyList = new Map<string, Set<string>>();

  /**
   * Add a skill to the graph
   */
  addSkill(skill: Skill): void {
    const key = this.getKey(skill.id, skill.version);
    this.nodes.set(key, {
      skillId: skill.id,
      version: skill.version,
      skill,
    });

    if (!this.adjacencyList.has(key)) {
      this.adjacencyList.set(key, new Set());
    }
    if (!this.reverseAdjacencyList.has(key)) {
      this.reverseAdjacencyList.set(key, new Set());
    }
  }

  /**
   * Remove a skill from the graph
   */
  removeSkill(skillId: string, version?: string): void {
    const keysToRemove = version
      ? [this.getKey(skillId, version)]
      : Array.from(this.nodes.keys()).filter((k) => k.startsWith(`${skillId}@`));

    for (const key of keysToRemove) {
      this.nodes.delete(key);
      this.adjacencyList.delete(key);
      this.reverseAdjacencyList.delete(key);

      // Remove edges involving this node
      this.edges = this.edges.filter(
        (e) => this.getKey(e.from) !== key && this.getKey(e.to) !== key
      );

      // Clean up adjacency lists
      for (const adj of this.adjacencyList.values()) {
        adj.delete(key);
      }
      for (const adj of this.reverseAdjacencyList.values()) {
        adj.delete(key);
      }
    }
  }

  /**
   * Add a dependency edge
   */
  addDependency(
    fromId: string,
    toId: string,
    type: DependencyType,
    options?: {
      required?: boolean;
      description?: string;
      fromVersion?: string;
      toVersion?: string;
    }
  ): void {
    const edge: GraphEdge = {
      from: fromId,
      to: toId,
      type,
      required: options?.required ?? true,
      description: options?.description,
    };

    this.edges.push(edge);

    // Update adjacency lists (use skill ID for simplicity)
    const fromKey = options?.fromVersion
      ? this.getKey(fromId, options.fromVersion)
      : fromId;
    const toKey = options?.toVersion
      ? this.getKey(toId, options.toVersion)
      : toId;

    if (!this.adjacencyList.has(fromKey)) {
      this.adjacencyList.set(fromKey, new Set());
    }
    this.adjacencyList.get(fromKey)!.add(toKey);

    if (!this.reverseAdjacencyList.has(toKey)) {
      this.reverseAdjacencyList.set(toKey, new Set());
    }
    this.reverseAdjacencyList.get(toKey)!.add(fromKey);
  }

  /**
   * Remove a dependency edge
   */
  removeDependency(fromId: string, toId: string, type?: DependencyType): void {
    this.edges = this.edges.filter(
      (e) =>
        !(e.from === fromId && e.to === toId && (type === undefined || e.type === type))
    );

    // Update adjacency lists
    const remainingEdges = this.edges.filter(
      (e) => e.from === fromId && e.to === toId
    );
    if (remainingEdges.length === 0) {
      this.adjacencyList.get(fromId)?.delete(toId);
      this.reverseAdjacencyList.get(toId)?.delete(fromId);
    }
  }

  /**
   * Get all dependencies of a skill
   */
  getDependencies(skillId: string): GraphEdge[] {
    return this.edges.filter((e) => e.from === skillId);
  }

  /**
   * Get all skills that depend on this skill
   */
  getDependents(skillId: string): GraphEdge[] {
    return this.edges.filter((e) => e.to === skillId);
  }

  /**
   * Get conflicts for a skill
   */
  getConflicts(skillId: string): GraphEdge[] {
    return this.edges.filter(
      (e) =>
        e.type === 'conflicts' && (e.from === skillId || e.to === skillId)
    );
  }

  /**
   * Check if two skills conflict
   */
  hasConflict(skillId1: string, skillId2: string): boolean {
    return this.edges.some(
      (e) =>
        e.type === 'conflicts' &&
        ((e.from === skillId1 && e.to === skillId2) ||
          (e.from === skillId2 && e.to === skillId1))
    );
  }

  /**
   * Get topological sort of skills (for execution order)
   */
  getTopologicalOrder(skillIds?: string[]): string[] {
    const targetIds = skillIds || Array.from(new Set(this.edges.flatMap((e) => [e.from, e.to])));
    const visited = new Set<string>();
    const result: string[] = [];

    const visit = (id: string) => {
      if (visited.has(id)) return;
      visited.add(id);

      // Visit dependencies first (for 'requires', 'precedes' types)
      const deps = this.edges.filter(
        (e) =>
          e.from === id &&
          (e.type === 'requires' || e.type === 'precedes' || e.type === 'extends')
      );
      for (const dep of deps) {
        visit(dep.to);
      }

      result.push(id);
    };

    for (const id of targetIds) {
      visit(id);
    }

    return result;
  }

  /**
   * Detect cycles in the graph
   */
  detectCycle(): CycleResult {
    const visited = new Set<string>();
    const recStack = new Set<string>();
    const path: string[] = [];

    const dfs = (node: string): string[] | null => {
      visited.add(node);
      recStack.add(node);
      path.push(node);

      const neighbors = this.adjacencyList.get(node) || new Set();
      for (const neighbor of neighbors) {
        if (!visited.has(neighbor)) {
          const cycle = dfs(neighbor);
          if (cycle) return cycle;
        } else if (recStack.has(neighbor)) {
          // Found cycle
          const cycleStart = path.indexOf(neighbor);
          return path.slice(cycleStart).concat(neighbor);
        }
      }

      path.pop();
      recStack.delete(node);
      return null;
    };

    const allNodes = new Set([
      ...this.adjacencyList.keys(),
      ...this.reverseAdjacencyList.keys(),
    ]);

    for (const node of allNodes) {
      if (!visited.has(node)) {
        const cycle = dfs(node);
        if (cycle) {
          return { hasCycle: true, cycle };
        }
      }
    }

    return { hasCycle: false };
  }

  /**
   * Get all required dependencies (transitive)
   */
  getTransitiveDependencies(skillId: string): string[] {
    const result = new Set<string>();
    const queue = [skillId];

    while (queue.length > 0) {
      const current = queue.shift()!;
      const deps = this.edges.filter(
        (e) => e.from === current && e.type === 'requires' && e.required
      );

      for (const dep of deps) {
        if (!result.has(dep.to)) {
          result.add(dep.to);
          queue.push(dep.to);
        }
      }
    }

    return Array.from(result);
  }

  /**
   * Check if all required dependencies are satisfied
   */
  checkDependenciesSatisfied(skillIds: string[]): {
    satisfied: boolean;
    missing: string[];
  } {
    const available = new Set(skillIds);
    const missing: string[] = [];

    for (const id of skillIds) {
      const requiredDeps = this.edges.filter(
        (e) => e.from === id && e.type === 'requires' && e.required
      );

      for (const dep of requiredDeps) {
        if (!available.has(dep.to)) {
          missing.push(dep.to);
        }
      }
    }

    return {
      satisfied: missing.length === 0,
      missing: [...new Set(missing)],
    };
  }

  /**
   * Get all skills in the graph
   */
  getSkills(): Skill[] {
    return Array.from(this.nodes.values()).map((n) => n.skill);
  }

  /**
   * Get all edges in the graph
   */
  getEdges(): GraphEdge[] {
    return [...this.edges];
  }

  /**
   * Get graph statistics
   */
  getStats(): {
    nodeCount: number;
    edgeCount: number;
    edgesByType: Record<DependencyType, number>;
  } {
    const edgesByType: Record<DependencyType, number> = {
      requires: 0,
      extends: 0,
      conflicts: 0,
      enhances: 0,
      precedes: 0,
      follows: 0,
    };

    for (const edge of this.edges) {
      edgesByType[edge.type]++;
    }

    return {
      nodeCount: this.nodes.size,
      edgeCount: this.edges.length,
      edgesByType,
    };
  }

  /**
   * Clear the graph
   */
  clear(): void {
    this.nodes.clear();
    this.edges = [];
    this.adjacencyList.clear();
    this.reverseAdjacencyList.clear();
  }

  /**
   * Export graph to JSON
   */
  toJSON(): {
    nodes: Array<{ skillId: string; version: string }>;
    edges: GraphEdge[];
  } {
    return {
      nodes: Array.from(this.nodes.values()).map((n) => ({
        skillId: n.skillId,
        version: n.version,
      })),
      edges: this.edges,
    };
  }

  /**
   * Import graph from JSON (requires skills to be added separately)
   */
  fromJSON(data: { edges: GraphEdge[] }): void {
    for (const edge of data.edges) {
      this.addDependency(edge.from, edge.to, edge.type, {
        required: edge.required,
        description: edge.description,
      });
    }
  }

  // ===========================================================================
  // Private helpers
  // ===========================================================================

  private getKey(skillId: string, version?: string): string {
    return version ? `${skillId}@${version}` : skillId;
  }
}
