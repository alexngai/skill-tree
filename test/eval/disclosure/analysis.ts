/**
 * Phase 3.6: Post-hoc analysis of disclosure evaluation results.
 *
 * Aggregates results from strategy-eval, budget-curves, and scale-stress
 * to compute Pareto frontiers and generate configuration recommendations.
 *
 * This is a utility module, not a test file.
 */

import type { DisclosureRunResult } from './runner.js';
import { isInfraFailure, isTimeout } from './runner.js';
import type { MultiTurnRunResult } from './multi-turn-runner.js';
import type { DecisionMetrics } from '../../../src/serving/telemetry.js';
import {
  bootstrapProportionCI,
  bootstrapMeanCI,
  cellFlipRate,
  passPowerK,
  disjoint,
  type CI,
} from './stats.js';

export interface ParetoPoint {
  strategyId: string;
  passRate: number;
  avgTokens: number;
  dominated: boolean;
}

// =============================================================================
// Phase 0: cell-aware aggregation with bootstrap CIs
// =============================================================================

/**
 * A cell is one (task × strategy) combination. With k repeats it holds k
 * pass/fail draws and k token costs.
 */
export interface Cell {
  taskId: string;
  strategyId: string;
  /** Pass/fail per clean (non-infra) repeat. Timeouts are included as `false`. */
  passes: boolean[];
  /** Token cost per clean repeat. */
  tokens: number[];
  /** Wall-clock ms per clean repeat. */
  durations: number[];
  /** Repeats discarded as infra failures (rate-limit / crash artifacts). */
  infraCount: number;
  /** Clean repeats that were timeout-class failures (counted in `passes` as false). */
  timeouts: number;
}

/**
 * Group raw results into per-(task,strategy) cells. Infra failures are split
 * out (counted, not scored) so rate-limit artifacts can't masquerade as
 * strategy failures — the same discipline Runs 1–3 applied by hand. Timeouts
 * are kept as scored failures (a real strategy outcome) and also tallied
 * separately for the Phase 1 timeout-class metric.
 */
export function groupCells(results: DisclosureRunResult[]): Map<string, Cell> {
  const cells = new Map<string, Cell>();
  for (const r of results) {
    const key = `${r.taskId}::${r.strategyId}`;
    let cell = cells.get(key);
    if (!cell) {
      cell = {
        taskId: r.taskId, strategyId: r.strategyId,
        passes: [], tokens: [], durations: [], infraCount: 0, timeouts: 0,
      };
      cells.set(key, cell);
    }
    if (isInfraFailure(r)) {
      cell.infraCount++;
    } else {
      cell.passes.push(r.passed);
      cell.tokens.push(r.tokenCost);
      cell.durations.push(r.durationMs);
      if (isTimeout(r)) cell.timeouts++;
    }
  }
  return cells;
}

export interface StrategyStats {
  strategyId: string;
  /** Pooled pass rate across all clean repeats, with bootstrap 95% CI. */
  passRate: CI;
  /** Token cost per clean run, with bootstrap 95% CI. */
  tokens: CI;
  /** Token cost per *passing* clean run, with bootstrap 95% CI. */
  tokensPerPass: CI;
  /** Wall-clock ms per clean run, with bootstrap 95% CI. */
  durationMs: CI;
  /** Fraction of cells whose repeats disagree (variance signal). */
  flip: { rate: number; flipped: number; eligible: number };
  /** Fraction of cells where every repeat passed (pass^k reliability). */
  passPowerK: { rate: number; allPass: number; total: number };
  /** Total infra-failed repeats excluded from scoring. */
  infraExcluded: number;
  /** Timeout-class failures among scored repeats, and their rate. */
  timeoutCount: number;
  timeoutRate: number;
  /** Cells with at least one clean repeat. */
  cellCount: number;
}

/**
 * Per-strategy statistics with bootstrap CIs. Seeds are derived from the
 * strategy id so each strategy's CI is reproducible but independent.
 */
export function computeStrategyStats(
  results: DisclosureRunResult[],
  strategies: string[],
): StrategyStats[] {
  const cells = groupCells(results);
  return strategies.map(sid => {
    const stratCells = [...cells.values()].filter(c => c.strategyId === sid && c.passes.length > 0);
    const flatPasses = stratCells.flatMap(c => c.passes);
    const flatTokens = stratCells.flatMap(c => c.tokens);
    const flatDurations = stratCells.flatMap(c => c.durations);
    const passTokens = stratCells.flatMap(c => c.tokens.filter((_, i) => c.passes[i]));
    const timeoutCount = stratCells.reduce((s, c) => s + c.timeouts, 0);
    return {
      strategyId: sid,
      passRate: bootstrapProportionCI(flatPasses, { seed: `pass-${sid}` }),
      tokens: bootstrapMeanCI(flatTokens, { seed: `tok-${sid}` }),
      tokensPerPass: bootstrapMeanCI(passTokens, { seed: `tokpass-${sid}` }),
      durationMs: bootstrapMeanCI(flatDurations, { seed: `dur-${sid}` }),
      flip: cellFlipRate(stratCells.map(c => c.passes)),
      passPowerK: passPowerK(stratCells.map(c => c.passes)),
      infraExcluded: [...cells.values()].filter(c => c.strategyId === sid).reduce((s, c) => s + c.infraCount, 0),
      timeoutCount,
      timeoutRate: flatPasses.length > 0 ? timeoutCount / flatPasses.length : 0,
      cellCount: stratCells.length,
    };
  });
}

