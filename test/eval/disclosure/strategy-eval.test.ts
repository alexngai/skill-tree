import { describe, it, expect } from 'vitest';

/**
 * Phase 3.1: Strategy Comparison Evaluation
 *
 * Compares progressive disclosure strategies across task difficulty tiers.
 * Tests the adaptive retrieval paradox: do agents perform better with
 * summaries-only (S3) than with full dumps (S2)?
 *
 * Strategies:
 *   S0: No skills (baseline)
 *   S1: Oracle skill pre-expanded
 *   S2: All skills fully expanded (full dump)
 *   S3: All skills as summaries only (no instructions)
 *   S6: SkillGraphServer selects and renders loadout
 *
 * Enable with: RUN_DISCLOSURE_EVAL=1
 * Configure model: EVAL_MODEL=haiku (default)
 * Configure timeout: EVAL_TIMEOUT=120000 (default)
 */

import { execSync } from 'child_process';
import { DISCLOSURE_TASKS, TASK_TIERS, type DisclosureTask } from './tasks.js';
import {
  STRATEGY_IDS,
  STRATEGY_LABELS,
  setupStrategy,
  type StrategyId,
} from './strategies.js';
import { runTaskWithStrategy, type DisclosureRunResult } from './runner.js';

const DISTRACTOR_COUNT = 50;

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

