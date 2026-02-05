/**
 * Base skill extractor
 */

import type {
  Skill,
  Trajectory,
  ExtractionConfig,
  ExtractionResult,
  QualityGate,
  SkillMetrics,
  SkillSource,
  SkillServingMetadata,
  ExpandTriggerConfig,
} from '../types.js';
import { QualityGateEvaluator, DEFAULT_QUALITY_GATES } from './quality-gates.js';

/**
 * Abstract base class for skill extractors
 */
export abstract class BaseExtractor {
  protected config: ExtractionConfig;
  protected gateEvaluator: QualityGateEvaluator;

  constructor(config?: Partial<ExtractionConfig>) {
    this.config = {
      mode: config?.mode || 'manual',
      qualityGates: config?.qualityGates || DEFAULT_QUALITY_GATES,
      minConfidence: config?.minConfidence ?? 0.6,
      llmProvider: config?.llmProvider,
    };
    this.gateEvaluator = new QualityGateEvaluator(this.config.qualityGates);
  }

  /**
   * Extract skill(s) from a trajectory
   */
  abstract extract(
    trajectory: Trajectory,
    options?: ExtractOptions
  ): Promise<ExtractionResult[]>;

  /**
   * Create initial skill metrics
   */
  protected createInitialMetrics(): SkillMetrics {
    return {
      usageCount: 0,
      successRate: 0,
      feedbackScores: [],
    };
  }

  /**
   * Create skill source info for extracted skills
   */
  protected createSource(trajectory: Trajectory, type: SkillSource['type']): SkillSource {
    return {
      type,
      sessionId: trajectory.sessionId,
      importedAt: new Date(),
    };
  }

  /**
   * Generate a skill ID from name
   */
  protected generateSkillId(name: string): string {
    return name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
  }

  /**
   * Validate and run quality gates on extracted skill
   */
  protected async validateWithGates(
    skill: Partial<Skill>,
    trajectory: Trajectory,
    turnRange: [number, number]
  ): Promise<{ passed: boolean; results: ExtractionResult['gateResults'] }> {
    return this.gateEvaluator.evaluate(skill, trajectory, turnRange);
  }

  /**
   * Add or update quality gates
   */
  setQualityGates(gates: QualityGate[]): void {
    this.config.qualityGates = gates;
    this.gateEvaluator = new QualityGateEvaluator(gates);
  }

  /**
   * Get current configuration
   */
  getConfig(): ExtractionConfig {
    return { ...this.config };
  }

  /**
   * Compute serving metadata for a skill
   * Estimates token count and infers auto-expand triggers from content
   */
  protected computeServingMetadata(skill: Partial<Skill>): SkillServingMetadata {
    return computeServingMetadata(skill);
  }
}

/**
 * Compute serving metadata for a skill.
 * Exported for use outside of extractors (e.g., promoteToSkill).
 */
export function computeServingMetadata(skill: Partial<Skill>): SkillServingMetadata {
  // Estimate token count (~4 chars per token for English text)
  const textContent = [
    skill.problem || '',
    skill.solution || '',
    skill.verification || '',
    skill.notes || '',
    skill.description || '',
    ...(skill.examples || []).map((e) => `${e.scenario} ${e.before} ${e.after}`),
    ...(skill.triggerConditions || []).map((t) => `${t.type} ${t.value} ${t.description || ''}`),
  ].join(' ');
  const tokenEstimate = Math.ceil(textContent.length / 4);

  // Infer auto-expand triggers from trigger conditions
  const autoExpand: ExpandTriggerConfig[] = [];

  const errorTriggers = (skill.triggerConditions || []).filter((t) => t.type === 'error');
  if (errorTriggers.length > 0) {
    autoExpand.push({
      on: 'error-match',
      conditions: {
        errorPatterns: errorTriggers.map((t) => t.value),
      },
    });
  }

  const keywordTriggers = (skill.triggerConditions || []).filter(
    (t) => t.type === 'keyword' || t.type === 'pattern'
  );
  if (keywordTriggers.length > 0) {
    autoExpand.push({
      on: 'mention',
      conditions: {
        keywords: keywordTriggers.map((t) => t.value),
      },
    });
  }

  return {
    summary: skill.description?.substring(0, 150),
    tokenEstimate,
    ...(autoExpand.length > 0 ? { autoExpand } : {}),
  };
}

export interface ExtractOptions {
  /** Turn range to extract from [start, end] */
  turnRange?: [number, number];
  /** Skip quality gate validation */
  skipValidation?: boolean;
  /** Override minimum confidence */
  minConfidence?: number;
  /** Suggested skill name */
  suggestedName?: string;
  /** Additional context for extraction */
  context?: string;
}
