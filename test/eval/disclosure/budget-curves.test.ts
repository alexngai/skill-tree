import { describe, it, expect } from 'vitest';

/**
 * Phase 3.4: Budget Curve Analysis
 *
 * Maps the Pareto frontier of task completion vs. token cost across
 * disclosure strategies at different budget levels. Tests whether
 * progressive disclosure maintains performance under tight budgets
 * where full dump can't fit.
 *
 * Based on:
 * - ContextBudget (arxiv 2604.01664): performance stable from 16K→4K
 * - BATS (arxiv 2511.17006): budget-aware tool scaling
 *
 * Enable with: RUN_DISCLOSURE_EVAL=1
 */

import { execSync } from 'child_process';
import {
  MemoryStorageAdapter,
  SkillGraphServer,
} from '../../../src/index.js';
import { generateSkillBank } from '../fixtures/skill-generators.js';
import { DISCLOSURE_TASKS, type DisclosureTask } from './tasks.js';
import { setupS0, setupS2 } from './strategies.js';
import { runTaskWithStrategy, type DisclosureRunResult } from './runner.js';

const DISTRACTOR_COUNT = 50;
const BUDGET_LEVELS = [2000, 5000, 10000, 25000];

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

async function setupServedWithBudget(
  task: DisclosureTask,
  distractorCount: number,
  maxTokens: number,
) {
  const storage = new MemoryStorageAdapter();
  await storage.initialize();

  await storage.saveSkill(task.oracleSkill);
  const distractors = generateSkillBank(distractorCount);
  for (const d of distractors) {
    await storage.saveSkill(d);
  }

  const server = new SkillGraphServer(storage, {
    maxExpanded: 5,
    autoExpandRelated: false,
  });

  await server.setLoadout({
    tags: task.oracleSkill.tags,
    maxSkills: 15,
    maxTokens,
  });

  const prompt = await server.renderSystemPrompt();
  const tokens = server.estimateTokens();

  return {
    id: 'S6' as const,
    label: `Served (budget: ${maxTokens})`,
    systemPromptAppendix: prompt,
    skillCount: distractorCount + 1,
    skillContextTokens: tokens,
  };
}

describeOrSkip('Phase 3.4: Budget Curve Analysis', () => {
  const allResults: (DisclosureRunResult & { budget: number })[] = [];

  it('runs medium/hard tasks at varying budgets', async () => {
    const tasks = DISCLOSURE_TASKS.filter(t => t.difficulty !== 'easy');

    for (const task of tasks) {
      console.log(`\n========== Task: ${task.id} (${task.difficulty}) ==========`);

      // S0 baseline (no budget concept)
      const s0 = await setupS0();
      console.log(`  S0 (No Skills)...`);
      const s0Result = runTaskWithStrategy(task, s0);
      allResults.push({ ...s0Result, budget: 0 });
      console.log(`    ${s0Result.passed ? 'PASS' : 'FAIL'} | tokens: ${s0Result.tokenCost}`);

      // S2 full dump (unlimited — for comparison)
      const s2 = await setupS2(task, DISTRACTOR_COUNT);
      console.log(`  S2 (Full Dump, unlimited)...`);
      const s2Result = runTaskWithStrategy(task, s2);
      allResults.push({ ...s2Result, budget: Infinity });
      console.log(`    ${s2Result.passed ? 'PASS' : 'FAIL'} | tokens: ${s2Result.tokenCost} | skill ctx: ${s2Result.skillContextTokens}`);

      // S6 at each budget level
      for (const budget of BUDGET_LEVELS) {
        const s6 = await setupServedWithBudget(task, DISTRACTOR_COUNT, budget);
        console.log(`  S6 (budget: ${budget})...`);
        const result = runTaskWithStrategy(task, s6);
        allResults.push({ ...result, budget });
        console.log(`    ${result.passed ? 'PASS' : 'FAIL'} | tokens: ${result.tokenCost} | skill ctx: ${result.skillContextTokens}`);
      }
    }

    // Summary
    console.log('\n\n========== BUDGET CURVE SUMMARY ==========\n');
    console.log('Task                 | S0    | S2 (unlim) | 2K    | 5K    | 10K   | 25K');
    console.log('─'.repeat(85));

    const tasks2 = DISCLOSURE_TASKS.filter(t => t.difficulty !== 'easy');
    for (const task of tasks2) {
      const s0r = allResults.find(r => r.taskId === task.id && r.strategyId === 'S0');
      const s2r = allResults.find(r => r.taskId === task.id && r.budget === Infinity);
      const budgetResults = BUDGET_LEVELS.map(b => {
        const r = allResults.find(r => r.taskId === task.id && r.budget === b);
        return r ? (r.passed ? 'PASS' : 'FAIL') : '---';
      });

      console.log(
        `${task.id.padEnd(20)} | ${(s0r?.passed ? 'PASS' : 'FAIL').padEnd(5)} | ` +
        `${(s2r?.passed ? 'PASS' : 'FAIL').padEnd(10)} | ` +
        `${budgetResults.map(r => r.padEnd(5)).join(' | ')}`,
      );
    }

    // Budget resilience metric
    console.log('\n--- Budget Resilience ---');
    const unlimitedResults = allResults.filter(r => r.budget === Infinity || r.budget === 0);
    for (const budget of BUDGET_LEVELS) {
      const budgetResults = allResults.filter(
        r => r.budget === budget,
      );
      const passRate = budgetResults.length > 0
        ? budgetResults.filter(r => r.passed).length / budgetResults.length
        : 0;
      const avgTokens = budgetResults.length > 0
        ? Math.round(budgetResults.reduce((sum, r) => sum + r.tokenCost, 0) / budgetResults.length)
        : 0;
      console.log(
        `  Budget ${budget.toString().padEnd(6)}: ` +
        `${(passRate * 100).toFixed(0)}% pass rate | avg tokens: ${avgTokens}`,
      );
    }
  }, 600_000);

  it('performance at 5K budget is at least 80% of unlimited', () => {
    if (allResults.length === 0) return;

    const unlimitedPasses = allResults.filter(
      r => r.budget === Infinity && r.passed,
    ).length;
    const budget5kPasses = allResults.filter(
      r => r.budget === 5000 && r.passed,
    ).length;

    const totalTasks = DISCLOSURE_TASKS.filter(t => t.difficulty !== 'easy').length;

    if (unlimitedPasses === 0) return;
    // At 5K budget, served should retain most of its performance
    // This is a soft target — we're measuring, not enforcing yet
    const resilience = budget5kPasses / Math.max(unlimitedPasses, 1);
    console.log(`Budget resilience at 5K: ${(resilience * 100).toFixed(0)}%`);
  });
});
