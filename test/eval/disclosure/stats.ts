/**
 * Phase 0: Statistical floor for the disclosure eval.
 *
 * Turns a pool of per-cell repeat results into the quantities the Eval
 * Roadmap v2 (see EVAL_TRACKING.md) requires before any delta can be
 * reported: bootstrap confidence intervals, per-cell flip rate, pass^k
 * reliability, and disjoint-CI significance.
 *
 * Design constraints:
 * - Deterministic. The bootstrap uses a seeded PRNG (mulberry32), never
 *   Math.random — same inputs + same seed → identical CIs, so the numbers
 *   are reproducible across machines and CI runs.
 * - Self-contained. No dependency on the live eval or the serving layer, so
 *   it can be unit-tested in milliseconds with no Bedrock/CLI access.
 *
 * A "cell" is one (task × strategy) combination. With k repeats it holds k
 * pass/fail draws and k token costs. Pooled stats aggregate cells across the
 * whole suite for one strategy.
 */

// =============================================================================
// Seeded PRNG (reproducible bootstrap)
// =============================================================================

/** FNV-1a string hash → 32-bit seed. */
export function hashSeed(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32 — small, fast, deterministic PRNG in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// =============================================================================
// Confidence intervals
// =============================================================================

export interface CI {
  /** Point estimate (the observed statistic, not a bootstrap mean). */
  mean: number;
  /** Lower bound of the confidence interval. */
  lo: number;
  /** Upper bound of the confidence interval. */
  hi: number;
  /** Number of observations the estimate is built from. */
  n: number;
}

export interface BootstrapOpts {
  iterations?: number;
  /** e.g. 0.95 for a 95% CI. */
  confidence?: number;
  /** Seed string — vary it per call site for independent-but-reproducible draws. */
  seed?: string;
}

const DEFAULT_ITERATIONS = 10_000;
const DEFAULT_CONFIDENCE = 0.95;

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(p * (sorted.length - 1))));
  return sorted[idx];
}

/**
 * Percentile bootstrap CI for a proportion (pass rate).
 *
 * Resamples the pass/fail flags with replacement `iterations` times and takes
 * the empirical quantiles of the resampled means. With a seeded PRNG the
 * result is identical run-to-run.
 */
export function bootstrapProportionCI(flags: boolean[], opts: BootstrapOpts = {}): CI {
  const n = flags.length;
  if (n === 0) return { mean: 0, lo: 0, hi: 0, n: 0 };

  const iterations = opts.iterations ?? DEFAULT_ITERATIONS;
  const confidence = opts.confidence ?? DEFAULT_CONFIDENCE;
  const rng = mulberry32(hashSeed(opts.seed ?? 'phase0-proportion'));

  const point = flags.reduce((s, f) => s + (f ? 1 : 0), 0) / n;
  const means = new Array<number>(iterations);
  for (let i = 0; i < iterations; i++) {
    let s = 0;
    for (let j = 0; j < n; j++) {
      if (flags[Math.floor(rng() * n)]) s++;
    }
    means[i] = s / n;
  }
  means.sort((a, b) => a - b);

  const alpha = (1 - confidence) / 2;
  return { mean: point, lo: percentile(means, alpha), hi: percentile(means, 1 - alpha), n };
}

/**
 * Percentile bootstrap CI for the mean of real values (e.g. token cost).
 */
export function bootstrapMeanCI(values: number[], opts: BootstrapOpts = {}): CI {
  const n = values.length;
  if (n === 0) return { mean: 0, lo: 0, hi: 0, n: 0 };

  const iterations = opts.iterations ?? DEFAULT_ITERATIONS;
  const confidence = opts.confidence ?? DEFAULT_CONFIDENCE;
  const rng = mulberry32(hashSeed(opts.seed ?? 'phase0-mean'));

  const point = values.reduce((s, v) => s + v, 0) / n;
  const means = new Array<number>(iterations);
  for (let i = 0; i < iterations; i++) {
    let s = 0;
    for (let j = 0; j < n; j++) {
      s += values[Math.floor(rng() * n)];
    }
    means[i] = s / n;
  }
  means.sort((a, b) => a - b);

  const alpha = (1 - confidence) / 2;
  return { mean: point, lo: percentile(means, alpha), hi: percentile(means, 1 - alpha), n };
}

/** Two CIs are "significantly different" iff their intervals do not overlap. */
export function disjoint(a: CI, b: CI): boolean {
  return a.hi < b.lo || b.hi < a.lo;
}

// =============================================================================
// Cell-level reliability metrics
// =============================================================================

/**
 * Per-cell flip rate: the fraction of cells whose repeats disagree (some pass,
 * some fail). Only cells with ≥2 repeats can flip. A high flip rate means the
 * eval is variance-dominated and single-run tables cannot be trusted.
 */
export function cellFlipRate(cells: boolean[][]): { rate: number; flipped: number; eligible: number } {
  let flipped = 0;
  let eligible = 0;
  for (const cell of cells) {
    if (cell.length < 2) continue;
    eligible++;
    const first = cell[0];
    if (cell.some(v => v !== first)) flipped++;
  }
  return { rate: eligible === 0 ? 0 : flipped / eligible, flipped, eligible };
}

/**
 * pass^k reliability: the fraction of cells in which *every* repeat passed.
 * This is the all-k-succeed metric (vs. pass@k best-case). Counts cells with
 * at least one repeat; report alongside the repeat count so it's interpretable.
 */
export function passPowerK(cells: boolean[][]): { rate: number; allPass: number; total: number } {
  let allPass = 0;
  let total = 0;
  for (const cell of cells) {
    if (cell.length === 0) continue;
    total++;
    if (cell.every(v => v)) allPass++;
  }
  return { rate: total === 0 ? 0 : allPass / total, allPass, total };
}

// =============================================================================
// Formatting helpers
// =============================================================================

/** "72% [61%, 83%]" */
export function formatPctCI(ci: CI): string {
  const pct = (x: number) => `${(x * 100).toFixed(0)}%`;
  return `${pct(ci.mean)} [${pct(ci.lo)}, ${pct(ci.hi)}]`;
}

/** "124k [110k, 138k]" for token counts. */
export function formatTokenCI(ci: CI): string {
  const k = (x: number) => `${(x / 1000).toFixed(0)}k`;
  return `${k(ci.mean)} [${k(ci.lo)}, ${k(ci.hi)}]`;
}
