/**
 * Naive Learning Provider
 *
 * Wraps skill-tree's built-in extraction logic as a LearningProvider.
 * This provides a baseline implementation that works without external dependencies.
 *
 * @packageDocumentation
 */

import type { Trajectory, LLMProvider, ExtractionResult, Skill } from '../../types.js';
import type {
  LearningProvider,
  LearningCandidate,
  AnalyzeOptions,
  AnalyzeResult,
  NaiveProviderConfig,
  StepAttribution,
  SkillContent,
  TriggerSpec,
  ExampleSpec,
  ProviderCapabilities,
  LearningKind,
} from '../types.js';
import { ManualExtractor } from '../../extraction/manual.js';
import { AutomaticExtractor } from '../../extraction/automatic.js';

/**
 * Credit assignment strategy for attributing learning to trajectory steps
 */
type CreditStrategy = 'simple' | 'uniform' | 'llm';

/**
 * Naive learning provider using skill-tree's built-in extractors.
 *
 * Features:
 * - Manual extraction (no LLM required)
 * - Automatic extraction (requires LLM provider)
 * - Simple credit assignment strategies
 * - Quality gate integration
 *
 * This is a non-accumulating provider that returns results immediately.
 * It does not support outcome feedback or persistent state.
 */
export class NaiveLearningProvider implements LearningProvider {
  readonly name = 'naive';
  readonly description =
    'Built-in extraction using heuristics and optional LLM analysis';

  readonly capabilities: ProviderCapabilities = {
    accumulating: false,
    feedbackEnabled: false,
    persistent: false,
    supportedKinds: ['skill', 'strategy', 'pattern', 'error-fix'] as LearningKind[],
  };

  private manualExtractor: ManualExtractor;
  private automaticExtractor: AutomaticExtractor;
  private config: Omit<Required<NaiveProviderConfig>, 'llmProvider'> & {
    llmProvider: LLMProvider | null;
  };

  constructor(config?: NaiveProviderConfig) {
    this.config = {
      llmProvider: config?.llmProvider ?? null,
      minConfidence: config?.minConfidence ?? 0.6,
      runQualityGates: config?.runQualityGates ?? true,
      creditStrategy: config?.creditStrategy ?? 'simple',
    };

    this.manualExtractor = new ManualExtractor();
    this.automaticExtractor = new AutomaticExtractor({
      llmProvider: this.config.llmProvider || undefined,
      minConfidence: this.config.minConfidence,
    });
  }

  /**
   * Set or update the LLM provider
   */
  setLLMProvider(provider: LLMProvider): void {
    this.config.llmProvider = provider;
    this.automaticExtractor.setLLMProvider(provider);
  }

  /**
   * Analyze a trajectory and extract learning candidates
   */
  async analyze(
    trajectory: Trajectory,
    options?: AnalyzeOptions
  ): Promise<AnalyzeResult> {
    const startTime = Date.now();
    const candidates: LearningCandidate[] = [];
    const kinds = options?.kinds ?? ['skill'];

    // Determine which extractor to use
    const useAutomatic = this.config.llmProvider != null;

    let results: ExtractionResult[];

    if (useAutomatic) {
      // Use LLM-powered automatic extraction
      results = await this.automaticExtractor.extract(trajectory, {
        turnRange: options?.turnRange,
        minConfidence: options?.minConfidence ?? this.config.minConfidence,
        skipValidation: options?.skipValidation ?? !this.config.runQualityGates,
        context: options?.context,
      });
    } else {
      // Fall back to manual/heuristic extraction
      results = await this.manualExtractor.extract(trajectory, {
        turnRange: options?.turnRange,
        skipValidation: options?.skipValidation ?? !this.config.runQualityGates,
        context: options?.context,
      });
    }

    // Convert extraction results to learning candidates
    for (const result of results) {
      if (!result.success || !result.skill) continue;

      // Filter by requested kinds
      const kind = this.inferKind(result.skill);
      if (!kinds.includes(kind)) continue;

      const candidate = this.extractionResultToCandidate(result, trajectory);
      candidates.push(candidate);
    }

    return {
      candidates,
      // Naive provider doesn't produce updates, demotions, or anti-patterns
      metadata: {
        trajectoriesAnalyzed: 1,
        durationMs: Date.now() - startTime,
      },
    };
  }

