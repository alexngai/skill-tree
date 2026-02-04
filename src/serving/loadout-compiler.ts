/**
 * LoadoutCompiler - Compiles skills from flexible criteria
 *
 * Supports multiple selection strategies:
 * - Explicit include/exclude
 * - Tag-based filtering
 * - Quality/status filtering
 * - Semantic matching
 * - Relationship traversal
 *
 * @packageDocumentation
 */

import type { Skill, SkillStatus, StorageAdapter } from '../types.js';
import type { SemanticMatcher, MatchContext } from '../matching/index.js';
import type { LoadoutCriteria, LoadoutCompilerConfig } from './types.js';

/**
 * Default configuration for LoadoutCompiler
 */
const DEFAULT_CONFIG: Required<LoadoutCompilerConfig> = {
  defaultMaxSkills: 15,
  defaultStatus: ['active'],
  semanticThreshold: 0.6,
};

/**
 * Compiles skills from flexible criteria
 */
export class LoadoutCompiler {
  private config: Required<LoadoutCompilerConfig>;

  constructor(
    private storage: StorageAdapter,
    private semanticMatcher?: SemanticMatcher,
    config?: LoadoutCompilerConfig
  ) {
    this.config = {
      ...DEFAULT_CONFIG,
      ...config,
    };
  }

  /**
   * Main entry point - compile skills from criteria
   */
  async compile(criteria: LoadoutCriteria): Promise<Skill[]> {
    // Start with all skills matching status filter
    const status = criteria.status ?? this.config.defaultStatus;
    let candidates = await this.storage.listSkills({ status });

    // Apply filters in order
    candidates = this.applyExplicitFilters(candidates, criteria);
    candidates = this.applyTagFilters(candidates, criteria);
    candidates = this.applyQualityFilters(candidates, criteria);
    candidates = await this.applySemanticFilters(candidates, criteria);
    candidates = await this.applyRelationshipFilters(candidates, criteria);
    candidates = this.applyLimits(candidates, criteria);

    return candidates;
  }

  /**
   * Compile based on a task description (semantic matching)
   */
  async compileForTask(taskDescription: string): Promise<Skill[]> {
    return this.compile({
      taskDescription,
      priorityOrder: 'relevance',
      maxSkills: this.config.defaultMaxSkills,
    });
  }

  /**
   * Compile from a named profile
   */
  async compileFromProfile(
    profileName: string,
    profiles: Record<string, LoadoutCriteria>
  ): Promise<Skill[]> {
    const profile = profiles[profileName];
    if (!profile) {
      throw new Error(`Profile not found: ${profileName}`);
    }
    return this.compile(profile);
  }

  /**
   * Merge two loadouts based on mode
   */
  mergeLoadouts(
    current: Skill[],
    additions: Skill[],
    mode: 'replace' | 'merge' | 'subtract' = 'merge'
  ): Skill[] {
    switch (mode) {
      case 'replace':
        return additions;

      case 'merge': {
        const currentIds = new Set(current.map((s) => s.id));
        const newSkills = additions.filter((s) => !currentIds.has(s.id));
        return [...current, ...newSkills];
      }

      case 'subtract': {
        const removeIds = new Set(additions.map((s) => s.id));
        return current.filter((s) => !removeIds.has(s.id));
      }
    }
  }

  // ===========================================================================
  // Filter Methods
  // ===========================================================================

  /**
   * Apply explicit include/exclude filters
   */
  applyExplicitFilters(skills: Skill[], criteria: LoadoutCriteria): Skill[] {
    let result = skills;

    // Exclude specific IDs
    if (criteria.exclude && criteria.exclude.length > 0) {
      const excludeSet = new Set(criteria.exclude);
      result = result.filter((s) => !excludeSet.has(s.id));
    }

    // If include is specified, only keep those (but we already filtered from all skills)
    // Include acts as an additive filter - ensure these are present
    if (criteria.include && criteria.include.length > 0) {
      const includeSet = new Set(criteria.include);
      const currentIds = new Set(result.map((s) => s.id));

      // Keep skills that are either already included OR in the include list
      // We need to fetch any missing included skills
      const includedSkills = result.filter((s) => includeSet.has(s.id));
      const otherSkills = result.filter((s) => !includeSet.has(s.id));

      // For now, just filter to include list if provided
      // In a full implementation, we might fetch missing skills
      if (includedSkills.length > 0) {
        result = [...includedSkills, ...otherSkills];
      }
    }

    return result;
  }

  /**
   * Apply tag-based filters
   */
  applyTagFilters(skills: Skill[], criteria: LoadoutCriteria): Skill[] {
    let result = skills;

    // Match any of these tags
    if (criteria.tags && criteria.tags.length > 0) {
      const tagSet = new Set(criteria.tags);
      result = result.filter((s) => s.tags.some((t) => tagSet.has(t)));
    }

    // Must have all of these tags
    if (criteria.tagsAll && criteria.tagsAll.length > 0) {
      result = result.filter((s) =>
        criteria.tagsAll!.every((t) => s.tags.includes(t))
      );
    }

    return result;
  }

  /**
   * Apply quality/status filters
   */
  applyQualityFilters(skills: Skill[], criteria: LoadoutCriteria): Skill[] {
    let result = skills;

    // Filter by minimum success rate
    if (criteria.minSuccessRate !== undefined) {
      result = result.filter(
        (s) => s.metrics.successRate >= criteria.minSuccessRate!
      );
    }

    // Filter by author
    if (criteria.author) {
      result = result.filter((s) => s.author === criteria.author);
    }

    return result;
  }

