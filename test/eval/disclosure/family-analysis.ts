/**
 * Phase 2: family-aware analysis — rescue, placebo, and per-family transfer.
 *
 * These are the measurements the family suite exists to produce (Eval Roadmap
 * v2, Phase 2): does one family skill rescue sibling tasks, does the *specific*
 * insight transfer (vs any plausible skill text), and does it transfer evenly
 * across families or only on a few.
 */

import type { DisclosureRunResult } from './runner.js';
import { groupCells, computeStrategyStats } from './analysis.js';
import { bootstrapProportionCI, disjoint, type CI } from './stats.js';

const rate = (passes: boolean[]) =>
  passes.length === 0 ? NaN : passes.reduce((s, p) => s + (p ? 1 : 0), 0) / passes.length;

export interface RescueAnalysis {
  strategyId: string;
  baselineId: string;
  /** Tasks where baseline majority-FAILS but the strategy majority-PASSES. */
  rescuedTasks: string[];
  rescueCount: number;
  /** Tasks the reverse direction (skill broke a task the baseline solved). */
  brokenTasks: string[];
  comparableTasks: number;
}

/**
 * Rescue: the headline "skills add genuine value" signal. A rescue is a task
 * the baseline can't solve (cell pass rate < 0.5) that the strategy can
 * (≥ 0.5). The roadmap target is ≥5 across the suite (Run 1–2 had only the
 * single trie-autocomplete anecdote).
 */
export function rescueAnalysis(
  results: DisclosureRunResult[],
  strategyId: string,
  baselineId = 'S0',
): RescueAnalysis {
  const cells = groupCells(results);
  const rescued: string[] = [];
  const broken: string[] = [];
  let comparable = 0;
  for (const taskId of new Set([...cells.values()].map(c => c.taskId))) {
    const s = cells.get(`${taskId}::${strategyId}`);
    const b = cells.get(`${taskId}::${baselineId}`);
    if (!s || !b || s.passes.length === 0 || b.passes.length === 0) continue;
    comparable++;
    const sr = rate(s.passes), br = rate(b.passes);
    if (br < 0.5 && sr >= 0.5) rescued.push(taskId);
    else if (br >= 0.5 && sr < 0.5) broken.push(taskId);
  }
  return { strategyId, baselineId, rescuedTasks: rescued, rescueCount: rescued.length, brokenTasks: broken, comparableTasks: comparable };
}

export interface PlaceboAnalysis {
  oracleDeltaPp: number;
  placeboDeltaPp: number;
  oracleSignificant: boolean;
  placeboSignificant: boolean;
  /** Oracle helps significantly AND placebo does not → the specific insight transferred. */
  specificInsight: boolean;
  verdict: string;
}

/**
 * Placebo control: compare the oracle arm (correct family skill) and the
 * placebo arm (a wrong-family skill, same framing) against the baseline.
 * - specific insight: oracle significant & positive, placebo not significant.
 * - confound: placebo also significantly helps → any skill text helps, the
 *   eval isn't measuring the insight.
 */
export function placeboAnalysis(
  results: DisclosureRunResult[],
  opts: { oracleId?: string; placeboId?: string; baselineId?: string } = {},
): PlaceboAnalysis {
  const oracleId = opts.oracleId ?? 'S1';
  const placeboId = opts.placeboId ?? 'SP';
  const baselineId = opts.baselineId ?? 'S0';
  const stats = computeStrategyStats(results, [baselineId, oracleId, placeboId]);
  const b = stats.find(s => s.strategyId === baselineId)!;
  const o = stats.find(s => s.strategyId === oracleId)!;
  const p = stats.find(s => s.strategyId === placeboId)!;

  const oracleDeltaPp = (o.passRate.mean - b.passRate.mean) * 100;
  const placeboDeltaPp = (p.passRate.mean - b.passRate.mean) * 100;
  const oracleSignificant = disjoint(o.passRate, b.passRate);
  const placeboSignificant = disjoint(p.passRate, b.passRate);
  const specificInsight = oracleSignificant && oracleDeltaPp > 0 && !placeboSignificant;

  const fmt = (x: number) => `${x >= 0 ? '+' : ''}${x.toFixed(0)}pp`;
  let verdict: string;
  if (specificInsight) {
    verdict = `SPECIFIC INSIGHT: oracle ${fmt(oracleDeltaPp)} (sig), placebo ${fmt(placeboDeltaPp)} (n.s.) — the insight transferred, not generic skill text`;
  } else if (placeboSignificant && placeboDeltaPp > 0) {
    verdict = `CONFOUND: placebo ${fmt(placeboDeltaPp)} also significant — any plausible skill text helps; the eval isn't isolating the insight`;
  } else {
    verdict = `INCONCLUSIVE: oracle ${fmt(oracleDeltaPp)}, placebo ${fmt(placeboDeltaPp)} — neither significant (need headroom / more repeats)`;
  }
  return { oracleDeltaPp, placeboDeltaPp, oracleSignificant, placeboSignificant, specificInsight, verdict };
}

export interface FamilyTransfer {
  familyId: string;
  strategyRate: CI;
  baselineRate: CI;
  deltaPp: number;
  taskCount: number;
  /** True if the skill measurably helps this family (positive, disjoint CIs). */
  transfers: boolean;
}

/**
 * Per-family transfer: pool each family's tasks and compare the strategy to the
 * baseline. A family with ~0 delta means the skill is task-shaped, not
 * family-shaped (rewrite the family skill at higher altitude — same lesson as
 * the Ψ work). `familyMap` is taskId → familyId.
 */
export function perFamilyAnalysis(
  results: DisclosureRunResult[],
  familyMap: Map<string, string>,
  strategyId: string,
  baselineId = 'S0',
): FamilyTransfer[] {
  const cells = groupCells(results);
  const families = [...new Set([...familyMap.values()])];

  return families.map(familyId => {
    const taskIds = [...familyMap.entries()].filter(([, f]) => f === familyId).map(([t]) => t);
    const sPasses = taskIds.flatMap(t => cells.get(`${t}::${strategyId}`)?.passes ?? []);
    const bPasses = taskIds.flatMap(t => cells.get(`${t}::${baselineId}`)?.passes ?? []);
    const sCI = bootstrapProportionCI(sPasses, { seed: `fam-${familyId}-${strategyId}` });
    const bCI = bootstrapProportionCI(bPasses, { seed: `fam-${familyId}-${baselineId}` });
    const deltaPp = (sCI.mean - bCI.mean) * 100;
    return {
      familyId,
      strategyRate: sCI,
      baselineRate: bCI,
      deltaPp,
      taskCount: taskIds.length,
      transfers: disjoint(sCI, bCI) && deltaPp > 0,
    };
  });
}
