/**
 * Skill Composer
 * Combines atomic skills into compound skills
 */

import type { Skill, StorageAdapter } from '../types.js';
import { SemanticMatcher, SimpleHashEmbedding, type EmbeddingProvider } from '../matching/index.js';
import { DependencyGraph, type DependencyType, type GraphEdge } from './dependency-graph.js';
import type {
  CompoundSkill,
  SkillComponent,
  CompositionMode,
  ExecutionOrder,
} from './types.js';
import { isCompoundSkill } from './types.js';

/**
 * Configuration for the skill composer
 */
export interface ComposerConfig {
  /** Storage adapter for loading skills */
  storage?: StorageAdapter;
  /** Embedding provider for similarity detection */
  embeddingProvider?: EmbeddingProvider;
  /** Similarity threshold for suggestions */
  suggestionThreshold?: number;
  /** Maximum depth for transitive dependencies */
  maxDependencyDepth?: number;
}

/**
 * Result of a composition operation
 */
export interface CompositionResult {
  /** Whether composition was successful */
  success: boolean;
  /** The composed skill (if successful) */
  skill?: CompoundSkill;
  /** Conflicts detected */
  conflicts: CompositionConflict[];
  /** Warnings (non-blocking issues) */
  warnings: string[];
  /** Missing dependencies */
  missingDependencies: string[];
}

/**
 * A conflict detected during composition
 */
export interface CompositionConflict {
  /** Type of conflict */
  type: 'direct' | 'transitive' | 'version' | 'trigger-overlap';
  /** First skill involved */
  skillId1: string;
  /** Second skill involved */
  skillId2: string;
  /** Description of the conflict */
  description: string;
  /** Severity: error blocks composition, warning allows it */
  severity: 'error' | 'warning';
}

/**
 * A suggestion for skill composition
 */
export interface CompositionSuggestion {
  /** Suggested skills to compose */
  skillIds: string[];
  /** Suggested composition mode */
  mode: CompositionMode;
  /** Confidence score (0-1) */
  confidence: number;
  /** Reason for the suggestion */
  reason: string;
  /** Expected benefit */
  benefit?: string;
}

/**
 * Skill composer for creating compound skills
 */
export class SkillComposer {
  private config: Required<Omit<ComposerConfig, 'storage'>> & { storage?: StorageAdapter };
  private graph: DependencyGraph;
  private matcher: SemanticMatcher;
  private skillCache = new Map<string, Skill>();

  constructor(config: ComposerConfig = {}) {
    this.config = {
      storage: config.storage,
      embeddingProvider: config.embeddingProvider || new SimpleHashEmbedding(),
      suggestionThreshold: config.suggestionThreshold ?? 0.6,
      maxDependencyDepth: config.maxDependencyDepth ?? 10,
    };

    this.graph = new DependencyGraph();
    this.matcher = new SemanticMatcher({
      embeddingProvider: this.config.embeddingProvider,
      similarityThreshold: this.config.suggestionThreshold,
    });
  }

  /**
   * Compose multiple skills into a compound skill
   */
  async compose(
    skillIds: string[],
    options: {
      name: string;
      description?: string;
      mode?: CompositionMode;
      executionOrder?: ExecutionOrder;
      stopOnFailure?: boolean;
    }
  ): Promise<CompositionResult> {
    const conflicts: CompositionConflict[] = [];
    const warnings: string[] = [];
    const missingDependencies: string[] = [];

    // Load skills
    const skills: Skill[] = [];
    for (const id of skillIds) {
      const skill = await this.getSkill(id);
      if (!skill) {
        missingDependencies.push(id);
        continue;
      }
      skills.push(skill);
    }

    if (missingDependencies.length > 0) {
      return {
        success: false,
        conflicts,
        warnings,
        missingDependencies,
      };
    }

    // Check for conflicts
    const detectedConflicts = this.detectConflicts(skills);
    conflicts.push(...detectedConflicts);

    // Check for blocking conflicts
    const blockingConflicts = conflicts.filter((c) => c.severity === 'error');
    if (blockingConflicts.length > 0) {
      return {
        success: false,
        conflicts,
        warnings,
        missingDependencies,
      };
    }

    // Add warnings for non-blocking conflicts
    for (const conflict of conflicts.filter((c) => c.severity === 'warning')) {
      warnings.push(conflict.description);
    }

    // Check dependencies
    const depCheck = this.graph.checkDependenciesSatisfied(skillIds);
    if (!depCheck.satisfied) {
      warnings.push(
        `Missing optional dependencies: ${depCheck.missing.join(', ')}`
      );
    }

    // Determine execution order
    const orderedIds =
      options.mode === 'sequential'
        ? this.getExecutionOrder(skillIds, options.executionOrder)
        : skillIds;

    // Create components
    const components: SkillComponent[] = orderedIds.map((id, index) => ({
      skillId: id,
      priority: index,
    }));

    // Create compound skill
    const compoundSkill: CompoundSkill = {
      id: this.generateId(options.name),
      name: options.name,
      description: options.description || this.generateDescription(skills),
      problem: this.mergeProblemStatements(skills),
      triggerConditions: this.mergeTriggerConditions(skills),
      solution: this.generateSolutionSteps(skills, options.mode || 'sequential'),
      verification: this.mergeVerifications(skills),
      examples: [],
      notes: `Composed from: ${skillIds.join(', ')}`,
      author: 'skill-composer',
      tags: this.mergeTags(skills),
      version: '1.0.0',
      status: 'draft',
      metrics: {
        usageCount: 0,
        successRate: 0,
        feedbackScores: [],
      },
      source: {
        type: 'composed',
        importedAt: new Date(),
      },
      createdAt: new Date(),
      updatedAt: new Date(),
      derivedFrom: skillIds,
      isCompound: true,
      composition: {
        mode: options.mode || 'sequential',
        executionOrder: options.executionOrder,
        components,
        stopOnFailure: options.stopOnFailure ?? true,
      },
    };

    return {
      success: true,
      skill: compoundSkill,
      conflicts,
      warnings,
      missingDependencies,
    };
  }

