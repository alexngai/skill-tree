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