export interface HarmAnalysis {
  strategyId: string;
  baselineId: string;
  /** Tasks where the strategy's pass rate is below baseline's (skills hurt). */
  harmedTasks: string[];
  /** Tasks where the strategy's pass rate is above baseline's (skills rescue). */
  rescuedTasks: string[];
  /** Tasks where both strategy and baseline have ≥1 clean repeat. */
  comparableTasks: number;
  /** harmedTasks / comparableTasks — the SkillsBench harm rate (they saw 16/84 ≈ 19%). */
  harmRate: number;
  /** rescuedTasks / comparableTasks. */
  rescueRate: number;
}

/**
 * Per-task harm/rescue vs a baseline. A task is "harmed" when the strategy's
 * cell pass rate is strictly below the baseline's on the same task, and
 * "rescued" when strictly above. This is the negative-delta metric the roadmap
 * wants tracked per strategy (SkillsBench found ~19% of tasks harmed by skills).
 */
export function harmAnalysis(
  results: DisclosureRunResult[],
  strategyId: string,
  baselineId = 'S0',
): HarmAnalysis {
  const cells = groupCells(results);
  const rate = (passes: boolean[]) => passes.reduce((s, p) => s + (p ? 1 : 0), 0) / passes.length;

  const harmedTasks: string[] = [];
  const rescuedTasks: string[] = [];
  let comparable = 0;

  const taskIds = new Set([...cells.values()].map(c => c.taskId));
  for (const taskId of taskIds) {
    const s = cells.get(`${taskId}::${strategyId}`);
    const b = cells.get(`${taskId}::${baselineId}`);
    if (!s || !b || s.passes.length === 0 || b.passes.length === 0) continue;
    comparable++;
    const sr = rate(s.passes);
    const br = rate(b.passes);
    if (sr < br) harmedTasks.push(taskId);
    else if (sr > br) rescuedTasks.push(taskId);
  }

  return {
    strategyId,
    baselineId,
    harmedTasks,
    rescuedTasks,
    comparableTasks: comparable,
    harmRate: comparable > 0 ? harmedTasks.length / comparable : 0,
    rescueRate: comparable > 0 ? rescuedTasks.length / comparable : 0,
  };
}

export interface SignificanceVerdict {
  strategyId: string;
  baselineId: string;
  deltaPp: number;
  significant: boolean;
  /** Human-readable interpretation following the roadmap's acceptance rules. */
  verdict: string;
}

/**
 * Test each strategy's pass-rate CI against a baseline's CI for disjointness.
 * This is the roadmap's acceptance gate: a pass-rate advantage is only
 * "confirmed" when the 95% CIs do not overlap; otherwise it is explicitly
 * retired as undetectable at the current ceiling.
 */
export function significanceVsBaseline(
  results: DisclosureRunResult[],
  strategies: string[],
  baselineId = 'S0',
): SignificanceVerdict[] {
  const stats = computeStrategyStats(results, [baselineId, ...strategies.filter(s => s !== baselineId)]);
  const baseline = stats.find(s => s.strategyId === baselineId);
  if (!baseline) return [];

  return stats
    .filter(s => s.strategyId !== baselineId)
    .map(s => {
      const deltaPp = (s.passRate.mean - baseline.passRate.mean) * 100;
      const significant = disjoint(s.passRate, baseline.passRate);
      let verdict: string;
      if (significant && deltaPp > 0) {
        verdict = `CONFIRMED: ${s.strategyId} > ${baselineId} by ${deltaPp.toFixed(0)}pp (disjoint CIs)`;
      } else if (significant && deltaPp < 0) {
        verdict = `REGRESSION: ${s.strategyId} < ${baselineId} by ${(-deltaPp).toFixed(0)}pp (disjoint CIs)`;
      } else {
        verdict = `UNDETECTABLE: ${s.strategyId} vs ${baselineId} Δ${deltaPp >= 0 ? '+' : ''}${deltaPp.toFixed(0)}pp (CIs overlap)`;
      }
      return { strategyId: s.strategyId, baselineId, deltaPp, significant, verdict };
    });
}