  /**
   * Decompose a compound skill into its components
   */
  async decompose(skill: CompoundSkill): Promise<Skill[]> {
    const skills: Skill[] = [];

    for (const component of skill.composition.components) {
      const componentSkill = await this.getSkill(
        component.skillId,
        component.version
      );
      if (componentSkill) {
        skills.push(componentSkill);
      }
    }

    return skills;
  }

  /**
   * Add a dependency relationship between skills
   */
  addDependency(
    fromId: string,
    toId: string,
    type: DependencyType,
    options?: { required?: boolean; description?: string }
  ): void {
    this.graph.addDependency(fromId, toId, type, options);
  }

  /**
   * Remove a dependency relationship
   */
  removeDependency(fromId: string, toId: string, type?: DependencyType): void {
    this.graph.removeDependency(fromId, toId, type);
  }

  /**
   * Get dependencies for a skill
   */
  getDependencies(skillId: string): GraphEdge[] {
    return this.graph.getDependencies(skillId);
  }

  /**
   * Get skills that depend on this skill
   */
  getDependents(skillId: string): GraphEdge[] {
    return this.graph.getDependents(skillId);
  }

  /**
   * Detect conflicts between skills
   */
  detectConflicts(skills: Skill[]): CompositionConflict[] {
    const conflicts: CompositionConflict[] = [];

    for (let i = 0; i < skills.length; i++) {
      for (let j = i + 1; j < skills.length; j++) {
        const skill1 = skills[i];
        const skill2 = skills[j];

        // Check explicit conflicts in graph
        if (this.graph.hasConflict(skill1.id, skill2.id)) {
          conflicts.push({
            type: 'direct',
            skillId1: skill1.id,
            skillId2: skill2.id,
            description: `Skills "${skill1.name}" and "${skill2.name}" have declared conflicts`,
            severity: 'error',
          });
        }

        // Check trigger condition overlaps
        const triggerOverlap = this.checkTriggerOverlap(skill1, skill2);
        if (triggerOverlap) {
          conflicts.push({
            type: 'trigger-overlap',
            skillId1: skill1.id,
            skillId2: skill2.id,
            description: `Skills have overlapping trigger conditions: ${triggerOverlap}`,
            severity: 'warning',
          });
        }
      }
    }

    return conflicts;
  }

  /**
   * Validate a composition without creating it
   */
  async validateComposition(skillIds: string[]): Promise<{
    valid: boolean;
    conflicts: CompositionConflict[];
    missingDependencies: string[];
    warnings: string[];
  }> {
    const skills: Skill[] = [];
    const missingDependencies: string[] = [];
    const warnings: string[] = [];

    for (const id of skillIds) {
      const skill = await this.getSkill(id);
      if (!skill) {
        missingDependencies.push(id);
      } else {
        skills.push(skill);
      }
    }

    const conflicts = this.detectConflicts(skills);
    const blockingConflicts = conflicts.filter((c) => c.severity === 'error');

    // Check for cycles
    const cycleResult = this.graph.detectCycle();
    if (cycleResult.hasCycle) {
      warnings.push(
        `Circular dependency detected: ${cycleResult.cycle?.join(' -> ')}`
      );
    }

    return {
      valid: blockingConflicts.length === 0 && missingDependencies.length === 0,
      conflicts,
      missingDependencies,
      warnings,
    };
  }

