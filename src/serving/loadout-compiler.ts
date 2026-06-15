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
import type { LoadoutCriteria, LoadoutCompilerConfig, ScoredSkill, ConfidenceThresholds } from './types.js';
import { scoreSkillsHybrid } from './hybrid-retrieval.js';

/**
 * Default configuration for LoadoutCompiler
 */
const DEFAULT_CONFIG: Required<LoadoutCompilerConfig> = {
  defaultMaxSkills: 15,
  defaultStatus: ['active'],
  semanticThreshold: 0.6,
  retrieval: {},
  scoringPoolSize: 200,
};

/**
 * Compiles skills from flexible criteria
 */
export class LoadoutCompiler {
  private config: Required<LoadoutCompilerConfig>;

  constructor(
    private storage: StorageAdapter,
    config?: LoadoutCompilerConfig
  ) {
    this.config = {
      ...DEFAULT_CONFIG,
      ...config,
    };
  }

  /**
   * Main entry point - compile skills from criteria.
   *
   * Filter pipeline order:
   *   1. status (initial query)
   *   2. exclude (drop matching IDs)
   *   3. tags / tagsAll
   *   4. author
   *   5. semantic (currently no-op)
   *   6. relationships (rootSkills traversal)
   *   7. **include** — presence guarantee: ensures every ID in the
   *      include list is in the result regardless of the filters above,
   *      fetching missing ones from storage as needed. `exclude` still
   *      wins (excluded IDs are removed from the include list before
   *      this step).
   *   8. limits (maxSkills, maxTokens)
   *
   * For "restrict to exactly these skills" semantics, combine
   * `include: [...]` with `maxSkills: include.length`.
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
    candidates = await this.ensureIncludedPresent(candidates, criteria);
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
   * Compile with hybrid-retrieval scoring against a task description
   * (Tier 1). Returns skills annotated with absolute relevance scores in
   * [0,1], sorted by descending relevance. Used by the hybrid loadout
   * strategy to determine which skills should be auto-expanded vs shown
   * as summaries vs excluded.
   *
   * Scoring uses field-weighted BM25 over the skill name/description/body/
   * tags (the body matters most), optionally fused with dense embeddings
   * (when an `embedder` is
   * configured via `retrieval`). The candidate pool is the (filtered) set
   * up to `scoringPoolSize` — larger than the final loadout — so the ranker
   * re-ranks a real corpus rather than only a lexically pre-truncated top-N.
   */
  async compileWithScoring(
    taskDescription: string,
    criteria?: LoadoutCriteria,
  ): Promise<ScoredSkill[]> {
    const baseCriteria: LoadoutCriteria = {
      ...criteria,
      taskDescription,
      // Score a broad pool, not the final loadout size. Callers narrow the
      // result via partitionByConfidence + maxExpanded downstream.
      maxSkills: criteria?.maxSkills ?? this.config.scoringPoolSize,
    };

    const skills = await this.compile(baseCriteria);
    return scoreSkillsHybrid(taskDescription, skills, this.config.retrieval);
  }

