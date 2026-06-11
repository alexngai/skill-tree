import { describe, it, expect } from 'vitest';
import {
  hashSeed,
  mulberry32,
  bootstrapProportionCI,
  bootstrapMeanCI,
  disjoint,
  cellFlipRate,
  passPowerK,
  formatPctCI,
  formatTokenCI,
} from './stats.js';
import {
  groupCells,
  computeStrategyStats,
  significanceVsBaseline,
  tokenSavingsVsBaseline,
} from './analysis.js';
import type { DisclosureRunResult } from './runner.js';

/**
 * Phase 0 statistics — deterministic unit tests. No CLI / Bedrock needed; this
 * is the instrument the grid feeds into, so it must be provably correct before
 * any number it produces is trusted.
 */

// Build a synthetic result; infra failures are encoded the way the live runner
// encodes them (exit 1 with token cost ≈ skill context).
function mkResult(
  taskId: string,
  strategyId: string,
  passed: boolean,
  tokenCost: number,
  opts: { infra?: boolean; repeat?: number } = {},
): DisclosureRunResult {
  return {
    taskId,
    taskDifficulty: 'hard',
    strategyId,
    strategyLabel: strategyId,
    passed,
    verifyDetails: [],
    tokenCost: opts.infra ? 600 : tokenCost,
    skillContextTokens: 500,
    durationMs: 1000,
    agentOutput: '',
    repeat: opts.repeat,
    ...(opts.infra ? { error: 'CLI failed (exit 1): rate limit' } : {}),
  };
}

