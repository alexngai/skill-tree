/**
 * Types for the learned execution-grounded utility scorer (Tier 2, T2.1).
 *
 * The retrieval signals (BM25, dense cosine) answer "does this skill *look*
 * relevant?". The utility scorer answers the harder question — "does including
 * this skill actually *help* solve this task?" — by learning from observed
 * loadout→outcome traces. This separates genuinely-useful skills from
 * generic, high-surface-area skills that retrieval over-rewards.
 *
 * @packageDocumentation
 */

/** Per-(task, skill) signals available at scoring time. */
export interface UtilityFeatures {
  skillId: string;
  /** Absolute lexical (BM25) relevance in [0,1]. */
  lexAbs: number;
  /** Absolute dense (cosine) relevance in [0,1]; 0 when no embedder is used. */
  denseAbs: number;
}

/** A labeled example: did including this skill help on this task? */
export interface UtilityExample {
  /** Optional task text (for provenance/debugging; not used as a feature). */
  taskText?: string;
  features: UtilityFeatures;
  /** Ground-truth label: did the skill contribute to task success? */
  helped: boolean;
  /** Optional example weight (e.g. counterfactual gain magnitude). Default 1. */
  weight?: number;
}

export interface UtilityTrainReport {
  examples: number;
  positives: number;
  iterations: number;
  finalLoss: number;
  /** Number of distinct skills that accumulated a learned helpfulness prior. */
  skillsWithPrior: number;
}

/**
 * A learned scorer fθ(task, skill) ∈ [0,1] feeding the confidence gate.
 * Pluggable so the default logistic model can be swapped for an MLP, etc.
 */
export interface UtilityScorer {
  /** Score a (task, skill) pair in [0,1]. Higher ⇒ more likely to help. */
  score(features: UtilityFeatures): number;
  /** Fit the model to labeled examples. */
  train(examples: UtilityExample[]): UtilityTrainReport;
  /** True once fitted; callers fall back to the hybrid blend when false. */
  readonly trained: boolean;
}