  /**
   * Batch analysis - runs individual analysis on each trajectory.
   * A more sophisticated provider could do cross-trajectory pattern detection.
   */
  async analyzeBatch(
    trajectories: Trajectory[],
    options?: AnalyzeOptions
  ): Promise<AnalyzeResult> {
    const startTime = Date.now();
    const allCandidates: LearningCandidate[] = [];

    for (const trajectory of trajectories) {
      const result = await this.analyze(trajectory, options);
      allCandidates.push(...result.candidates);
    }

    // Basic deduplication by ID
    const deduplicated = this.deduplicateCandidates(allCandidates);

    return {
      candidates: deduplicated,
      metadata: {
        trajectoriesAnalyzed: trajectories.length,
        durationMs: Date.now() - startTime,
      },
    };
  }

  /**
   * Check if a candidate is a duplicate based on name/content similarity
   */
  isDuplicate(
    candidate: LearningCandidate,
    existing: LearningCandidate[]
  ): boolean {
    // Check for exact ID match
    if (existing.some((e) => e.id === candidate.id)) {
      return true;
    }

    // Check for high name similarity
    const normalizedName = this.normalizeName(candidate.name);
    for (const e of existing) {
      if (this.normalizeName(e.name) === normalizedName) {
        return true;
      }
    }

    return false;
  }

  /**
   * Compute similarity between two candidates (basic implementation)
   */
  computeSimilarity(a: LearningCandidate, b: LearningCandidate): number {
    // Different kinds = low similarity
    if (a.kind !== b.kind) return 0.1;

    // Compare names
    const nameA = this.normalizeName(a.name);
    const nameB = this.normalizeName(b.name);
    const nameSimilarity = this.jaccardSimilarity(
      nameA.split('-'),
      nameB.split('-')
    );

    // Compare content (simplified)
    let contentSimilarity = 0;
    if (a.content.kind === 'skill' && b.content.kind === 'skill') {
      const aWords = this.tokenize(a.content.problem + ' ' + a.content.solution);
      const bWords = this.tokenize(b.content.problem + ' ' + b.content.solution);
      contentSimilarity = this.jaccardSimilarity(aWords, bWords);
    }

    // Weighted average
    return nameSimilarity * 0.3 + contentSimilarity * 0.7;
  }

  // ==========================================================================
  // Private Methods
  // ==========================================================================

  /**
   * Convert an ExtractionResult to a LearningCandidate
   */
  private extractionResultToCandidate(
    result: ExtractionResult,
    trajectory: Trajectory
  ): LearningCandidate {
    const skill = result.skill!;
    const turnRange = result.sourceTrajectory.turnRange;

    return {
      kind: this.inferKind(skill),
      id: skill.id,
      name: skill.name,
      content: this.skillToContent(skill),
      confidence: result.confidence,
      attribution: this.computeAttribution(trajectory, turnRange),
      source: {
        provider: this.name,
        trajectoryId: trajectory.sessionId,
        turnRange,
        extractedAt: new Date(),
        metadata: {
          gateResults: result.gateResults,
          extractionMode: this.config.llmProvider ? 'automatic' : 'manual',
        },
      },
      tags: skill.tags,
      reasoning: result.failureReason,
    };
  }

  /**
   * Convert a Skill to LearningContent
   */
  private skillToContent(skill: Skill): SkillContent {
    return {
      kind: 'skill',
      problem: skill.problem,
      solution: skill.solution,
      verification: skill.verification,
      triggers: skill.triggerConditions.map(
        (t): TriggerSpec => ({
          type: t.type,
          value: t.value,
          description: t.description,
        })
      ),
      examples: skill.examples.map(
        (e): ExampleSpec => ({
          scenario: e.scenario,
          before: e.before,
          after: e.after,
        })
      ),
    };
  }

  /**
   * Infer the kind of learning from a skill
   */
  private inferKind(skill: Skill): LearningCandidate['kind'] {
    // Check if it's more of an error fix pattern
    const hasErrorTriggers = skill.triggerConditions.some(
      (t) => t.type === 'error'
    );
    if (hasErrorTriggers && skill.problem.toLowerCase().includes('error')) {
      return 'error-fix';
    }

    // Check if it's more of a strategy (abstract reasoning)
    if (
      skill.solution.toLowerCase().includes('approach') ||
      skill.solution.toLowerCase().includes('strategy') ||
      skill.solution.toLowerCase().includes('when you see')
    ) {
      return 'strategy';
    }

    // Default to skill
    return 'skill';
  }