  /**
   * Suggest skill compositions based on usage patterns and similarity
   */
  async suggestCompositions(
    skills: Skill[],
    options?: {
      maxSuggestions?: number;
      minConfidence?: number;
    }
  ): Promise<CompositionSuggestion[]> {
    const suggestions: CompositionSuggestion[] = [];
    const maxSuggestions = options?.maxSuggestions ?? 5;
    const minConfidence = options?.minConfidence ?? this.config.suggestionThreshold;

    // Find skills with similar problems/triggers
    for (let i = 0; i < skills.length; i++) {
      const similar = await this.matcher.findSimilar(skills[i], skills, {
        threshold: minConfidence,
        maxResults: 3,
      });

      for (const match of similar) {
        if (match.skill.id === skills[i].id) continue;

        // Check if they're already suggested
        const existing = suggestions.find(
          (s) =>
            s.skillIds.includes(skills[i].id) &&
            s.skillIds.includes(match.skill.id)
        );
        if (existing) continue;

        // Determine best composition mode
        const mode = this.suggestCompositionMode(skills[i], match.skill);

        suggestions.push({
          skillIds: [skills[i].id, match.skill.id],
          mode,
          confidence: match.similarity,
          reason: `Similar ${this.getSimilarityReason(skills[i], match.skill)}`,
          benefit: this.estimateBenefit(skills[i], match.skill, mode),
        });
      }
    }

    // Find skills that commonly occur together (via dependencies)
    const dependencyPairs = this.findCommonDependencyPairs(skills);
    for (const pair of dependencyPairs) {
      const existing = suggestions.find(
        (s) => s.skillIds.includes(pair[0]) && s.skillIds.includes(pair[1])
      );
      if (!existing) {
        suggestions.push({
          skillIds: pair,
          mode: 'sequential',
          confidence: 0.7,
          reason: 'Frequently used together based on dependency patterns',
          benefit: 'Streamlined workflow',
        });
      }
    }

    // Sort by confidence and limit
    return suggestions
      .sort((a, b) => b.confidence - a.confidence)
      .slice(0, maxSuggestions);
  }

  /**
   * Index skills from storage for composition suggestions
   */
  async indexFromStorage(storage: StorageAdapter): Promise<number> {
    const skills = await storage.listSkills();

    for (const skill of skills) {
      this.graph.addSkill(skill);
      this.skillCache.set(skill.id, skill);

      // Add dependencies from derivedFrom
      if (skill.derivedFrom) {
        for (const parentId of skill.derivedFrom) {
          this.graph.addDependency(skill.id, parentId, 'extends');
        }
      }
    }

    await this.matcher.indexSkills(skills);
    return skills.length;
  }

  /**
   * Get dependency graph
   */
  getGraph(): DependencyGraph {
    return this.graph;
  }

  /**
   * Clear caches and graph
   */
  clear(): void {
    this.graph.clear();
    this.skillCache.clear();
    this.matcher.clearCache();
  }

  // ===========================================================================
  // Private helpers
  // ===========================================================================

  private async getSkill(id: string, version?: string): Promise<Skill | null> {
    // Check cache first
    const cacheKey = version ? `${id}@${version}` : id;
    if (this.skillCache.has(cacheKey)) {
      return this.skillCache.get(cacheKey)!;
    }

    // Load from storage
    if (this.config.storage) {
      const skill = await this.config.storage.getSkill(id, version);
      if (skill) {
        this.skillCache.set(cacheKey, skill);
        return skill;
      }
    }

    return null;
  }

  private generateId(name: string): string {
    return name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
  }

  private generateDescription(skills: Skill[]): string {
    return `Combines: ${skills.map((s) => s.name).join(', ')}`;
  }

  private mergeProblemStatements(skills: Skill[]): string {
    const problems = skills.map((s) => `- ${s.problem}`);
    return `This compound skill addresses:\n${problems.join('\n')}`;
  }

  private mergeTriggerConditions(
    skills: Skill[]
  ): Skill['triggerConditions'] {
    const seen = new Set<string>();
    const triggers: Skill['triggerConditions'] = [];

    for (const skill of skills) {
      for (const trigger of skill.triggerConditions) {
        const key = `${trigger.type}:${trigger.value}`;
        if (!seen.has(key)) {
          seen.add(key);
          triggers.push(trigger);
        }
      }
    }

    return triggers;
  }