  /**
   * Partition scored skills into confidence tiers.
   * - High confidence (>= expandAbove): should be auto-expanded
   * - Medium confidence (>= includeAbove): included as summaries
   * - Below includeAbove: excluded
   *
   * Abstain floor (Tier 1, T1.3): if `thresholds.minConfidence` is set and
   * even the single best-scoring skill is below it, the whole loadout
   * abstains — every skill is excluded and **nothing** is injected. This
   * makes "no sufficiently relevant skill" a first-class outcome (B=0),
   * which prevents irrelevant skills from dragging task success below the
   * no-skill baseline. `scored` is expected to be sorted descending, but we
   * defensively take the max rather than assume order.
   */
  partitionByConfidence(
    scored: ScoredSkill[],
    thresholds: ConfidenceThresholds,
  ): { expand: ScoredSkill[]; summarize: ScoredSkill[]; excluded: ScoredSkill[] } {
    const expand: ScoredSkill[] = [];
    const summarize: ScoredSkill[] = [];
    const excluded: ScoredSkill[] = [];

    if (thresholds.minConfidence !== undefined) {
      const topScore = scored.reduce((m, s) => Math.max(m, s.relevanceScore), 0);
      if (scored.length === 0 || topScore < thresholds.minConfidence) {
        return { expand, summarize, excluded: [...scored] };
      }
    }

    for (const item of scored) {
      if (item.relevanceScore >= thresholds.expandAbove) {
        expand.push(item);
      } else if (item.relevanceScore >= thresholds.includeAbove) {
        summarize.push(item);
      } else {
        excluded.push(item);
      }
    }

    return { expand, summarize, excluded };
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
   * Apply explicit exclude filter. Include is handled separately at the
   * compile level (see `ensureIncludedPresent`) so it can guarantee
   * presence regardless of the other filters in this method or below.
   */
  applyExplicitFilters(skills: Skill[], criteria: LoadoutCriteria): Skill[] {
    let result = skills;

    // Exclude specific IDs
    if (criteria.exclude && criteria.exclude.length > 0) {
      const excludeSet = new Set(criteria.exclude);
      result = result.filter((s) => !excludeSet.has(s.id));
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

    // Filter by author
    if (criteria.author) {
      result = result.filter((s) => s.author === criteria.author);
    }

    return result;
  }

  /**
   * Apply semantic filters (task description matching).
   *
   * When `taskDescription` is provided, uses storage.searchSkills()
   * to find matching skills and boosts them to the front. Skills not
   * matching the search are retained at lower priority so that tag
   * filters and explicit includes still work.
   */
  async applySemanticFilters(
    skills: Skill[],
    criteria: LoadoutCriteria
  ): Promise<Skill[]> {
    if (!criteria.taskDescription) return skills;

    const searchResults = await this.storage.searchSkills(criteria.taskDescription);
    const searchIds = new Set(searchResults.map(s => s.id));
    const candidateIds = new Set(skills.map(s => s.id));

    const boosted: Skill[] = [];
    const rest: Skill[] = [];

    // Search results that are also in our candidate set go first (in search rank order)
    for (const s of searchResults) {
      if (candidateIds.has(s.id)) {
        boosted.push(s);
      }
    }

    // Remaining candidates that didn't match the search go after
    for (const s of skills) {
      if (!searchIds.has(s.id)) {
        rest.push(s);
      }
    }

    return [...boosted, ...rest];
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
   * Ensure every ID in `criteria.include` is present in the result,
   * regardless of which earlier filter would have dropped it. Missing
   * skills are fetched directly from storage.
   *
   * `criteria.exclude` still wins: an ID listed in both `include` and
   * `exclude` is treated as excluded (consistent with openteams' "deny
   * wins" inheritance rule on permissions).
   *
   * Included skills are placed at the front of the result, preserving
   * the order of `criteria.include`. Other skills retain their relative
   * order behind them.
   */
  async ensureIncludedPresent(
    current: Skill[],
    criteria: LoadoutCriteria,
  ): Promise<Skill[]> {
    if (!criteria.include?.length) return current;

    const excludeSet = new Set(criteria.exclude ?? []);
    const effectiveInclude = criteria.include.filter(
      (id) => !excludeSet.has(id),
    );
    if (effectiveInclude.length === 0) return current;

    const currentById = new Map(current.map((s) => [s.id, s]));
    const ordered: Skill[] = [];

    for (const id of effectiveInclude) {
      const existing = currentById.get(id);
      if (existing) {
        ordered.push(existing);
        currentById.delete(id);
        continue;
      }
      // Not in the filtered set — fetch from storage to honor the
      // presence guarantee.
      const fetched = await this.storage.getSkill(id);
      if (fetched) {
        ordered.push(fetched);
      }
      // If the ID doesn't exist in storage at all, silently drop it —
      // there's nothing to include.
    }

    // Append the rest (skills that were in `current` but not in include)
    // in their original order.
    return [...ordered, ...currentById.values()];
  }

  /**
   * Apply limits and sorting
   */
  applyLimits(skills: Skill[], criteria: LoadoutCriteria): Skill[] {
    let result = skills;

    // 'relevance' ordering is handled by applySemanticFilters(), which
    // boosts search-matching skills to the front. No additional sort needed here.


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
      skill.instructions,
    ].join(' ');

    // Rough estimate: 1 token ≈ 4 characters
    return Math.ceil(text.length / 4);
  }
}
