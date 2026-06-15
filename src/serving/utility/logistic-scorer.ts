/**
 * Logistic-regression utility scorer (Tier 2, T2.1 default).
 *
 * A small, dependency-free model fit by batch gradient descent. The feature
 * vector deliberately mixes retrieval signals with a *learned per-skill
 * helpfulness prior*:
 *
 *   [ lexAbs, denseAbs, skillPrior, lexAbs·denseAbs ]   (+ bias)
 *
 * `skillPrior` is the smoothed rate at which a skill actually helped across
 * training tasks. It is the lever that down-weights generic, high-surface-area
 * skills (e.g. `citation-management`) that retrieval scores highly on *every*
 * task but which rarely contribute — exactly the residual gap that BM25 and
 * dense embeddings cannot close on their own.
 *
 * The output sigmoid is in [0,1], so it drops straight into the existing
 * confidence thresholds and abstain floor.
 *
 * @packageDocumentation
 */

import type {
  UtilityFeatures,
  UtilityExample,
  UtilityScorer,
  UtilityTrainReport,
} from './types.js';

export interface LogisticUtilityConfig {
  /** Gradient-descent learning rate (default: 0.5). */
  learningRate?: number;
  /** Number of full-batch iterations (default: 400). */
  iterations?: number;
  /** L2 regularization strength (default: 1e-3). */
  l2?: number;
  /** Beta-prior pseudo-counts for the per-skill helpfulness rate (default: 1/1). */
  priorAlpha?: number;
  priorBeta?: number;
  /**
   * Use the *per-skill-ID* helpfulness prior as a feature (default: true).
   *
   * WARNING — generalization caveat: a per-skill-ID prior memorizes base rates
   * and does NOT transfer to held-out tasks where a normally-rare skill is the
   * answer. On SkillsBench's held-out protocol it is catastrophic (it learns
   * `citation-management` "rarely helps" and then kills it on the one task it
   * is curated for). The prior is appropriate only when the *same* skills
   * recur across *similar* tasks (e.g. a personal library of repeated work).
   * For cross-task generalization, set this false and rely on task-conditional
   * features — ultimately the (task, skill) embedding interaction (T2.1 v2),
   * not an ID lookup. With it false the model reduces to a learned reweighting
   * of the lexical/dense signals.
   */
  usePrior?: boolean;
}

const NUM_FEATURES = 4; // lexAbs, denseAbs, skillPrior, lexAbs*denseAbs

interface SerializedScorer {
  weights: number[]; // length NUM_FEATURES
  bias: number;
  globalPrior: number;
  skillPrior: Record<string, number>;
  config: Required<LogisticUtilityConfig>;
}

const DEFAULT_CONFIG: Required<LogisticUtilityConfig> = {
  learningRate: 0.5,
  iterations: 400,
  l2: 1e-3,
  priorAlpha: 1,
  priorBeta: 1,
  usePrior: true,
};

function sigmoid(z: number): number {
  if (z >= 0) return 1 / (1 + Math.exp(-z));
  const e = Math.exp(z);
  return e / (1 + e);
}

export class LogisticUtilityScorer implements UtilityScorer {
  private weights: number[] = new Array(NUM_FEATURES).fill(0);
  private bias = 0;
  private globalPrior = 0.5;
  private skillPrior = new Map<string, number>();
  private isTrained = false;
  private config: Required<LogisticUtilityConfig>;

  constructor(config: LogisticUtilityConfig = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  get trained(): boolean {
    return this.isTrained;
  }

  /** Smoothed per-skill helpfulness prior used as a feature. */
  priorFor(skillId: string): number {
    return this.skillPrior.get(skillId) ?? this.globalPrior;
  }

  private featureVector(f: UtilityFeatures): number[] {
    // With usePrior=false, use the (constant) global prior so the per-skill-ID
    // feature carries no signal — the model then learns a pure reweighting of
    // the lexical/dense signals and cannot memorize per-ID base rates.
    const prior = this.config.usePrior ? this.priorFor(f.skillId) : this.globalPrior;
    return [f.lexAbs, f.denseAbs, prior, f.lexAbs * f.denseAbs];
  }

  score(features: UtilityFeatures): number {
    let z = this.bias;
    const x = this.featureVector(features);
    for (let i = 0; i < NUM_FEATURES; i++) z += this.weights[i] * x[i];
    return sigmoid(z);
  }

  train(examples: UtilityExample[]): UtilityTrainReport {
    if (examples.length === 0) {
      throw new Error('LogisticUtilityScorer.train: no examples');
    }

    // 1. Per-skill helpfulness prior (Beta-smoothed) + global prior.
    const { priorAlpha: a, priorBeta: b } = this.config;
    const helped = new Map<string, number>();
    const seen = new Map<string, number>();
    let totalPos = 0;
    for (const ex of examples) {
      const id = ex.features.skillId;
      seen.set(id, (seen.get(id) ?? 0) + 1);
      if (ex.helped) {
        helped.set(id, (helped.get(id) ?? 0) + 1);
        totalPos++;
      }
    }
    this.globalPrior = (totalPos + a) / (examples.length + a + b);
    this.skillPrior.clear();
    for (const [id, n] of seen) {
      this.skillPrior.set(id, ((helped.get(id) ?? 0) + a) / (n + a + b));
    }

    // 2. Batch gradient descent on weighted logistic loss + L2.
    const xs = examples.map(ex => this.featureVector(ex.features));
    const ys = examples.map(ex => (ex.helped ? 1 : 0));
    const ws = examples.map(ex => ex.weight ?? 1);
    const wSum = ws.reduce((s, w) => s + w, 0) || 1;

    this.weights = new Array(NUM_FEATURES).fill(0);
    this.bias = 0;
    const { learningRate: lr, iterations, l2 } = this.config;
    let finalLoss = 0;

    for (let iter = 0; iter < iterations; iter++) {
      const grad = new Array(NUM_FEATURES).fill(0);
      let gradB = 0;
      let loss = 0;
      for (let n = 0; n < xs.length; n++) {
        const x = xs[n];
        let z = this.bias;
        for (let i = 0; i < NUM_FEATURES; i++) z += this.weights[i] * x[i];
        const p = sigmoid(z);
        const err = (p - ys[n]) * ws[n];
        for (let i = 0; i < NUM_FEATURES; i++) grad[i] += err * x[i];
        gradB += err;
        const eps = 1e-12;
        loss -= ws[n] * (ys[n] * Math.log(p + eps) + (1 - ys[n]) * Math.log(1 - p + eps));
      }
      for (let i = 0; i < NUM_FEATURES; i++) {
        grad[i] = grad[i] / wSum + l2 * this.weights[i];
        this.weights[i] -= lr * grad[i];
      }
      this.bias -= lr * (gradB / wSum);
      finalLoss = loss / wSum;
    }

    this.isTrained = true;
    return {
      examples: examples.length,
      positives: totalPos,
      iterations,
      finalLoss,
      skillsWithPrior: this.skillPrior.size,
    };
  }

  toJSON(): SerializedScorer {
    return {
      weights: [...this.weights],
      bias: this.bias,
      globalPrior: this.globalPrior,
      skillPrior: Object.fromEntries(this.skillPrior),
      config: this.config,
    };
  }

  static fromJSON(data: SerializedScorer): LogisticUtilityScorer {
    const s = new LogisticUtilityScorer(data.config);
    s.weights = [...data.weights];
    s.bias = data.bias;
    s.globalPrior = data.globalPrior;
    s.skillPrior = new Map(Object.entries(data.skillPrior));
    s.isTrained = true;
    return s;
  }
}
