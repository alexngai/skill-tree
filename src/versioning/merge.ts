/**
 * Skill Merging System
 * Advanced merge capabilities with conflict detection, preview, and smart strategies
 */

import type { Skill, TriggerCondition, SkillExample, StorageAdapter } from '../types.js';
import { bumpVersion, type BumpType } from './semver.js';

// =============================================================================
// Types
// =============================================================================

/**
 * Strategy for handling merge conflicts
 */
export type MergeStrategy =
  | 'source' // Use source value
  | 'target' // Use target value
  | 'combine' // Combine both values
  | 'newest' // Use value from newer skill
  | 'longest' // Use longer content
  | 'union' // For arrays, combine unique items
  | 'intersection'; // For arrays, keep only common items

/**
 * Configuration for merging skills
 */
export interface MergeConfig {
  /** Default strategy for text fields */
  textStrategy?: MergeStrategy;
  /** Strategy for trigger conditions */
  triggerStrategy?: MergeStrategy;
  /** Strategy for examples */
  exampleStrategy?: MergeStrategy;
  /** Strategy for tags */
  tagStrategy?: MergeStrategy;
  /** Fields to include in merge (defaults to all) */
  includeFields?: (keyof Skill)[];
  /** Fields to exclude from merge */
  excludeFields?: (keyof Skill)[];
  /** Version bump type (auto-inferred if not specified) */
  bumpType?: BumpType;
  /** Changelog entry */
  changelog?: string;
}

/**
 * A single merge conflict
 */
export interface MergeConflict {
  /** Field with conflict */
  field: keyof Skill;
  /** Value in target skill */
  targetValue: unknown;
  /** Value in source skill */
  sourceValue: unknown;
  /** Suggested resolution */
  suggestion: 'source' | 'target' | 'combine';
  /** Reason for suggestion */
  reason: string;
}

/**
 * Resolution for a conflict
 */
export interface ConflictResolution {
  /** Field being resolved */
  field: keyof Skill;
  /** Resolution strategy */
  resolution: MergeStrategy | 'custom';
  /** Custom value (when resolution is 'custom') */
  customValue?: unknown;
}

/**
 * Preview of merge operation
 */
export interface MergePreview {
  /** Target skill ID */
  targetId: string;
  /** Source skill ID */
  sourceId: string;
  /** Detected conflicts */
  conflicts: MergeConflict[];
  /** Fields that will be modified */
  modifications: Array<{
    field: keyof Skill;
    currentValue: unknown;
    newValue: unknown;
    strategy: MergeStrategy;
  }>;
  /** Resulting skill preview */
  previewSkill: Partial<Skill>;
  /** Suggested version */
  suggestedVersion: string;
  /** Whether any conflicts need resolution */
  hasConflicts: boolean;
}

/**
 * Result of merge operation
 */
export interface MergeResult {
  /** Successfully merged skill */
  skill: Skill;
  /** Conflicts that were resolved */
  resolvedConflicts: MergeConflict[];
  /** Strategy used for each field */
  appliedStrategies: Map<keyof Skill, MergeStrategy>;
  /** Changelog generated */
  changelog: string;
}

/**
 * Suggestion for merging similar skills
 */
export interface MergeSuggestion {
  /** Source skill ID */
  sourceId: string;
  /** Target skill ID */
  targetId: string;
  /** Similarity score */
  similarity: number;
  /** Reason for suggestion */
  reason: string;
  /** Fields that could benefit from merge */
  beneficialFields: (keyof Skill)[];
  /** Potential conflicts */
  potentialConflicts: string[];
}

// =============================================================================
// Default Configuration
// =============================================================================

const DEFAULT_MERGE_CONFIG: Required<Omit<MergeConfig, 'changelog'>> & { changelog?: string } = {
  textStrategy: 'combine',
  triggerStrategy: 'union',
  exampleStrategy: 'union',
  tagStrategy: 'union',
  includeFields: ['solution', 'problem', 'triggerConditions', 'examples', 'tags', 'notes'],
  excludeFields: ['id', 'version', 'createdAt', 'updatedAt', 'metrics', 'source'],
  bumpType: 'minor',
};

