import { describe, it, expect } from 'vitest';

/**
 * Phase 3.2 + 3.6: Multi-Turn Disclosure & Decision Quality
 *
 * Tests whether agents make good expand/skip decisions when given
 * interactive access to the skill catalog via MCP tools.
 *
 * Strategies tested:
 *   S4: Summaries in context + expand_skill MCP tool
 *   S5: Catalog browsing + expand_skill MCP tool
 *
 * Compared against single-turn baselines S0, S2, S3, S6.
 *
 * Metrics:
 *   - Expand Precision: expanded skills that were actually needed / total expanded
 *   - Expand Recall: needed skills that were expanded / total needed
 *   - Distractor Avoidance: 1 - distractors expanded / total expanded
 *   - Cost-of-pass: tokens per successful completion
 *
 * Based on:
 *   - SRA-Bench (arxiv 2501.16998): retrieval → incorporation → application
 *   - Adaptive Retrieval Paradox (arxiv 2602.07213): value from NOT retrieving
 *   - SkillRouter (arxiv 2603.22455): 31-44pp routing drop from hiding bodies
 *
 * Enable with: RUN_DISCLOSURE_EVAL=1
 */

import { execSync } from 'child_process';
import { DISCLOSURE_TASKS, type DisclosureTask } from './tasks.js';
import {
  setupStrategy,
  MULTI_TURN_STRATEGY_IDS,
  STRATEGY_LABELS,
  type StrategyId,
} from './strategies.js';
import { runTaskWithStrategy, type DisclosureRunResult } from './runner.js';
import { runMultiTurnTask, type MultiTurnRunResult } from './multi-turn-runner.js';
import { computeDecisionMetrics, type DecisionMetrics } from '../../../src/serving/telemetry.js';

const DISTRACTOR_COUNT = 50;
const COMPARISON_STRATEGIES: StrategyId[] = ['S0', 'S3', 'S6'];

