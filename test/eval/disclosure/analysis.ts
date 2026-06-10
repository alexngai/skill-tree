/**
 * Phase 3.6: Post-hoc analysis of disclosure evaluation results.
 *
 * Aggregates results from strategy-eval, budget-curves, and scale-stress
 * to compute Pareto frontiers and generate configuration recommendations.
 *
 * This is a utility module, not a test file.
 */

import type { DisclosureRunResult } from './runner.js';
import type { MultiTurnRunResult } from './multi-turn-runner.js';
import type { DecisionMetrics } from '../../../src/serving/telemetry.js';

export interface ParetoPoint {
  strategyId: string;
  passRate: number;
  avgTokens: number;
  dominated: boolean;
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