// =============================================================================
// SkillMerger Class
// =============================================================================

/**
 * Advanced skill merging with conflict detection and resolution
 */
export class SkillMerger {
  private config: typeof DEFAULT_MERGE_CONFIG;

  constructor(
    private storage: StorageAdapter,
    config: MergeConfig = {}
  ) {
    this.config = {
      ...DEFAULT_MERGE_CONFIG,
      ...config,
    };
  }

  /**
   * Preview a merge without applying it
   */
  async preview(
    targetId: string,
    sourceId: string,
    config: MergeConfig = {}
  ): Promise<MergePreview> {
    const mergeConfig = { ...this.config, ...config };

    const targetSkill = await this.storage.getSkill(targetId);
    const sourceSkill = await this.storage.getSkill(sourceId);

    if (!targetSkill) throw new Error(`Target skill not found: ${targetId}`);
    if (!sourceSkill) throw new Error(`Source skill not found: ${sourceId}`);

    // Detect conflicts
    const conflicts = this.detectConflicts(targetSkill, sourceSkill, mergeConfig);

    // Build modifications preview
    const modifications = this.buildModifications(targetSkill, sourceSkill, mergeConfig);

    // Build preview skill
    const previewSkill = this.buildMergedSkill(
      targetSkill,
      sourceSkill,
      mergeConfig,
      new Map()
    );

    return {
      targetId,
      sourceId,
      conflicts,
      modifications,
      previewSkill,
      suggestedVersion: bumpVersion(targetSkill.version, mergeConfig.bumpType || 'minor'),
      hasConflicts: conflicts.length > 0,
    };
  }

  /**
   * Detect conflicts between two skills
   */
  detectConflicts(
    target: Skill,
    source: Skill,
    config: MergeConfig = {}
  ): MergeConflict[] {
    const mergeConfig = { ...this.config, ...config };
    const conflicts: MergeConflict[] = [];
    const fieldsToCheck = this.getFieldsToMerge(mergeConfig);

    for (const field of fieldsToCheck) {
      const targetValue = target[field];
      const sourceValue = source[field];

      if (this.valuesConflict(targetValue, sourceValue, field)) {
        conflicts.push({
          field,
          targetValue,
          sourceValue,
          ...this.suggestResolution(field, targetValue, sourceValue, target, source),
        });
      }
    }

    return conflicts;
  }

  /**
   * Merge skills with optional conflict resolutions
   */
  async merge(
    targetId: string,
    sourceId: string,
    options: {
      config?: MergeConfig;
      resolutions?: ConflictResolution[];
    } = {}
  ): Promise<MergeResult> {
    const mergeConfig = { ...this.config, ...options.config };

    const targetSkill = await this.storage.getSkill(targetId);
    const sourceSkill = await this.storage.getSkill(sourceId);

    if (!targetSkill) throw new Error(`Target skill not found: ${targetId}`);
    if (!sourceSkill) throw new Error(`Source skill not found: ${sourceId}`);

    // Build resolution map
    const resolutionMap = new Map<keyof Skill, ConflictResolution>();
    for (const resolution of options.resolutions || []) {
      resolutionMap.set(resolution.field, resolution);
    }

    // Detect and handle conflicts
    const conflicts = this.detectConflicts(targetSkill, sourceSkill, mergeConfig);
    const resolvedConflicts: MergeConflict[] = [];
    const appliedStrategies = new Map<keyof Skill, MergeStrategy>();

    // Check for unresolved conflicts
    for (const conflict of conflicts) {
      const resolution = resolutionMap.get(conflict.field);
      if (resolution) {
        resolvedConflicts.push(conflict);
        if (resolution.resolution !== 'custom') {
          appliedStrategies.set(conflict.field, resolution.resolution);
        }
      }
    }

    // Build merged skill
    const mergedUpdates = this.buildMergedSkill(
      targetSkill,
      sourceSkill,
      mergeConfig,
      resolutionMap
    );

    // Track derivation
    mergedUpdates.derivedFrom = [
      ...(targetSkill.derivedFrom || []),
      sourceId,
    ].filter((id, i, arr) => arr.indexOf(id) === i);

    // Create new version
    const newVersion = bumpVersion(
      targetSkill.version,
      mergeConfig.bumpType || 'minor'
    );

    const mergedSkill: Skill = {
      ...targetSkill,
      ...mergedUpdates,
      version: newVersion,
      parentVersion: targetSkill.version,
      updatedAt: new Date(),
    };

    // Save the merged skill
    await this.storage.saveSkill(mergedSkill);

    const changelog =
      mergeConfig.changelog || this.generateChangelog(targetId, sourceId, resolvedConflicts);

    return {
      skill: mergedSkill,
      resolvedConflicts,
      appliedStrategies,
      changelog,
    };
  }

