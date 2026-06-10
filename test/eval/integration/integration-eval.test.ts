import { describe, it, expect } from 'vitest';

/**
 * Phase 2.1: Four-Condition Integration Evaluation
 *
 * Runs each task under four conditions (no skills, oracle, full dump, served)
 * and measures task completion rate and token cost. Requires Claude CLI.
 *
 * Enable with: RUN_INTEGRATION_EVAL=1
 * Configure model: EVAL_MODEL=haiku (default)
 * Configure timeout: EVAL_TIMEOUT=120000 (default)
 */

import { execSync } from 'child_process';
import { EVAL_TASKS } from './tasks/index.js';
import {
  setupConditionA,
  setupConditionB,
  setupConditionC,
  setupConditionD,
  type ConditionId,
} from './conditions.js';
import { runTaskWithCondition, type RunResult } from './runner.js';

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
  process.env.RUN_INTEGRATION_EVAL === '1' && isClaudeInstalled();

const describeOrSkip = shouldRun ? describe : describe.skip;

describeOrSkip('Phase 2.1: Four-Condition Integration Evaluation', () => {
  const allResults: RunResult[] = [];

  it('runs all tasks under all conditions', async () => {
    for (const task of EVAL_TASKS) {
      console.log(`\n========== Task: ${task.id} ==========`);

      const conditions = [
        await setupConditionA(),
        await setupConditionB(task.oracleSkill),
        await setupConditionC(task.oracleSkill, DISTRACTOR_COUNT, task.distractorTags),
        await setupConditionD(task.oracleSkill, DISTRACTOR_COUNT, task.distractorTags),
      ];

      for (const condition of conditions) {
        console.log(`  Condition ${condition.id} (${condition.label})...`);
        const result = runTaskWithCondition(task, condition);
        allResults.push(result);

        const status = result.passed ? 'PASS' : 'FAIL';
        console.log(`    ${status} | tokens: ${result.tokenCost} | ${result.durationMs}ms`);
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

    // Summary table
    console.log('\n\n========== RESULTS SUMMARY ==========\n');

    const conditionIds: ConditionId[] = ['none', 'oracle', 'full-dump', 'served'];
    const conditionLabels: Record<ConditionId, string> = {
      'none': 'No Skills',
      'oracle': 'Oracle',
      'full-dump': 'Full Dump',
      'served': 'Served',
    };

    // Per-task results
    console.log('Task\t\t\tNo Skills\tOracle\t\tFull Dump\tServed');
    console.log('─'.repeat(80));
    for (const task of EVAL_TASKS) {
      const cols = conditionIds.map(cid => {
        const r = allResults.find(r => r.taskId === task.id && r.conditionId === cid);
        if (!r) return '---';
        return r.passed ? `PASS (${r.tokenCost})` : `FAIL (${r.tokenCost})`;
      });
      console.log(`${task.id.padEnd(20)}\t${cols.join('\t')}`);
    }

    // Aggregate stats
    console.log('\n--- Aggregate ---');
    for (const cid of conditionIds) {
      const condResults = allResults.filter(r => r.conditionId === cid);
      const passCount = condResults.filter(r => r.passed).length;
      const totalTokens = condResults.reduce((sum, r) => sum + r.tokenCost, 0);
      const avgTokens = condResults.length > 0 ? Math.round(totalTokens / condResults.length) : 0;
      const avgDuration = condResults.length > 0
        ? Math.round(condResults.reduce((sum, r) => sum + r.durationMs, 0) / condResults.length)
        : 0;
      console.log(
        `${conditionLabels[cid].padEnd(12)}: ` +
        `${passCount}/${condResults.length} passed ` +
        `(${(passCount / Math.max(condResults.length, 1) * 100).toFixed(0)}%) | ` +
        `avg tokens: ${avgTokens} | avg time: ${avgDuration}ms`
      );
    }

    // Compute normalized gain: (served - none) / (oracle - none)
    const nonePass = allResults.filter(r => r.conditionId === 'none' && r.passed).length;
    const oraclePass = allResults.filter(r => r.conditionId === 'oracle' && r.passed).length;
    const servedPass = allResults.filter(r => r.conditionId === 'served' && r.passed).length;
    const totalTasks = EVAL_TASKS.length;

    const noneRate = nonePass / totalTasks;
    const oracleRate = oraclePass / totalTasks;
    const servedRate = servedPass / totalTasks;

    if (oracleRate > noneRate) {
      const normalizedGain = (servedRate - noneRate) / (oracleRate - noneRate);
      console.log(`\nNormalized gain (served vs oracle): ${(normalizedGain * 100).toFixed(1)}%`);
    }

    // Negative delta detection (Phase 2.3)
    console.log('\n--- Negative Delta Detection ---');
    let negativeDeltaCount = 0;
    for (const task of EVAL_TASKS) {
      const noneResult = allResults.find(r => r.taskId === task.id && r.conditionId === 'none');
      const servedResult = allResults.find(r => r.taskId === task.id && r.conditionId === 'served');
      if (noneResult && servedResult) {
        if (noneResult.passed && !servedResult.passed) {
          negativeDeltaCount++;
          console.log(`  ⚠ ${task.id}: passed without skills but FAILED with served skills`);
        }
      }
    }
    if (negativeDeltaCount === 0) {
      console.log('  No negative deltas detected.');
    } else {
      console.log(`  ${negativeDeltaCount}/${totalTasks} tasks showed negative delta (${(negativeDeltaCount / totalTasks * 100).toFixed(0)}%)`);
    }
  }, EVAL_TASKS.length * 4 * 150_000); // generous timeout: 4 conditions × 150s each × N tasks

  it('served condition passes at least as often as no-skills', () => {
    if (allResults.length === 0) return;

    const nonePass = allResults.filter(r => r.conditionId === 'none' && r.passed).length;
    const servedPass = allResults.filter(r => r.conditionId === 'served' && r.passed).length;

    expect(servedPass).toBeGreaterThanOrEqual(nonePass);
  });

  it('served condition uses fewer tokens than full-dump', () => {
    if (allResults.length === 0) return;

    const fullDumpTokens = allResults
      .filter(r => r.conditionId === 'full-dump')
      .reduce((sum, r) => sum + r.tokenCost, 0);
    const servedTokens = allResults
      .filter(r => r.conditionId === 'served')
      .reduce((sum, r) => sum + r.tokenCost, 0);

    expect(servedTokens).toBeLessThan(fullDumpTokens);
  });

  it('negative delta rate is below 20%', () => {
    if (allResults.length === 0) return;

    let negativeDeltaCount = 0;
    for (const task of EVAL_TASKS) {
      const noneResult = allResults.find(r => r.taskId === task.id && r.conditionId === 'none');
      const servedResult = allResults.find(r => r.taskId === task.id && r.conditionId === 'served');
      if (noneResult?.passed && !servedResult?.passed) {
        negativeDeltaCount++;
      }
    }

    expect(negativeDeltaCount / EVAL_TASKS.length).toBeLessThan(0.2);
  });
});