/**
 * Token-efficiency claim with CI: is `strategy` cheaper than `baseline` per run
 * with a CI that excludes zero overlap? Returns the savings and whether the
 * claim survives at the current repeat count.
 */
export function tokenSavingsVsBaseline(
  results: DisclosureRunResult[],
  strategyId: string,
  baselineId = 'S0',
): { savingsPct: number; confirmed: boolean; verdict: string } | null {
  const stats = computeStrategyStats(results, [strategyId, baselineId]);
  const s = stats.find(x => x.strategyId === strategyId);
  const b = stats.find(x => x.strategyId === baselineId);
  if (!s || !b || s.tokens.n === 0 || b.tokens.n === 0) return null;
  const savingsPct = (1 - s.tokens.mean / b.tokens.mean) * 100;
  // Confirmed cheaper iff strategy's upper token bound is below baseline's lower bound.
  const confirmed = s.tokens.hi < b.tokens.lo;
  const verdict = confirmed
    ? `CONFIRMED: ${strategyId} uses ${savingsPct.toFixed(0)}% fewer tokens than ${baselineId} (CIs disjoint)`
    : `UNCONFIRMED: ${strategyId} ${savingsPct >= 0 ? 'cheaper' : 'pricier'} by ${Math.abs(savingsPct).toFixed(0)}% but token CIs overlap`;
  return { savingsPct, confirmed, verdict };
}

/**
 * Compute the Pareto frontier from a set of results.
 * A point is dominated if another point has both higher pass rate AND lower tokens.
 */
export function computeParetoFrontier(
  results: DisclosureRunResult[],
  strategies: string[],
): ParetoPoint[] {
  const points: ParetoPoint[] = strategies.map(sid => {
    const stratResults = results.filter(r => r.strategyId === sid);
    if (stratResults.length === 0) {
      return { strategyId: sid, passRate: 0, avgTokens: 0, dominated: true };
    }
    const passRate = stratResults.filter(r => r.passed).length / stratResults.length;
    const avgTokens = stratResults.reduce((sum, r) => sum + r.tokenCost, 0) / stratResults.length;
    return { strategyId: sid, passRate, avgTokens, dominated: false };
  });

  for (const point of points) {
    point.dominated = points.some(
      other =>
        other.strategyId !== point.strategyId &&
        other.passRate >= point.passRate &&
        other.avgTokens <= point.avgTokens &&
        (other.passRate > point.passRate || other.avgTokens < point.avgTokens),
    );
  }

  return points;
}

/**
 * Compute cost-of-pass for each strategy.
 */
export function computeCostOfPass(
  results: DisclosureRunResult[],
  strategies: string[],
): Record<string, number | null> {
  const costOfPass: Record<string, number | null> = {};

  for (const sid of strategies) {
    const passed = results.filter(r => r.strategyId === sid && r.passed);
    if (passed.length === 0) {
      costOfPass[sid] = null;
    } else {
      costOfPass[sid] = Math.round(
        passed.reduce((sum, r) => sum + r.tokenCost, 0) / passed.length,
      );
    }
  }

  return costOfPass;
}

/**
 * Generate configuration recommendations based on results.
 */
export function generateRecommendations(
  results: DisclosureRunResult[],
  strategies: string[],
): string[] {
  const recommendations: string[] = [];
  const frontier = computeParetoFrontier(results, strategies);
  const costOfPass = computeCostOfPass(results, strategies);

  const nonDominated = frontier.filter(p => !p.dominated);
  if (nonDominated.length > 0) {
    const best = nonDominated.sort((a, b) => {
      if (a.passRate !== b.passRate) return b.passRate - a.passRate;
      return a.avgTokens - b.avgTokens;
    })[0];
    recommendations.push(
      `Best overall strategy: ${best.strategyId} ` +
      `(${(best.passRate * 100).toFixed(0)}% pass rate, ${Math.round(best.avgTokens)} avg tokens)`,
    );
  }

  // Compare S3 vs S2 (summaries-only vs full dump)
  const s2 = frontier.find(p => p.strategyId === 'S2');
  const s3 = frontier.find(p => p.strategyId === 'S3');
  if (s2 && s3) {
    if (s3.passRate >= s2.passRate) {
      recommendations.push(
        `CONFIRMED: "Less is more" — summaries-only (S3) matches or exceeds full dump (S2) ` +
        `at ${((1 - s3.avgTokens / s2.avgTokens) * 100).toFixed(0)}% fewer tokens`,
      );
    } else {
      recommendations.push(
        `NOT confirmed: full dump (S2) outperforms summaries-only (S3) ` +
        `by ${((s2.passRate - s3.passRate) * 100).toFixed(0)}pp — ` +
        `descriptions need enrichment (current Ψ too low)`,
      );
    }
  }

  // Compare S6 vs others
  const s6 = frontier.find(p => p.strategyId === 'S6');
  if (s6 && s2) {
    const tokenSavings = ((1 - s6.avgTokens / s2.avgTokens) * 100).toFixed(0);
    if (s6.passRate >= s2.passRate) {
      recommendations.push(
        `Served (S6) dominates full dump (S2): same pass rate, ${tokenSavings}% fewer tokens`,
      );
    } else if (Number(tokenSavings) > 20) {
      recommendations.push(
        `Served (S6) trades ${((s2.passRate - s6.passRate) * 100).toFixed(0)}pp pass rate ` +
        `for ${tokenSavings}% token savings — acceptable if budget-constrained`,
      );
    }
  }

  // Cost-of-pass recommendation
  const s6Cost = costOfPass['S6'];
  const s2Cost = costOfPass['S2'];
  if (s6Cost !== null && s2Cost !== null) {
    const savings = ((1 - s6Cost / s2Cost) * 100).toFixed(0);
    recommendations.push(`Cost-of-pass: S6 = ${s6Cost}, S2 = ${s2Cost} (${savings}% savings)`);
  }

  return recommendations;
}