  private generateSolutionSteps(
    skills: Skill[],
    mode: CompositionMode
  ): string {
    const steps: string[] = [];

    switch (mode) {
      case 'sequential':
        steps.push('Execute the following skills in order:');
        skills.forEach((s, i) => {
          steps.push(`\n## Step ${i + 1}: ${s.name}\n${s.solution}`);
        });
        break;

      case 'parallel':
        steps.push('Execute the following skills (can be done in parallel):');
        skills.forEach((s) => {
          steps.push(`\n## ${s.name}\n${s.solution}`);
        });
        break;

      case 'conditional':
        steps.push('Execute skills based on conditions:');
        skills.forEach((s) => {
          const triggers = s.triggerConditions
            .map((t) => t.value)
            .join(' OR ');
          steps.push(`\n## If ${triggers}:\n${s.solution}`);
        });
        break;

      case 'fallback':
        steps.push('Try skills in order until one succeeds:');
        skills.forEach((s, i) => {
          steps.push(`\n## Option ${i + 1}: ${s.name}\n${s.solution}`);
        });
        break;
    }

    return steps.join('\n');
  }

  private mergeVerifications(skills: Skill[]): string {
    const verifications = skills.map(
      (s) => `- ${s.name}: ${s.verification}`
    );
    return `Verify all components:\n${verifications.join('\n')}`;
  }

  private mergeTags(skills: Skill[]): string[] {
    const tags = new Set<string>();
    for (const skill of skills) {
      for (const tag of skill.tags) {
        tags.add(tag);
      }
    }
    tags.add('compound');
    return Array.from(tags);
  }

  private getExecutionOrder(
    skillIds: string[],
    order?: ExecutionOrder
  ): string[] {
    switch (order) {
      case 'dependency':
        return this.graph.getTopologicalOrder(skillIds);
      case 'priority':
        // Would need priority info, default to original order
        return skillIds;
      case 'fixed':
      default:
        return skillIds;
    }
  }

  private checkTriggerOverlap(skill1: Skill, skill2: Skill): string | null {
    const triggers1 = skill1.triggerConditions.map((t) => t.value.toLowerCase());
    const triggers2 = skill2.triggerConditions.map((t) => t.value.toLowerCase());

    for (const t1 of triggers1) {
      for (const t2 of triggers2) {
        if (t1 === t2 || t1.includes(t2) || t2.includes(t1)) {
          return t1;
        }
      }
    }

    return null;
  }

  private suggestCompositionMode(skill1: Skill, skill2: Skill): CompositionMode {
    // If one skill's solution mentions the other's problem, they're sequential
    if (
      skill1.solution.toLowerCase().includes(skill2.problem.toLowerCase().slice(0, 20)) ||
      skill2.solution.toLowerCase().includes(skill1.problem.toLowerCase().slice(0, 20))
    ) {
      return 'sequential';
    }

    // If they have completely different trigger conditions, they might be conditional
    const overlap = this.checkTriggerOverlap(skill1, skill2);
    if (!overlap) {
      return 'conditional';
    }

    // If they address similar problems, they might be fallbacks
    return 'fallback';
  }

  private getSimilarityReason(skill1: Skill, skill2: Skill): string {
    // Check what makes them similar
    const reasons: string[] = [];

    // Check problem similarity
    const problem1Words = new Set(skill1.problem.toLowerCase().split(/\s+/));
    const problem2Words = new Set(skill2.problem.toLowerCase().split(/\s+/));
    const problemOverlap = [...problem1Words].filter((w) => problem2Words.has(w));
    if (problemOverlap.length > 3) {
      reasons.push('problem statements');
    }

    // Check tag overlap
    const tagOverlap = skill1.tags.filter((t) => skill2.tags.includes(t));
    if (tagOverlap.length > 0) {
      reasons.push(`tags (${tagOverlap.join(', ')})`);
    }

    // Check trigger overlap
    if (this.checkTriggerOverlap(skill1, skill2)) {
      reasons.push('trigger conditions');
    }

    return reasons.length > 0 ? reasons.join(', ') : 'content';
  }

  private estimateBenefit(
    skill1: Skill,
    skill2: Skill,
    mode: CompositionMode
  ): string {
    switch (mode) {
      case 'sequential':
        return 'Combined workflow reduces manual steps';
      case 'parallel':
        return 'Parallel execution saves time';
      case 'conditional':
        return 'Smart routing to appropriate skill';
      case 'fallback':
        return 'Increased reliability with backup options';
      default:
        return 'Unified skill management';
    }
  }

  private findCommonDependencyPairs(skills: Skill[]): string[][] {
    const pairs: string[][] = [];
    const skillIds = new Set(skills.map((s) => s.id));

    for (const skill of skills) {
      const deps = this.graph.getDependencies(skill.id);
      for (const dep of deps) {
        if (skillIds.has(dep.to) && dep.type !== 'conflicts') {
          pairs.push([skill.id, dep.to]);
        }
      }
    }

    return pairs;
  }
}
