/**
 * Standalone batch runner for disclosure eval.
 *
 * Supports parallel execution via per-task result files.
 * Multiple instances can run concurrently on different task ranges.
 *
 * Usage:
 *   npx tsx test/eval/disclosure/batch-runner.ts [startIdx] [endIdx]
 *   npx tsx test/eval/disclosure/batch-runner.ts merge    # merge all per-task files
 *   npx tsx test/eval/disclosure/batch-runner.ts summary  # print summary from merged
 */

import { DISCLOSURE_TASKS } from './tasks.js';
import {
  STRATEGY_IDS,
  STRATEGY_LABELS,
  setupStrategy,
  type StrategyId,
} from './strategies.js';
import { runTaskWithStrategy, type DisclosureRunResult } from './runner.js';
import * as fs from 'fs';
import * as path from 'path';

const SCRIPT_DIR = path.dirname(new URL(import.meta.url).pathname);
const RESULTS_DIR = path.join(SCRIPT_DIR, 'results');
const MERGED_FILE = path.join(SCRIPT_DIR, 'results.json');
const DISTRACTOR_COUNT = 50;
const MAX_RETRIES = 3;
const BASE_BACKOFF_MS = 30_000;

function isRetriable(result: DisclosureRunResult): boolean {
  if (result.passed) return false;
  if (!result.error) return false;
  // exit 1 with no model output (tokens ≈ skill context) = API/rate limit error
  if (result.error.includes('exit 1') && result.tokenCost <= result.skillContextTokens + 500) return true;
  // exit null = connection/process error
  if (result.error.includes('exit null')) return true;
  return false;
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function taskResultFile(taskId: string): string {
  return path.join(RESULTS_DIR, `${taskId}.json`);
}

function loadTaskResults(taskId: string): DisclosureRunResult[] {
  const file = taskResultFile(taskId);
  if (!fs.existsSync(file)) return [];
  try {
    return JSON.parse(fs.readFileSync(file, 'utf-8'));
  } catch { return []; }
}

function saveTaskResults(taskId: string, results: DisclosureRunResult[]): void {
  fs.mkdirSync(RESULTS_DIR, { recursive: true });
  fs.writeFileSync(taskResultFile(taskId), JSON.stringify(results, null, 2));
}

function mergeAllResults(): DisclosureRunResult[] {
  const all: DisclosureRunResult[] = [];
  if (!fs.existsSync(RESULTS_DIR)) return all;
  for (const file of fs.readdirSync(RESULTS_DIR).filter(f => f.endsWith('.json'))) {
    try {
      const results = JSON.parse(fs.readFileSync(path.join(RESULTS_DIR, file), 'utf-8'));
      all.push(...results);
    } catch { /* skip corrupt */ }
  }
  return all;
}

async function runBatch(startIdx: number, endIdx: number) {
  const tasks = DISCLOSURE_TASKS.slice(startIdx, endIdx);
  console.log(`Running tasks ${startIdx}-${endIdx - 1} (${tasks.length} tasks, ${STRATEGY_IDS.length} strategies each)`);

  for (const task of tasks) {
    console.log(`\n========== Task: ${task.id} (${task.difficulty}) ==========`);
    const taskResults = loadTaskResults(task.id);

    for (const strategyId of STRATEGY_IDS) {
      const existing = taskResults.find(r => r.strategyId === strategyId);
      if (existing) {
        console.log(`  ${strategyId} — cached: ${existing.passed ? 'PASS' : 'FAIL'}`);
        continue;
      }

      const strategy = await setupStrategy(strategyId, task, DISTRACTOR_COUNT);
      console.log(`  ${strategyId} (${strategy.label})...`);

      let result = runTaskWithStrategy(task, strategy);

      for (let attempt = 1; attempt <= MAX_RETRIES && isRetriable(result); attempt++) {
        const backoff = BASE_BACKOFF_MS * attempt;
        console.log(`    ↻ Retriable failure (attempt ${attempt}/${MAX_RETRIES}), waiting ${backoff / 1000}s...`);
        await sleep(backoff);
        result = runTaskWithStrategy(task, strategy);
      }

      taskResults.push(result);

      const status = result.passed ? 'PASS' : 'FAIL';
      console.log(
        `    ${status} | tokens: ${result.tokenCost} ` +
        `| skill ctx: ${result.skillContextTokens} | ${result.durationMs}ms`,
      );
      if (result.error) {
        console.log(`    Error: ${result.error.slice(0, 200)}`);
      }

      saveTaskResults(task.id, taskResults);
    }
  }

  const all = mergeAllResults();
  console.log(`\n--- ${all.length}/${DISCLOSURE_TASKS.length * STRATEGY_IDS.length} total runs complete ---`);
}

function printSummary(allResults: DisclosureRunResult[]) {
  console.log('\n========== RESULTS SUMMARY ==========\n');

  // Per-task grid
  const header = ['Task'.padEnd(28), 'Diff'.padEnd(8), ...STRATEGY_IDS].join('\t');
  console.log(header);
  console.log('─'.repeat(120));

  for (const task of DISCLOSURE_TASKS) {
    const cols = STRATEGY_IDS.map(sid => {
      const r = allResults.find(r => r.taskId === task.id && r.strategyId === sid);
      if (!r) return '---';
      return r.passed ? `PASS` : `FAIL`;
    });
    console.log(`${task.id.padEnd(28)}\t${task.difficulty.padEnd(8)}\t${cols.join('\t')}`);
  }

  // Aggregate by strategy
  console.log('\n--- Aggregate by Strategy ---');
  for (const sid of STRATEGY_IDS) {
    const results = allResults.filter(r => r.strategyId === sid);
    const passCount = results.filter(r => r.passed).length;
    const totalTokens = results.reduce((sum, r) => sum + r.tokenCost, 0);
    const avgTokens = results.length > 0 ? Math.round(totalTokens / results.length) : 0;
    const avgSkillCtx = results.length > 0
      ? Math.round(results.reduce((sum, r) => sum + r.skillContextTokens, 0) / results.length)
      : 0;
    console.log(
      `${STRATEGY_LABELS[sid].padEnd(16)}: ` +
      `${passCount}/${results.length} passed ` +
      `(${(passCount / Math.max(results.length, 1) * 100).toFixed(0)}%) | ` +
      `avg tokens: ${avgTokens} | skill ctx: ${avgSkillCtx}`,
    );
  }

  // By difficulty
  console.log('\n--- By Difficulty ---');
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
        `${passCount}/${results.length} (${(passCount / results.length * 100).toFixed(0)}%) | avg tokens: ${avgTokens}`,
      );
    }
  }

  // Cost-of-pass
  console.log('\n--- Cost-of-Pass (tokens per successful completion) ---');
  for (const sid of STRATEGY_IDS) {
    const passed = allResults.filter(r => r.strategyId === sid && r.passed);
    if (passed.length === 0) {
      console.log(`  ${STRATEGY_LABELS[sid].padEnd(16)}: N/A (no passes)`);
      continue;
    }
    const costOfPass = Math.round(
      passed.reduce((sum, r) => sum + r.tokenCost, 0) / passed.length,
    );
    console.log(`  ${STRATEGY_LABELS[sid].padEnd(16)}: ${costOfPass} tokens/pass (${passed.length} passes)`);
  }

  // Negative delta detection
  console.log('\n--- Negative Deltas ---');
  for (const sid of ['S6', 'S7'] as const) {
    let count = 0;
    for (const task of DISCLOSURE_TASKS) {
      const s0 = allResults.find(r => r.taskId === task.id && r.strategyId === 'S0');
      const s = allResults.find(r => r.taskId === task.id && r.strategyId === sid);
      if (s0?.passed && !s?.passed) {
        count++;
        console.log(`  ⚠ ${task.id}: passed S0 but FAILED ${sid}`);
      }
    }
    if (count === 0) console.log(`  ${sid}: No negative deltas.`);
  }

  // S3 vs S2 comparison
  console.log('\n--- Key Comparisons ---');
  const s2Pass = allResults.filter(r => r.strategyId === 'S2' && r.passed).length;
  const s3Pass = allResults.filter(r => r.strategyId === 'S3' && r.passed).length;
  const s6Pass = allResults.filter(r => r.strategyId === 'S6' && r.passed).length;
  const s7Pass = allResults.filter(r => r.strategyId === 'S7' && r.passed).length;
  const s0Pass = allResults.filter(r => r.strategyId === 'S0' && r.passed).length;
  const total = new Set(allResults.map(r => r.taskId)).size;
  console.log(`  S3 vs S2 (summaries vs dump): ${s3Pass} vs ${s2Pass} / ${total}`);
  console.log(`  S6 vs S0 (served vs none):    ${s6Pass} vs ${s0Pass} / ${total}`);
  console.log(`  S7 vs S0 (adaptive vs none):  ${s7Pass} vs ${s0Pass} / ${total}`);
}

// --- CLI entry point ---
const command = process.argv[2];

if (command === 'merge') {
  const all = mergeAllResults();
  fs.writeFileSync(MERGED_FILE, JSON.stringify(all, null, 2));
  console.log(`Merged ${all.length} results from ${fs.readdirSync(RESULTS_DIR).filter(f => f.endsWith('.json')).length} task files`);
} else if (command === 'summary') {
  const all = mergeAllResults();
  printSummary(all);
} else {
  const startIdx = Number(process.argv[2] ?? 0);
  const endIdx = Number(process.argv[3] ?? DISCLOSURE_TASKS.length);
  runBatch(startIdx, endIdx).catch(console.error);
}