/**
 * Analyze multi-turn decision quality across strategies.
 */
export function analyzeDecisionQuality(
  metrics: { strategyId: string; taskId: string; metrics: DecisionMetrics }[],
): string[] {
  const insights: string[] = [];

  for (const sid of ['S4', 'S5']) {
    const sidMetrics = metrics.filter(d => d.strategyId === sid);
    if (sidMetrics.length === 0) continue;

    const avgP = sidMetrics.reduce((s, d) => s + d.metrics.expandPrecision, 0) / sidMetrics.length;
    const avgR = sidMetrics.reduce((s, d) => s + d.metrics.expandRecall, 0) / sidMetrics.length;
    const avgF1 = sidMetrics.reduce((s, d) => s + d.metrics.expandF1, 0) / sidMetrics.length;
    const avgDA = sidMetrics.reduce((s, d) => s + d.metrics.distractorAvoidance, 0) / sidMetrics.length;

    insights.push(
      `${sid}: Precision=${avgP.toFixed(2)} Recall=${avgR.toFixed(2)} F1=${avgF1.toFixed(2)} ` +
      `Distractor Avoidance=${avgDA.toFixed(2)}`,
    );

    if (avgR < 0.5) {
      insights.push(
        `  WARNING: ${sid} expand recall < 50% — agent fails to discover oracle skill in most cases. ` +
        `Description Ψ may be too low for effective routing.`,
      );
    }

    if (avgDA < 0.5) {
      insights.push(
        `  WARNING: ${sid} distractor avoidance < 50% — agent expands too many irrelevant skills.`,
      );
    }
  }

  const s4Metrics = metrics.filter(d => d.strategyId === 'S4');
  const s5Metrics = metrics.filter(d => d.strategyId === 'S5');
  if (s4Metrics.length > 0 && s5Metrics.length > 0) {
    const s4F1 = s4Metrics.reduce((s, d) => s + d.metrics.expandF1, 0) / s4Metrics.length;
    const s5F1 = s5Metrics.reduce((s, d) => s + d.metrics.expandF1, 0) / s5Metrics.length;

    if (s4F1 > s5F1) {
      insights.push(
        `S4 (summaries + expand) outperforms S5 (catalog + expand) on decision F1: ` +
        `${s4F1.toFixed(2)} vs ${s5F1.toFixed(2)} — summaries in context provide better routing signal.`,
      );
    } else {
      insights.push(
        `S5 (catalog + expand) matches or outperforms S4 (summaries + expand) on decision F1: ` +
        `${s5F1.toFixed(2)} vs ${s4F1.toFixed(2)} — catalog browsing adds routing value.`,
      );
    }
  }

  return insights;
}

/**
 * Format results as a summary report string.
 */
export function formatReport(
  results: DisclosureRunResult[],
  strategies: string[],
): string {
  const lines: string[] = [];

  lines.push('=== Phase 3 Disclosure Evaluation Report ===\n');

  // Pareto frontier
  const frontier = computeParetoFrontier(results, strategies);
  lines.push('Pareto Frontier:');
  for (const p of frontier) {
    const status = p.dominated ? '  (dominated)' : ' ★';
    lines.push(
      `  ${p.strategyId}: ${(p.passRate * 100).toFixed(0)}% pass, ` +
      `${Math.round(p.avgTokens)} avg tokens${status}`,
    );
  }

  // Recommendations
  lines.push('\nRecommendations:');
  const recs = generateRecommendations(results, strategies);
  for (const rec of recs) {
    lines.push(`  • ${rec}`);
  }

  return lines.join('\n');
}