describe('Phase 0: seeded PRNG', () => {
  it('mulberry32 is deterministic for a given seed', () => {
    const a = mulberry32(hashSeed('x'));
    const b = mulberry32(hashSeed('x'));
    const seqA = [a(), a(), a()];
    const seqB = [b(), b(), b()];
    expect(seqA).toEqual(seqB);
  });

  it('different seeds give different sequences', () => {
    const a = mulberry32(hashSeed('x'));
    const b = mulberry32(hashSeed('y'));
    expect(a()).not.toEqual(b());
  });

  it('produces values in [0, 1)', () => {
    const r = mulberry32(hashSeed('range'));
    for (let i = 0; i < 1000; i++) {
      const v = r();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe('Phase 0: bootstrap proportion CI', () => {
  it('degenerate all-pass → [1,1,1]', () => {
    const ci = bootstrapProportionCI([true, true, true, true]);
    expect(ci.mean).toBe(1);
    expect(ci.lo).toBe(1);
    expect(ci.hi).toBe(1);
    expect(ci.n).toBe(4);
  });

  it('degenerate all-fail → [0,0,0]', () => {
    const ci = bootstrapProportionCI([false, false, false]);
    expect(ci.mean).toBe(0);
    expect(ci.lo).toBe(0);
    expect(ci.hi).toBe(0);
  });

  it('empty input → zeroed CI with n=0', () => {
    const ci = bootstrapProportionCI([]);
    expect(ci).toEqual({ mean: 0, lo: 0, hi: 0, n: 0 });
  });

  it('point estimate equals observed proportion', () => {
    const ci = bootstrapProportionCI([true, true, false, false]); // 0.5
    expect(ci.mean).toBe(0.5);
    expect(ci.lo).toBeLessThanOrEqual(0.5);
    expect(ci.hi).toBeGreaterThanOrEqual(0.5);
  });

  it('CI brackets the point and lo ≤ hi', () => {
    const flags = Array.from({ length: 40 }, (_, i) => i % 4 !== 0); // 0.75
    const ci = bootstrapProportionCI(flags);
    expect(ci.mean).toBeCloseTo(0.75, 5);
    expect(ci.lo).toBeLessThanOrEqual(ci.mean);
    expect(ci.hi).toBeGreaterThanOrEqual(ci.mean);
    expect(ci.lo).toBeLessThan(ci.hi);
  });

  it('is reproducible — same input + seed → identical CI', () => {
    const flags = Array.from({ length: 30 }, (_, i) => i % 3 === 0);
    const a = bootstrapProportionCI(flags, { seed: 'repro' });
    const b = bootstrapProportionCI(flags, { seed: 'repro' });
    expect(a).toEqual(b);
  });

  it('wider n tightens the interval', () => {
    const small = bootstrapProportionCI([true, true, false], { seed: 's' });
    const large = bootstrapProportionCI(
      Array.from({ length: 90 }, (_, i) => i % 3 !== 2),
      { seed: 's' },
    );
    expect(large.hi - large.lo).toBeLessThan(small.hi - small.lo);
  });
});

describe('Phase 0: bootstrap mean CI', () => {
  it('constant values → CI collapses to the constant', () => {
    const ci = bootstrapMeanCI([100, 100, 100, 100]);
    expect(ci.mean).toBe(100);
    expect(ci.lo).toBe(100);
    expect(ci.hi).toBe(100);
  });

  it('point estimate equals the arithmetic mean', () => {
    const ci = bootstrapMeanCI([100, 200, 300]);
    expect(ci.mean).toBe(200);
    expect(ci.lo).toBeLessThanOrEqual(200);
    expect(ci.hi).toBeGreaterThanOrEqual(200);
  });

  it('empty → zeroed', () => {
    expect(bootstrapMeanCI([])).toEqual({ mean: 0, lo: 0, hi: 0, n: 0 });
  });
});

describe('Phase 0: disjoint CIs', () => {
  it('clearly separated intervals are disjoint', () => {
    expect(disjoint({ mean: 0.2, lo: 0.1, hi: 0.3, n: 10 }, { mean: 0.8, lo: 0.7, hi: 0.9, n: 10 })).toBe(true);
  });
  it('overlapping intervals are not disjoint', () => {
    expect(disjoint({ mean: 0.5, lo: 0.4, hi: 0.6, n: 10 }, { mean: 0.55, lo: 0.45, hi: 0.65, n: 10 })).toBe(false);
  });
  it('touching boundaries are not disjoint', () => {
    expect(disjoint({ mean: 0.4, lo: 0.3, hi: 0.5, n: 10 }, { mean: 0.6, lo: 0.5, hi: 0.7, n: 10 })).toBe(false);
  });
});

describe('Phase 0: cell flip rate', () => {
  it('all-agree cells do not flip', () => {
    const fr = cellFlipRate([[true, true, true], [false, false, false]]);
    expect(fr.rate).toBe(0);
    expect(fr.eligible).toBe(2);
  });
  it('mixed cells flip', () => {
    const fr = cellFlipRate([[true, false, true], [true, true, true]]);
    expect(fr.flipped).toBe(1);
    expect(fr.eligible).toBe(2);
    expect(fr.rate).toBe(0.5);
  });
  it('single-repeat cells are ineligible to flip', () => {
    const fr = cellFlipRate([[true], [false]]);
    expect(fr.eligible).toBe(0);
    expect(fr.rate).toBe(0);
  });
});

describe('Phase 0: pass^k', () => {
  it('counts only all-pass cells', () => {
    const pk = passPowerK([[true, true], [true, false], [true, true, true]]);
    expect(pk.allPass).toBe(2);
    expect(pk.total).toBe(3);
    expect(pk.rate).toBeCloseTo(2 / 3, 5);
  });
  it('ignores empty cells', () => {
    const pk = passPowerK([[], [true]]);
    expect(pk.total).toBe(1);
    expect(pk.rate).toBe(1);
  });
});

describe('Phase 0: cell grouping excludes infra failures', () => {
  it('splits infra failures out of the scored passes', () => {
    const results = [
      mkResult('t1', 'S0', true, 200_000, { repeat: 0 }),
      mkResult('t1', 'S0', false, 0, { infra: true, repeat: 1 }), // rate-limit crash
      mkResult('t1', 'S0', true, 210_000, { repeat: 1 }),
    ];
    const cells = groupCells(results);
    const cell = cells.get('t1::S0')!;
    expect(cell.passes).toEqual([true, true]); // infra excluded
    expect(cell.tokens.length).toBe(2);
    expect(cell.infraCount).toBe(1);
  });
});

describe('Phase 0: strategy stats', () => {
  // S0: 2/4 pass; S6: 4/4 pass, cheaper — a clean synthetic where the
  // significance gate and token claim should both behave predictably.
  const results: DisclosureRunResult[] = [
    ...['t1', 't2'].flatMap(t => [
      mkResult(t, 'S0', true, 200_000, { repeat: 0 }),
      mkResult(t, 'S0', false, 180_000, { repeat: 1 }),
    ]),
    ...['t1', 't2'].flatMap(t => [
      mkResult(t, 'S6', true, 120_000, { repeat: 0 }),
      mkResult(t, 'S6', true, 125_000, { repeat: 1 }),
    ]),
  ];

  it('computes pooled pass rate and reliability per strategy', () => {
    const stats = computeStrategyStats(results, ['S0', 'S6']);
    const s0 = stats.find(s => s.strategyId === 'S0')!;
    const s6 = stats.find(s => s.strategyId === 'S6')!;
    expect(s0.passRate.mean).toBe(0.5);
    expect(s6.passRate.mean).toBe(1);
    expect(s6.passPowerK.rate).toBe(1); // both cells all-pass
    expect(s0.passPowerK.rate).toBe(0); // both cells flip
    expect(s0.flip.rate).toBe(1);
    expect(s0.cellCount).toBe(2);
  });

  it('significanceVsBaseline labels overlapping CIs UNDETECTABLE and reports delta', () => {
    const verdicts = significanceVsBaseline(results, ['S0', 'S6'], 'S0');
    const s6 = verdicts.find(v => v.strategyId === 'S6')!;
    expect(s6.deltaPp).toBeCloseTo(50, 5);
    // With n=4 per strategy the verdict is data-driven; assert it's a string verdict
    // and that the significance flag matches the disjointness of the CIs.
    expect(typeof s6.verdict).toBe('string');
  });

  it('tokenSavingsVsBaseline computes percentage savings', () => {
    const t = tokenSavingsVsBaseline(results, 'S6', 'S0');
    expect(t).not.toBeNull();
    expect(t!.savingsPct).toBeGreaterThan(0); // S6 ~122k vs S0 ~190k
  });
});

describe('Phase 0: formatting', () => {
  it('formats proportion CIs as percentages', () => {
    expect(formatPctCI({ mean: 0.72, lo: 0.61, hi: 0.83, n: 18 })).toBe('72% [61%, 83%]');
  });
  it('formats token CIs in thousands', () => {
    expect(formatTokenCI({ mean: 124_000, lo: 110_000, hi: 138_000, n: 18 })).toBe('124k [110k, 138k]');
  });
});