  /**
   * Apply semantic filters (task description, problem context, etc.)
   */
  async applySemanticFilters(
    skills: Skill[],
    criteria: LoadoutCriteria
  ): Promise<Skill[]> {
    // Skip if no semantic criteria or no matcher
    if (!this.semanticMatcher) {
      return skills;
    }

    const hasSemanticCriteria =
      criteria.taskDescription ||
      criteria.problemContext ||
      criteria.errorContext ||
      (criteria.keywords && criteria.keywords.length > 0);

    if (!hasSemanticCriteria) {
      return skills;
    }

    // Build match context
    const context: MatchContext = {};

    if (criteria.taskDescription) {
      context.problemDescription = criteria.taskDescription;
    }
    if (criteria.problemContext) {
      context.problemDescription =
        (context.problemDescription || '') + ' ' + criteria.problemContext;
    }
    if (criteria.errorContext) {
      context.errorMessage = criteria.errorContext;
    }
    if (criteria.keywords) {
      context.keywords = criteria.keywords;
    }

    // Use semantic matcher to rank/filter
    const matches = await this.semanticMatcher.findByContext(context, skills, {
      threshold: this.config.semanticThreshold,
      maxResults: skills.length, // Don't limit yet, let applyLimits do that
    });

    // Return matched skills in relevance order
    return matches.map((m) => m.skill);
  }

  /**
   * Apply relationship-based filters (root skills, dependencies)
   */
  async applyRelationshipFilters(
    skills: Skill[],
    criteria: LoadoutCriteria
  ): Promise<Skill[]> {
    // Skip if no relationship criteria
    if (!criteria.rootSkills || criteria.rootSkills.length === 0) {
      return skills;
    }

    const skillMap = new Map(skills.map((s) => [s.id, s]));
    const result = new Set<string>();
    const maxDepth = criteria.depth ?? 2;

    // Start with root skills
    for (const rootId of criteria.rootSkills) {
      if (skillMap.has(rootId)) {
        result.add(rootId);
      }
    }

    // Traverse relationships
    if (criteria.includeDependencies || criteria.includeRelated) {
      const toVisit = [...criteria.rootSkills];
      const visited = new Set<string>();
      let currentDepth = 0;

      // depth=1 means: include roots (depth 0) + their immediate deps (depth 1)
      // So we continue while currentDepth <= maxDepth
      while (toVisit.length > 0 && currentDepth <= maxDepth) {
        const currentBatch = [...toVisit];
        toVisit.length = 0;

        for (const skillId of currentBatch) {
          if (visited.has(skillId)) continue;
          visited.add(skillId);

          const skill = skillMap.get(skillId);
          if (!skill) continue;

          // Always add the skill to result
          result.add(skillId);

          // Only process relationships if they exist
          if (!skill.relationships) continue;

          for (const rel of skill.relationships) {
            const targetId = rel.targetSkillId;
            if (!skillMap.has(targetId) || visited.has(targetId)) continue;

            const shouldInclude =
              (criteria.includeDependencies && rel.type === 'depends_on') ||
              (criteria.includeRelated && rel.type === 'related');

            if (shouldInclude) {
              toVisit.push(targetId);
            }
          }
        }

        currentDepth++;
      }
    }

    // Return skills in result set, preserving order from original skills array
    return skills.filter((s) => result.has(s.id));
  }

  /**
   * Apply limits and sorting
   */
  applyLimits(skills: Skill[], criteria: LoadoutCriteria): Skill[] {
    let result = skills;

    // Sort by priority order
    if (criteria.priorityOrder) {
      result = [...result].sort((a, b) => {
        switch (criteria.priorityOrder) {
          case 'usage':
            return b.metrics.usageCount - a.metrics.usageCount;
          case 'successRate':
            return b.metrics.successRate - a.metrics.successRate;
          case 'recent':
            const aDate = a.metrics.lastUsed?.getTime() ?? 0;
            const bDate = b.metrics.lastUsed?.getTime() ?? 0;
            return bDate - aDate;
          case 'relevance':
          default:
            // Already sorted by relevance from semantic filter
            return 0;
        }
      });
    }

    // Apply max skills limit
    const maxSkills = criteria.maxSkills ?? this.config.defaultMaxSkills;
    if (result.length > maxSkills) {
      result = result.slice(0, maxSkills);
    }

    // Apply token budget (if skills have token estimates)
    if (criteria.maxTokens !== undefined) {
      let totalTokens = 0;
      const withinBudget: Skill[] = [];

      for (const skill of result) {
        const estimate = skill.serving?.tokenEstimate ?? this.estimateTokens(skill);
        if (totalTokens + estimate <= criteria.maxTokens) {
          withinBudget.push(skill);
          totalTokens += estimate;
        }
      }

      result = withinBudget;
    }

    return result;
  }

  // ===========================================================================
  // Helpers
  // ===========================================================================

  /**
   * Estimate token count for a skill (rough approximation)
   */
  private estimateTokens(skill: Skill): number {
    const text = [
      skill.name,
      skill.description,
      skill.problem,
      skill.solution,
      skill.verification,
      skill.notes ?? '',
      ...skill.examples.map((e) => `${e.scenario} ${e.before} ${e.after}`),
    ].join(' ');

    // Rough estimate: 1 token ≈ 4 characters
    return Math.ceil(text.length / 4);
  }
}