  /**
   * Compute step attribution using the configured strategy
   */
  private computeAttribution(
    trajectory: Trajectory,
    turnRange: [number, number]
  ): StepAttribution[] {
    const [start, end] = turnRange;
    const turns = trajectory.turns.slice(start, end + 1);

    switch (this.config.creditStrategy) {
      case 'simple':
        return this.simpleCredit(turns, start);
      case 'uniform':
        return this.uniformCredit(turns, start);
      case 'llm':
        // LLM-based credit would require async, return simple for now
        return this.simpleCredit(turns, start);
      default:
        return this.simpleCredit(turns, start);
    }
  }

  /**
   * Simple credit assignment: exponential decay from end.
   * Last step gets most credit, earlier steps get less.
   */
  private simpleCredit(
    turns: Trajectory['turns'],
    startOffset: number
  ): StepAttribution[] {
    const attributions: StepAttribution[] = [];
    const n = turns.length;

    for (let i = 0; i < n; i++) {
      const turn = turns[i];
      // Skip system turns, they don't contribute to learning
      if (turn.role === 'system') continue;

      // Exponential decay: last turn = 1.0, earlier = 0.5^distance
      const distanceFromEnd = n - 1 - i;
      const score = Math.pow(0.7, distanceFromEnd);

      // Boost turns with tool calls (they represent action)
      const hasToolCalls = turn.toolCalls && turn.toolCalls.length > 0;
      const boostedScore = hasToolCalls ? Math.min(1, score * 1.3) : score;

      attributions.push({
        turnIndex: startOffset + i,
        score: Math.round(boostedScore * 100) / 100,
        reasoning: this.getAttributionReasoning(turn, boostedScore),
      });
    }

    return attributions;
  }

  /**
   * Uniform credit assignment: all steps get equal credit.
   */
  private uniformCredit(
    turns: Trajectory['turns'],
    startOffset: number
  ): StepAttribution[] {
    const nonSystemTurns = turns.filter((t) => t.role !== 'system');
    const score = 1 / nonSystemTurns.length;

    return turns
      .map((turn, i) => {
        if (turn.role === 'system') return null;
        return {
          turnIndex: startOffset + i,
          score: Math.round(score * 100) / 100,
        };
      })
      .filter((a): a is StepAttribution => a !== null);
  }

  /**
   * Generate reasoning for attribution
   */
  private getAttributionReasoning(
    turn: Trajectory['turns'][0],
    score: number
  ): string {
    const reasons: string[] = [];

    if (score >= 0.8) {
      reasons.push('High impact (near end of solution)');
    } else if (score >= 0.5) {
      reasons.push('Medium impact');
    } else {
      reasons.push('Lower impact (early in trajectory)');
    }

    if (turn.toolCalls && turn.toolCalls.length > 0) {
      const toolNames = turn.toolCalls.map((t) => t.name).join(', ');
      reasons.push(`Used tools: ${toolNames}`);
    }

    if (turn.toolResults?.some((r) => !r.success)) {
      reasons.push('Encountered and handled errors');
    }

    return reasons.join('. ');
  }

  /**
   * Deduplicate candidates by ID
   */
  private deduplicateCandidates(
    candidates: LearningCandidate[]
  ): LearningCandidate[] {
    const seen = new Map<string, LearningCandidate>();

    for (const candidate of candidates) {
      const existing = seen.get(candidate.id);
      if (!existing || candidate.confidence > existing.confidence) {
        seen.set(candidate.id, candidate);
      }
    }

    return Array.from(seen.values());
  }

  /**
   * Normalize a name for comparison
   */
  private normalizeName(name: string): string {
    return name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
  }

  /**
   * Tokenize text into words
   */
  private tokenize(text: string): string[] {
    return text
      .toLowerCase()
      .split(/\W+/)
      .filter((w) => w.length > 2);
  }

  /**
   * Compute Jaccard similarity between two arrays
   */
  private jaccardSimilarity(a: string[], b: string[]): number {
    const setA = new Set(a);
    const setB = new Set(b);
    const intersection = new Set([...setA].filter((x) => setB.has(x)));
    const union = new Set([...setA, ...setB]);
    return union.size === 0 ? 0 : intersection.size / union.size;
  }
}

/**
 * Create a naive learning provider with the given configuration
 */
export function createNaiveProvider(
  config?: NaiveProviderConfig
): NaiveLearningProvider {
  return new NaiveLearningProvider(config);
}