describeOrSkip('Phase 3.1: Strategy Comparison', () => {
  const allResults: DisclosureRunResult[] = [];

  it('runs all tasks under all strategies', async () => {
    for (const task of DISCLOSURE_TASKS) {
      console.log(`\n========== Task: ${task.id} (${task.difficulty}) ==========`);

      for (const strategyId of STRATEGY_IDS) {
        const strategy = await setupStrategy(strategyId, task, DISTRACTOR_COUNT);
        console.log(`  ${strategyId} (${strategy.label})...`);

        const result = runTaskWithStrategy(task, strategy);
        allResults.push(result);

        const status = result.passed ? 'PASS' : 'FAIL';
        console.log(
          `    ${status} | tokens: ${result.tokenCost} ` +
          `| skill ctx: ${result.skillContextTokens} | ${result.durationMs}ms`,
        );
        if (result.error) {
          console.log(`    Error: ${result.error.slice(0, 200)}`);
        }
        for (const v of result.verifyDetails) {
          if (!v.passed) {
            console.log(`    ✗ ${v.check}: ${v.detail}`);
          }
        }
      }
    }

    // =====================================================
    // Summary table
    // =====================================================
    console.log('\n\n========== RESULTS SUMMARY ==========\n');

    // Per-task results
    const header = ['Task', 'Diff', ...STRATEGY_IDS.map(s => STRATEGY_LABELS[s])].join('\t');
    console.log(header);
    console.log('─'.repeat(100));

    for (const task of DISCLOSURE_TASKS) {
      const cols = STRATEGY_IDS.map(sid => {
        const r = allResults.find(r => r.taskId === task.id && r.strategyId === sid);
        if (!r) return '---';
        return r.passed ? `PASS (${r.tokenCost})` : `FAIL (${r.tokenCost})`;
      });
      console.log(`${task.id.padEnd(20)}\t${task.difficulty}\t${cols.join('\t')}`);
    }

    // =====================================================
    // Aggregate by strategy
    // =====================================================
    console.log('\n--- Aggregate by Strategy ---');
    for (const sid of STRATEGY_IDS) {
      const results = allResults.filter(r => r.strategyId === sid);
      const passCount = results.filter(r => r.passed).length;
      const totalTokens = results.reduce((sum, r) => sum + r.tokenCost, 0);
      const avgTokens = results.length > 0 ? Math.round(totalTokens / results.length) : 0;
      const avgDuration = results.length > 0
        ? Math.round(results.reduce((sum, r) => sum + r.durationMs, 0) / results.length)
        : 0;
      const avgSkillCtx = results.length > 0
        ? Math.round(results.reduce((sum, r) => sum + r.skillContextTokens, 0) / results.length)
        : 0;
      console.log(
        `${STRATEGY_LABELS[sid].padEnd(16)}: ` +
        `${passCount}/${results.length} passed ` +
        `(${(passCount / Math.max(results.length, 1) * 100).toFixed(0)}%) | ` +
        `avg tokens: ${avgTokens} | skill ctx: ${avgSkillCtx} | avg time: ${avgDuration}ms`,
      );
    }

    // =====================================================
    // Aggregate by difficulty tier
    // =====================================================
    console.log('\n--- Aggregate by Difficulty ---');
    for (const difficulty of ['easy', 'medium', 'hard'] as const) {
      console.log(`\n  ${difficulty.toUpperCase()}:`);
      for (const sid of STRATEGY_IDS) {
        const results = allResults.filter(
          r => r.strategyId === sid && r.taskDifficulty === difficulty,
        );
        if (results.length === 0) continue;
        const passCount = results.filter(r => r.passed).length;
        const avgTokens = Math.round(
          results.reduce((sum, r) => sum + r.tokenCost, 0) / results.length,
        );
        console.log(
          `    ${STRATEGY_LABELS[sid].padEnd(16)}: ` +
          `${passCount}/${results.length} ` +
          `(${(passCount / results.length * 100).toFixed(0)}%) | avg tokens: ${avgTokens}`,
        );
      }
    }

    // =====================================================
    // Key comparisons
    // =====================================================
    console.log('\n--- Key Comparisons ---');

    const s0Results = allResults.filter(r => r.strategyId === 'S0');
    const s2Results = allResults.filter(r => r.strategyId === 'S2');
    const s3Results = allResults.filter(r => r.strategyId === 'S3');
    const s6Results = allResults.filter(r => r.strategyId === 'S6');

    const s0Pass = s0Results.filter(r => r.passed).length;
    const s2Pass = s2Results.filter(r => r.passed).length;
    const s3Pass = s3Results.filter(r => r.passed).length;
    const s6Pass = s6Results.filter(r => r.passed).length;
    const total = DISCLOSURE_TASKS.length;

    console.log(`  S3 vs S2 (summaries-only vs full dump): ${s3Pass}/${total} vs ${s2Pass}/${total}`);
    console.log(`  S6 vs S2 (served vs full dump): ${s6Pass}/${total} vs ${s2Pass}/${total}`);
    console.log(`  S6 vs S0 (served vs baseline): ${s6Pass}/${total} vs ${s0Pass}/${total}`);

    const s2Tokens = s2Results.reduce((sum, r) => sum + r.tokenCost, 0) / Math.max(s2Results.length, 1);
    const s3Tokens = s3Results.reduce((sum, r) => sum + r.tokenCost, 0) / Math.max(s3Results.length, 1);
    const s6Tokens = s6Results.reduce((sum, r) => sum + r.tokenCost, 0) / Math.max(s6Results.length, 1);

    console.log(`  Token savings S3 vs S2: ${((1 - s3Tokens / s2Tokens) * 100).toFixed(1)}%`);
    console.log(`  Token savings S6 vs S2: ${((1 - s6Tokens / s2Tokens) * 100).toFixed(1)}%`);

    // Cost-of-pass (tokens per successful completion)
    console.log('\n--- Cost-of-Pass (tokens per successful completion) ---');
    for (const sid of STRATEGY_IDS) {
      const results = allResults.filter(r => r.strategyId === sid);
      const passed = results.filter(r => r.passed);
      if (passed.length === 0) {
        console.log(`  ${STRATEGY_LABELS[sid].padEnd(16)}: N/A (no passes)`);
        continue;
      }
      const costOfPass = Math.round(
        passed.reduce((sum, r) => sum + r.tokenCost, 0) / passed.length,
      );
      console.log(`  ${STRATEGY_LABELS[sid].padEnd(16)}: ${costOfPass} tokens/pass`);
    }

    // Negative delta detection
    console.log('\n--- Negative Delta Detection ---');
    for (const sid of ['S6', 'S7'] as const) {
      let negativeDeltaCount = 0;
      for (const task of DISCLOSURE_TASKS) {
        const s0Result = allResults.find(r => r.taskId === task.id && r.strategyId === 'S0');
        const sResult = allResults.find(r => r.taskId === task.id && r.strategyId === sid);
        if (s0Result?.passed && !sResult?.passed) {
          negativeDeltaCount++;
          console.log(`  ⚠ ${task.id}: passed S0 but FAILED ${sid}`);
        }
      }
      if (negativeDeltaCount === 0) {
        console.log(`  ${sid}: No negative deltas detected.`);
      } else {
        console.log(
          `  ${sid}: ${negativeDeltaCount}/${total} tasks showed negative delta ` +
          `(${(negativeDeltaCount / total * 100).toFixed(0)}%)`,
        );
      }
    }
  }, DISCLOSURE_TASKS.length * STRATEGY_IDS.length * 150_000);

  it('served condition (S6) passes at least as often as no-skills (S0)', () => {
    if (allResults.length === 0) return;
    const s0Pass = allResults.filter(r => r.strategyId === 'S0' && r.passed).length;
    const s6Pass = allResults.filter(r => r.strategyId === 'S6' && r.passed).length;
    expect(s6Pass).toBeGreaterThanOrEqual(s0Pass);
  });

  it('served condition (S6) uses fewer tokens than full dump (S2)', () => {
    if (allResults.length === 0) return;
    const s2Tokens = allResults
      .filter(r => r.strategyId === 'S2')
      .reduce((sum, r) => sum + r.tokenCost, 0);
    const s6Tokens = allResults
      .filter(r => r.strategyId === 'S6')
      .reduce((sum, r) => sum + r.tokenCost, 0);
    expect(s6Tokens).toBeLessThan(s2Tokens);
  });

  it('summaries-only (S3) uses fewer tokens than full dump (S2)', () => {
    if (allResults.length === 0) return;
    const s2Tokens = allResults
      .filter(r => r.strategyId === 'S2')
      .reduce((sum, r) => sum + r.tokenCost, 0);
    const s3Tokens = allResults
      .filter(r => r.strategyId === 'S3')
      .reduce((sum, r) => sum + r.tokenCost, 0);
    expect(s3Tokens).toBeLessThan(s2Tokens);
  });

  it('negative delta rate is below 20% for S6 and S7', () => {
    if (allResults.length === 0) return;
    for (const sid of ['S6', 'S7'] as const) {
      let negativeDeltaCount = 0;
      for (const task of DISCLOSURE_TASKS) {
        const s0Result = allResults.find(r => r.taskId === task.id && r.strategyId === 'S0');
        const sResult = allResults.find(r => r.taskId === task.id && r.strategyId === sid);
        if (s0Result?.passed && !sResult?.passed) {
          negativeDeltaCount++;
        }
      }
      expect(negativeDeltaCount / DISCLOSURE_TASKS.length).toBeLessThan(0.2);
    }
  });

  it('adaptive strategy (S7) uses fewer tokens than full dump (S2)', () => {
    if (allResults.length === 0) return;
    const s2Tokens = allResults
      .filter(r => r.strategyId === 'S2')
      .reduce((sum, r) => sum + r.tokenCost, 0);
    const s7Tokens = allResults
      .filter(r => r.strategyId === 'S7')
      .reduce((sum, r) => sum + r.tokenCost, 0);
    expect(s7Tokens).toBeLessThan(s2Tokens);
  });
});