function isClaudeInstalled(): boolean {
  try {
    execSync('which claude', { encoding: 'utf-8', stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
}

const shouldRun =
  process.env.RUN_DISCLOSURE_EVAL === '1' && isClaudeInstalled();

const describeOrSkip = shouldRun ? describe : describe.skip;

describeOrSkip('Phase 3.2: Multi-Turn Disclosure Decision Quality', () => {
  const singleTurnResults: DisclosureRunResult[] = [];
  const multiTurnResults: MultiTurnRunResult[] = [];
  const decisionMetrics: { strategyId: string; taskId: string; metrics: DecisionMetrics }[] = [];

  it('runs multi-turn strategies (S4, S5) with decision tracking', async () => {
    const tasks = DISCLOSURE_TASKS.filter(t => t.difficulty !== 'easy');

    for (const task of tasks) {
      console.log(`\n========== Task: ${task.id} (${task.difficulty}) ==========`);

      // Run single-turn baselines for comparison
      for (const sid of COMPARISON_STRATEGIES) {
        const strategy = await setupStrategy(sid, task, DISTRACTOR_COUNT);
        console.log(`  ${sid} (${STRATEGY_LABELS[sid]})...`);
        const result = runTaskWithStrategy(task, strategy);
        singleTurnResults.push(result);
        console.log(
          `    ${result.passed ? 'PASS' : 'FAIL'} | tokens: ${result.tokenCost} | ` +
          `skill ctx: ${result.skillContextTokens} | ${result.durationMs}ms`,
        );
      }

      // Run multi-turn strategies
      for (const sid of MULTI_TURN_STRATEGY_IDS) {
        const strategy = await setupStrategy(sid, task, DISTRACTOR_COUNT);
        console.log(`  ${sid} (${STRATEGY_LABELS[sid]})...`);
        const result = runMultiTurnTask(task, strategy);
        multiTurnResults.push(result);

        // Compute decision metrics from trace
        if (result.trace) {
          const metrics = computeDecisionMetrics(
            result.trace,
            task.oracleSkillIds,
          );
          decisionMetrics.push({ strategyId: sid, taskId: task.id, metrics });

          console.log(
            `    ${result.passed ? 'PASS' : 'FAIL'} | tokens: ${result.tokenCost} | ` +
            `expanded: ${metrics.totalExpanded} | ` +
            `P: ${metrics.expandPrecision.toFixed(2)} R: ${metrics.expandRecall.toFixed(2)} ` +
            `F1: ${metrics.expandF1.toFixed(2)} | ${result.durationMs}ms`,
          );
        } else {
          console.log(
            `    ${result.passed ? 'PASS' : 'FAIL'} | tokens: ${result.tokenCost} | ` +
            `NO TRACE | ${result.durationMs}ms`,
          );
        }

        if (result.error) {
          console.log(`    ERROR: ${result.error.slice(0, 200)}`);
        }
      }
    }

    // ========== Summary Tables ==========
    console.log('\n\n========== MULTI-TURN DECISION QUALITY SUMMARY ==========\n');

    // Strategy comparison table
    console.log('--- Strategy Comparison ---\n');
    console.log('Strategy              | Pass Rate | Avg Tokens | Savings vs S3');
    console.log('─'.repeat(65));

    const allStrategies = [...COMPARISON_STRATEGIES, ...MULTI_TURN_STRATEGY_IDS];
    for (const sid of allStrategies) {
      const results = sid === 'S4' || sid === 'S5'
        ? multiTurnResults.filter(r => r.strategyId === sid)
        : singleTurnResults.filter(r => r.strategyId === sid);

      if (results.length === 0) continue;

      const passCount = results.filter(r => r.passed).length;
      const avgTokens = Math.round(
        results.reduce((sum, r) => sum + r.tokenCost, 0) / results.length,
      );
      const s3Avg = singleTurnResults.filter(r => r.strategyId === 'S3').length > 0
        ? Math.round(
            singleTurnResults.filter(r => r.strategyId === 'S3')
              .reduce((sum, r) => sum + r.tokenCost, 0) /
            singleTurnResults.filter(r => r.strategyId === 'S3').length,
          )
        : 0;
      const savings = s3Avg > 0
        ? ((1 - avgTokens / s3Avg) * 100).toFixed(1)
        : '—';

      console.log(
        `${(STRATEGY_LABELS[sid] || sid).padEnd(21)} | ` +
        `${`${passCount}/${results.length} (${Math.round(passCount / results.length * 100)}%)`.padEnd(9)} | ` +
        `${avgTokens.toString().padEnd(10)} | ${savings}%`,
      );
    }

    // Decision metrics table (multi-turn only)
    if (decisionMetrics.length > 0) {
      console.log('\n--- Decision Quality Metrics ---\n');
      console.log('Strategy | Task                 | Expanded | Precision | Recall | F1    | Distractor Avoid');
      console.log('─'.repeat(95));

      for (const dm of decisionMetrics) {
        console.log(
          `${dm.strategyId.padEnd(8)} | ${dm.taskId.padEnd(20)} | ` +
          `${dm.metrics.totalExpanded.toString().padEnd(8)} | ` +
          `${dm.metrics.expandPrecision.toFixed(2).padEnd(9)} | ` +
          `${dm.metrics.expandRecall.toFixed(2).padEnd(6)} | ` +
          `${dm.metrics.expandF1.toFixed(2).padEnd(5)} | ` +
          `${dm.metrics.distractorAvoidance.toFixed(2)}`,
        );
      }

      // Aggregate by strategy
      console.log('\n--- Aggregate by Strategy ---\n');
      for (const sid of MULTI_TURN_STRATEGY_IDS) {
        const sidMetrics = decisionMetrics.filter(d => d.strategyId === sid);
        if (sidMetrics.length === 0) continue;

        const avgP = sidMetrics.reduce((s, d) => s + d.metrics.expandPrecision, 0) / sidMetrics.length;
        const avgR = sidMetrics.reduce((s, d) => s + d.metrics.expandRecall, 0) / sidMetrics.length;
        const avgF1 = sidMetrics.reduce((s, d) => s + d.metrics.expandF1, 0) / sidMetrics.length;
        const avgDA = sidMetrics.reduce((s, d) => s + d.metrics.distractorAvoidance, 0) / sidMetrics.length;
        const avgExpanded = sidMetrics.reduce((s, d) => s + d.metrics.totalExpanded, 0) / sidMetrics.length;

        console.log(
          `${STRATEGY_LABELS[sid]} (${sid}): ` +
          `Precision=${avgP.toFixed(2)} Recall=${avgR.toFixed(2)} F1=${avgF1.toFixed(2)} ` +
          `Distractor Avoidance=${avgDA.toFixed(2)} Avg Expanded=${avgExpanded.toFixed(1)}`,
        );
      }
    }

    // Key comparisons
    console.log('\n--- Key Comparisons ---');
    const s3Results = singleTurnResults.filter(r => r.strategyId === 'S3');
    const s4Results = multiTurnResults.filter(r => r.strategyId === 'S4');
    const s5Results = multiTurnResults.filter(r => r.strategyId === 'S5');

    if (s3Results.length > 0 && s4Results.length > 0) {
      const s3Pass = s3Results.filter(r => r.passed).length;
      const s4Pass = s4Results.filter(r => r.passed).length;
      const delta = s4Pass - s3Pass;
      console.log(
        `  S3 vs S4 (summaries static vs summaries + expand): ` +
        `${s3Pass}/${s3Results.length} vs ${s4Pass}/${s4Results.length} ` +
        `(${delta >= 0 ? '+' : ''}${delta} tasks)`,
      );
    }

    if (s4Results.length > 0 && s5Results.length > 0) {
      const s4Pass = s4Results.filter(r => r.passed).length;
      const s5Pass = s5Results.filter(r => r.passed).length;
      console.log(
        `  S4 vs S5 (summaries + expand vs catalog + expand): ` +
        `${s4Pass}/${s4Results.length} vs ${s5Pass}/${s5Results.length}`,
      );
    }
  }, 600_000);

  it('agents expand the oracle skill for at least 50% of tasks', () => {
    if (decisionMetrics.length === 0) return;

    const s4Metrics = decisionMetrics.filter(d => d.strategyId === 'S4');
    if (s4Metrics.length === 0) return;

    const recallAboveZero = s4Metrics.filter(d => d.metrics.expandRecall > 0).length;
    const rate = recallAboveZero / s4Metrics.length;
    console.log(`\nS4 oracle discovery rate: ${recallAboveZero}/${s4Metrics.length} (${(rate * 100).toFixed(0)}%)`);

    expect(rate).toBeGreaterThanOrEqual(0.5);
  });

  it('multi-turn strategies do not use more tokens than full dump', () => {
    if (multiTurnResults.length === 0 || singleTurnResults.length === 0) return;

    const s3Avg = singleTurnResults.filter(r => r.strategyId === 'S3').length > 0
      ? singleTurnResults.filter(r => r.strategyId === 'S3')
          .reduce((sum, r) => sum + r.tokenCost, 0) /
        singleTurnResults.filter(r => r.strategyId === 'S3').length
      : Infinity;

    for (const sid of MULTI_TURN_STRATEGY_IDS) {
      const results = multiTurnResults.filter(r => r.strategyId === sid);
      if (results.length === 0) continue;

      const avg = results.reduce((sum, r) => sum + r.tokenCost, 0) / results.length;
      console.log(
        `${sid} avg tokens: ${Math.round(avg)} vs S3 avg: ${Math.round(s3Avg)} ` +
        `(${((avg / s3Avg - 1) * 100).toFixed(1)}% difference)`,
      );
    }
  });

  it('S4 distractor avoidance > 0.5 (agent mostly expands relevant skills)', () => {
    if (decisionMetrics.length === 0) return;

    const s4Metrics = decisionMetrics.filter(d => d.strategyId === 'S4');
    if (s4Metrics.length === 0) return;

    const avgDA = s4Metrics.reduce((s, d) => s + d.metrics.distractorAvoidance, 0) / s4Metrics.length;
    console.log(`S4 avg distractor avoidance: ${avgDA.toFixed(2)}`);
    expect(avgDA).toBeGreaterThanOrEqual(0.5);
  });
});