  /**
   * Suggest skills that could benefit from merging
   */
  async suggestMerges(
    skills: Skill[],
    options: {
      minSimilarity?: number;
      maxSuggestions?: number;
    } = {}
  ): Promise<MergeSuggestion[]> {
    const minSimilarity = options.minSimilarity ?? 0.3;
    const maxSuggestions = options.maxSuggestions ?? 10;
    const suggestions: MergeSuggestion[] = [];

    // Compare all pairs
    for (let i = 0; i < skills.length; i++) {
      for (let j = i + 1; j < skills.length; j++) {
        const skillA = skills[i];
        const skillB = skills[j];

        // Skip if one is derived from the other (already related)
        if (
          skillA.derivedFrom?.includes(skillB.id) ||
          skillB.derivedFrom?.includes(skillA.id)
        ) {
          continue;
        }

        const similarity = this.calculateSimilarity(skillA, skillB);
        if (similarity >= minSimilarity) {
          suggestions.push(this.buildMergeSuggestion(skillA, skillB, similarity));
        }
      }
    }

    // Sort by similarity and limit
    return suggestions
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, maxSuggestions);
  }

  /**
   * Update merge configuration
   */
  setConfig(config: MergeConfig): void {
    this.config = { ...this.config, ...config };
  }

  // ===========================================================================
  // Private Helpers
  // ===========================================================================

  private getFieldsToMerge(config: typeof DEFAULT_MERGE_CONFIG): (keyof Skill)[] {
    const include = new Set(config.includeFields);
    const exclude = new Set(config.excludeFields);
    return [...include].filter((f) => !exclude.has(f));
  }

  private valuesConflict(
    targetValue: unknown,
    sourceValue: unknown,
    field: keyof Skill
  ): boolean {
    // No conflict if either is empty
    if (targetValue === undefined || targetValue === null) return false;
    if (sourceValue === undefined || sourceValue === null) return false;

    // Arrays: conflict if both have content but differ
    if (Array.isArray(targetValue) && Array.isArray(sourceValue)) {
      if (targetValue.length === 0 || sourceValue.length === 0) return false;
      // Check if they have different items
      const targetSet = new Set(targetValue.map((v) => JSON.stringify(v)));
      const sourceSet = new Set(sourceValue.map((v) => JSON.stringify(v)));
      // Conflict if source has items not in target
      for (const item of sourceSet) {
        if (!targetSet.has(item)) return true;
      }
      return false;
    }

    // Strings: conflict if both have content and differ
    if (typeof targetValue === 'string' && typeof sourceValue === 'string') {
      if (!targetValue.trim() || !sourceValue.trim()) return false;
      return targetValue !== sourceValue;
    }

    // Objects: conflict if JSON differs
    return JSON.stringify(targetValue) !== JSON.stringify(sourceValue);
  }

  private suggestResolution(
    field: keyof Skill,
    targetValue: unknown,
    sourceValue: unknown,
    target: Skill,
    source: Skill
  ): { suggestion: 'source' | 'target' | 'combine'; reason: string } {
    // For arrays, suggest combining
    if (Array.isArray(targetValue) && Array.isArray(sourceValue)) {
      return {
        suggestion: 'combine',
        reason: 'Both skills have unique items that could be merged',
      };
    }

    // For text fields, compare lengths and dates
    if (typeof targetValue === 'string' && typeof sourceValue === 'string') {
      // Prefer longer content
      if (sourceValue.length > targetValue.length * 1.5) {
        return {
          suggestion: 'source',
          reason: 'Source has significantly more detailed content',
        };
      }
      if (targetValue.length > sourceValue.length * 1.5) {
        return {
          suggestion: 'target',
          reason: 'Target has significantly more detailed content',
        };
      }

      // Prefer newer
      const targetDate = target.updatedAt?.getTime() || 0;
      const sourceDate = source.updatedAt?.getTime() || 0;
      if (sourceDate > targetDate) {
        return {
          suggestion: 'source',
          reason: 'Source was more recently updated',
        };
      }
      if (targetDate > sourceDate) {
        return {
          suggestion: 'target',
          reason: 'Target was more recently updated',
        };
      }

      return {
        suggestion: 'combine',
        reason: 'Both values have comparable content',
      };
    }

    return {
      suggestion: 'target',
      reason: 'Defaulting to target value',
    };
  }

  private buildModifications(
    target: Skill,
    source: Skill,
    config: typeof DEFAULT_MERGE_CONFIG
  ): MergePreview['modifications'] {
    const modifications: MergePreview['modifications'] = [];
    const fields = this.getFieldsToMerge(config);

    for (const field of fields) {
      const currentValue = target[field];
      const sourceValue = source[field];

      if (sourceValue === undefined || sourceValue === null) continue;

      const strategy = this.getStrategyForField(field, config);
      const newValue = this.mergeField(field, currentValue, sourceValue, strategy);

      if (JSON.stringify(newValue) !== JSON.stringify(currentValue)) {
        modifications.push({
          field,
          currentValue,
          newValue,
          strategy,
        });
      }
    }

    return modifications;
  }

  private buildMergedSkill(
    target: Skill,
    source: Skill,
    config: typeof DEFAULT_MERGE_CONFIG,
    resolutions: Map<keyof Skill, ConflictResolution>
  ): Partial<Skill> {
    const updates: Partial<Skill> = {};
    const fields = this.getFieldsToMerge(config);

    for (const field of fields) {
      const targetValue = target[field];
      const sourceValue = source[field];

      // Check for custom resolution
      const resolution = resolutions.get(field);
      if (resolution?.resolution === 'custom' && resolution.customValue !== undefined) {
        (updates as Record<string, unknown>)[field] = resolution.customValue;
        continue;
      }

      // Get strategy (from resolution or config)
      const strategy =
        resolution?.resolution !== 'custom'
          ? resolution?.resolution || this.getStrategyForField(field, config)
          : this.getStrategyForField(field, config);

      (updates as Record<string, unknown>)[field] = this.mergeField(
        field,
        targetValue,
        sourceValue,
        strategy
      );
    }

    return updates;
  }

  private getStrategyForField(
    field: keyof Skill,
    config: typeof DEFAULT_MERGE_CONFIG
  ): MergeStrategy {
    switch (field) {
      case 'triggerConditions':
        return config.triggerStrategy;
      case 'examples':
        return config.exampleStrategy;
      case 'tags':
        return config.tagStrategy;
      default:
        return config.textStrategy;
    }
  }

  private mergeField(
    field: keyof Skill,
    targetValue: unknown,
    sourceValue: unknown,
    strategy: MergeStrategy
  ): unknown {
    // Handle null/undefined
    if (targetValue === undefined || targetValue === null) return sourceValue;
    if (sourceValue === undefined || sourceValue === null) return targetValue;

    // Handle arrays (triggerConditions, examples, tags)
    if (Array.isArray(targetValue) && Array.isArray(sourceValue)) {
      return this.mergeArrays(field, targetValue, sourceValue, strategy);
    }

    // Handle strings
    if (typeof targetValue === 'string' && typeof sourceValue === 'string') {
      return this.mergeStrings(targetValue, sourceValue, strategy);
    }

    // Default: use strategy
    switch (strategy) {
      case 'source':
        return sourceValue;
      case 'target':
        return targetValue;
      default:
        return targetValue;
    }
  }

  private mergeArrays(
    field: keyof Skill,
    target: unknown[],
    source: unknown[],
    strategy: MergeStrategy
  ): unknown[] {
    switch (strategy) {
      case 'source':
        return source;
      case 'target':
        return target;
      case 'union':
      case 'combine': {
        // Deduplicate based on field type
        if (field === 'triggerConditions') {
          return this.mergeTriggerConditions(
            target as TriggerCondition[],
            source as TriggerCondition[]
          );
        }
        if (field === 'examples') {
          return this.mergeExamples(target as SkillExample[], source as SkillExample[]);
        }
        if (field === 'tags') {
          return [...new Set([...(target as string[]), ...(source as string[])])];
        }
        // Generic array union
        const seen = new Set(target.map((v) => JSON.stringify(v)));
        const result = [...target];
        for (const item of source) {
          const key = JSON.stringify(item);
          if (!seen.has(key)) {
            result.push(item);
            seen.add(key);
          }
        }
        return result;
      }
      case 'intersection': {
        const sourceSet = new Set(source.map((v) => JSON.stringify(v)));
        return target.filter((v) => sourceSet.has(JSON.stringify(v)));
      }
      default:
        return target;
    }
  }

  private mergeTriggerConditions(
    target: TriggerCondition[],
    source: TriggerCondition[]
  ): TriggerCondition[] {
    const seen = new Set(target.map((t) => `${t.type}:${t.value}`));
    const merged = [...target];

    for (const trigger of source) {
      const key = `${trigger.type}:${trigger.value}`;
      if (!seen.has(key)) {
        merged.push(trigger);
        seen.add(key);
      }
    }

    return merged;
  }

  private mergeExamples(
    target: SkillExample[],
    source: SkillExample[]
  ): SkillExample[] {
    const seen = new Set(target.map((e) => e.scenario));
    const merged = [...target];

    for (const example of source) {
      if (!seen.has(example.scenario)) {
        merged.push(example);
        seen.add(example.scenario);
      }
    }

    return merged;
  }

  private mergeStrings(
    target: string,
    source: string,
    strategy: MergeStrategy
  ): string {
    switch (strategy) {
      case 'source':
        return source;
      case 'target':
        return target;
      case 'combine':
        if (!target.trim()) return source;
        if (!source.trim()) return target;
        return `${target}\n\n---\n\n${source}`;
      case 'longest':
        return target.length >= source.length ? target : source;
      default:
        return target;
    }
  }

  private calculateSimilarity(skillA: Skill, skillB: Skill): number {
    let score = 0;
    let weights = 0;

    // Tag overlap (weight: 3)
    const tagsA = new Set(skillA.tags);
    const tagsB = new Set(skillB.tags);
    const tagUnion = new Set([...tagsA, ...tagsB]);
    const tagIntersection = [...tagsA].filter((t) => tagsB.has(t));
    if (tagUnion.size > 0) {
      score += (tagIntersection.length / tagUnion.size) * 3;
      weights += 3;
    }

    // Trigger type overlap (weight: 2)
    const triggersA = new Set(skillA.triggerConditions.map((t) => t.type));
    const triggersB = new Set(skillB.triggerConditions.map((t) => t.type));
    const triggerUnion = new Set([...triggersA, ...triggersB]);
    const triggerIntersection = [...triggersA].filter((t) => triggersB.has(t));
    if (triggerUnion.size > 0) {
      score += (triggerIntersection.length / triggerUnion.size) * 2;
      weights += 2;
    }

    // Problem similarity via word overlap (weight: 2)
    const wordsA = new Set(
      (skillA.problem || '').toLowerCase().split(/\s+/).filter((w) => w.length > 3)
    );
    const wordsB = new Set(
      (skillB.problem || '').toLowerCase().split(/\s+/).filter((w) => w.length > 3)
    );
    const wordUnion = new Set([...wordsA, ...wordsB]);
    const wordIntersection = [...wordsA].filter((w) => wordsB.has(w));
    if (wordUnion.size > 0) {
      score += (wordIntersection.length / wordUnion.size) * 2;
      weights += 2;
    }

    return weights > 0 ? score / weights : 0;
  }

  private buildMergeSuggestion(
    skillA: Skill,
    skillB: Skill,
    similarity: number
  ): MergeSuggestion {
    const beneficialFields: (keyof Skill)[] = [];
    const potentialConflicts: string[] = [];

    // Check which fields could benefit from merging
    if (skillA.triggerConditions.length !== skillB.triggerConditions.length) {
      beneficialFields.push('triggerConditions');
    }
    if (skillA.examples.length !== skillB.examples.length) {
      beneficialFields.push('examples');
    }
    if (skillA.tags.length !== skillB.tags.length) {
      beneficialFields.push('tags');
    }

    // Check for potential conflicts
    if (skillA.solution && skillB.solution && skillA.solution !== skillB.solution) {
      potentialConflicts.push('Different solutions - manual review needed');
    }
    if (skillA.problem && skillB.problem && skillA.problem !== skillB.problem) {
      potentialConflicts.push('Different problem descriptions');
    }

    // Determine merge direction (newer/more complete should be target)
    const aScore = this.calculateCompleteness(skillA);
    const bScore = this.calculateCompleteness(skillB);
    const [source, target] = aScore < bScore ? [skillA, skillB] : [skillB, skillA];

    // Build reason
    const reasons: string[] = [];
    const tagOverlap = skillA.tags.filter((t) => skillB.tags.includes(t));
    if (tagOverlap.length > 0) {
      reasons.push(`Share tags: ${tagOverlap.join(', ')}`);
    }
    if (beneficialFields.includes('examples')) {
      reasons.push('Could combine examples');
    }
    if (beneficialFields.includes('triggerConditions')) {
      reasons.push('Could combine trigger conditions');
    }

    return {
      sourceId: source.id,
      targetId: target.id,
      similarity,
      reason: reasons.join('; ') || 'Similar content detected',
      beneficialFields,
      potentialConflicts,
    };
  }

  private calculateCompleteness(skill: Skill): number {
    let score = 0;
    if (skill.problem) score += 1;
    if (skill.solution) score += 2;
    if (skill.verification) score += 1;
    if (skill.notes) score += 0.5;
    score += skill.triggerConditions.length * 0.5;
    score += skill.examples.length;
    score += skill.tags.length * 0.2;
    return score;
  }

  private generateChangelog(
    targetId: string,
    sourceId: string,
    resolvedConflicts: MergeConflict[]
  ): string {
    const lines = [`Merged from ${sourceId}`];

    if (resolvedConflicts.length > 0) {
      lines.push('');
      lines.push('Resolved conflicts:');
      for (const conflict of resolvedConflicts) {
        lines.push(`- ${conflict.field}: ${conflict.reason}`);
      }
    }

    return lines.join('\n');
  }
}

/**
 * Create a skill merger instance
 */
export function createSkillMerger(
  storage: StorageAdapter,
  config?: MergeConfig
): SkillMerger {
  return new SkillMerger(storage, config);
}
