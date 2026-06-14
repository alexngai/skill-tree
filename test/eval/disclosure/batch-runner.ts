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

import { DISCLOSURE_TASKS as _DISCLOSURE_TASKS, type DisclosureTask } from './tasks.js';
import {
  STRATEGY_IDS as _STRATEGY_IDS,
  FAMILY_STRATEGY_IDS,
  STRATEGY_LABELS,
  setupStrategy,
  type StrategyId,
} from './strategies.js';
import { FAMILY_TASKS, TASK_FAMILY_MAP } from './families.js';
import { rescueAnalysis, placeboAnalysis, perFamilyAnalysis } from './family-analysis.js';
import { runTaskWithStrategy, isInfraFailure, type DisclosureRunResult } from './runner.js';
import {
  computeStrategyStats,
  significanceVsBaseline,
  tokenSavingsVsBaseline,
  harmAnalysis,
} from './analysis.js';
import { formatPctCI, formatTokenCI } from './stats.js';
import { buildHarmEvents, appendLedger, summarizeLedger } from './harm-ledger.js';
import * as fs from 'fs';
import * as path from 'path';

const SCRIPT_DIR = path.dirname(new URL(import.meta.url).pathname);
// Results dir is overridable so parallel/experimental runs (e.g. a Phase 2
// family suite, or a smoke test) can target an isolated dir and never pool with
// the canonical grid's data.
const RESULTS_DIR = process.env.EVAL_RESULTS_DIR
  ? path.resolve(process.env.EVAL_RESULTS_DIR)
  : path.join(SCRIPT_DIR, 'results');
const MERGED_FILE = path.join(SCRIPT_DIR, 'results.json');
const DISTRACTOR_COUNT = 50;
const MAX_RETRIES = 4;
const BASE_BACKOFF_MS = 30_000;

/**
 * Exponential backoff with jitter for infra (rate-limit) retries. Exponential
 * so a sustained Bedrock throttle window is waited out (30s → 60s → 120s →
 * 240s); jittered (±25%) so concurrent batches decorrelate instead of
 * hammering the TPM bucket in lockstep on resume.
 */
function backoffMs(attempt: number): number {
  const base = BASE_BACKOFF_MS * 2 ** (attempt - 1);
  const jitter = base * 0.25 * (Math.random() * 2 - 1);
  return Math.round(base + jitter);
}
/** Phase 0: number of clean (non-infra) repeats to collect per (task×strategy) cell. */
const REPEATS = Number(process.env.EVAL_REPEATS) || 1;

// Phase 2: select the task set and strategy set from the environment. The
// canonical names below resolve to the ACTIVE set so the rest of the file is
// unchanged: EVAL_TASK_SET=families switches to the family suite; EVAL_STRATEGIES
// (comma-separated) subsets strategies (e.g. "S0" for headroom calibration).
const TASK_SET = process.env.EVAL_TASK_SET === 'families' ? 'families' : 'disclosure';
const DISCLOSURE_TASKS = TASK_SET === 'families' ? FAMILY_TASKS : _DISCLOSURE_TASKS;
const STRATEGY_IDS: StrategyId[] = process.env.EVAL_STRATEGIES
  ? (process.env.EVAL_STRATEGIES.split(',').map(s => s.trim()) as StrategyId[])
  : (TASK_SET === 'families' ? FAMILY_STRATEGY_IDS : _STRATEGY_IDS);

function cleanResults(results: DisclosureRunResult[], strategyId: string): DisclosureRunResult[] {
  return results.filter(r => r.strategyId === strategyId && !isInfraFailure(r));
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

async function runBatch(tasks: DisclosureTask[], label: string) {
  console.log(
    `Running ${label} (${tasks.length} tasks, ` +
    `${STRATEGY_IDS.length} strategies × ${REPEATS} repeat(s) each)`,
  );

  for (const task of tasks) {
    console.log(`\n========== Task: ${task.id} (${task.difficulty}) ==========`);
    const taskResults = loadTaskResults(task.id);

    for (const strategyId of STRATEGY_IDS) {
      let clean = cleanResults(taskResults, strategyId);
      if (clean.length >= REPEATS) {
        console.log(
          `  ${strategyId} — cached: ${clean.slice(0, REPEATS).map(r => (r.passed ? 'P' : 'F')).join('')} ` +
          `(${clean.length}/${REPEATS} clean)`,
        );
        continue;
      }

      const strategy = await setupStrategy(strategyId, task, DISTRACTOR_COUNT);

      // Fill remaining clean repeat slots. Each slot retries infra failures
      // inline; if infra persists past MAX_RETRIES we leave the cell short and
      // let a later resume finish it (rate-limit windows recover).
      while (clean.length < REPEATS) {
        const rep = clean.length;
        console.log(`  ${strategyId} (${strategy.label}) repeat ${rep + 1}/${REPEATS}...`);

        let result = runTaskWithStrategy(task, strategy);
        for (let attempt = 1; attempt <= MAX_RETRIES && isInfraFailure(result); attempt++) {
          const backoff = backoffMs(attempt);
          console.log(`    ↻ Infra failure (attempt ${attempt}/${MAX_RETRIES}), waiting ${Math.round(backoff / 1000)}s...`);
          await sleep(backoff);
          result = runTaskWithStrategy(task, strategy);
        }

        result.repeat = rep;
        taskResults.push(result);
        saveTaskResults(task.id, taskResults);

        if (isInfraFailure(result)) {
          console.log(`    ⚠ infra failure persisted after ${MAX_RETRIES} retries — leaving ${strategyId} short for resume`);
          break;
        }

        console.log(
          `    ${result.passed ? 'PASS' : 'FAIL'} | tokens: ${result.tokenCost} ` +
          `| skill ctx: ${result.skillContextTokens} | ${result.durationMs}ms`,
        );
        if (result.error) console.log(`    Error: ${result.error.slice(0, 200)}`);

        clean = cleanResults(taskResults, strategyId);
      }
    }
  }

  const all = mergeAllResults();
  const target = DISCLOSURE_TASKS.length * STRATEGY_IDS.length * REPEATS;
  const cleanTotal = all.filter(r => !isInfraFailure(r)).length;
  console.log(`\n--- ${cleanTotal}/${target} clean runs complete (${all.length - cleanTotal} infra-excluded) ---`);
}

function printSummary(allResults: DisclosureRunResult[]) {
  console.log('\n========== RESULTS SUMMARY ==========\n');

  // Per-task grid
  const header = ['Task'.padEnd(28), 'Diff'.padEnd(8), ...STRATEGY_IDS].join('\t');
  console.log(header);
  console.log('─'.repeat(120));

  for (const task of DISCLOSURE_TASKS) {
    const cols = STRATEGY_IDS.map(sid => {
      const clean = allResults.filter(
        r => r.taskId === task.id && r.strategyId === sid && !isInfraFailure(r),
      );
      if (clean.length === 0) return '—';
      const passes = clean.filter(r => r.passed).length;
      // n/k when repeats collected; bare PASS/FAIL when single-run.
      return clean.length === 1 ? (passes ? 'PASS' : 'FAIL') : `${passes}/${clean.length}`;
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

  // Phase 0: bootstrap-CI strategy stats (the only numbers safe to headline)
  console.log('\n--- Phase 0 Stats (bootstrap 95% CI, infra-excluded) ---');
  const stats = computeStrategyStats(allResults, [...STRATEGY_IDS]);
  console.log(
    'Strat  ' + 'PassRate [95% CI]'.padEnd(22) +
    'Tokens [95% CI]'.padEnd(22) + 'flip   pass^k  cells  infra  t/o',
  );
  console.log('─'.repeat(100));
  for (const s of stats) {
    if (s.cellCount === 0) {
      console.log(`${s.strategyId.padEnd(7)}(no clean runs)`);
      continue;
    }
    console.log(
      `${s.strategyId.padEnd(7)}` +
      formatPctCI(s.passRate).padEnd(22) +
      formatTokenCI(s.tokens).padEnd(22) +
      `${(s.flip.rate * 100).toFixed(0)}%`.padEnd(7) +
      `${(s.passPowerK.rate * 100).toFixed(0)}%`.padEnd(8) +
      `${s.cellCount}`.padEnd(7) +
      `${s.infraExcluded}`.padEnd(7) +
      `${s.timeoutCount}`,
    );
  }

  // Significance vs S0 — the roadmap's acceptance gate.
  console.log('\n--- Significance vs S0 (disjoint 95% CIs) ---');
  for (const v of significanceVsBaseline(allResults, [...STRATEGY_IDS], 'S0')) {
    console.log(`  ${v.verdict}`);
  }

  // Token-efficiency claims (the ceiling-proof headline).
  console.log('\n--- Token Efficiency vs S0 ---');
  for (const sid of ['S6', 'S7', 'S8'] as const) {
    const t = tokenSavingsVsBaseline(allResults, sid, 'S0');
    if (t) console.log(`  ${t.verdict}`);
  }

  // Flip-rate trust gate.
  const worstFlip = stats.filter(s => s.flip.eligible > 0).sort((a, b) => b.flip.rate - a.flip.rate)[0];
  if (worstFlip) {
    const overall = stats.reduce((acc, s) => ({ f: acc.f + s.flip.flipped, e: acc.e + s.flip.eligible }), { f: 0, e: 0 });
    const rate = overall.e > 0 ? overall.f / overall.e : 0;
    console.log(`\n--- Trust Gate ---`);
    console.log(`  Overall cell flip rate: ${(rate * 100).toFixed(0)}% (${overall.f}/${overall.e} multi-repeat cells disagree)`);
    if (rate > 0.1) {
      console.log(`  ⚠ Flip rate > 10% — single-run tables (Runs 1–3) are variance-bound; trust only CI'd deltas.`);
    } else if (overall.e > 0) {
      console.log(`  ✓ Flip rate ≤ 10% — cells are reasonably stable at this repeat count.`);
    }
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

  // Phase 1: harm / rescue per strategy (CI-aware, cell-level vs S0).
  console.log('\n--- Harm / Rescue vs S0 (per-task, SkillsBench harm metric) ---');
  for (const sid of STRATEGY_IDS) {
    if (sid === 'S0') continue;
    const h = harmAnalysis(allResults, sid, 'S0');
    if (h.comparableTasks === 0) continue;
    const flag = h.harmRate > 0.15 ? ' ⚠ >15% (SkillsBench band)' : '';
    console.log(
      `  ${sid}: harm ${(h.harmRate * 100).toFixed(0)}% (${h.harmedTasks.length}/${h.comparableTasks})` +
      ` | rescue ${(h.rescueRate * 100).toFixed(0)}% (${h.rescuedTasks.length}/${h.comparableTasks})${flag}`,
    );
    if (h.harmedTasks.length > 0) console.log(`      harmed: ${h.harmedTasks.join(', ')}`);
    if (h.rescuedTasks.length > 0) console.log(`      rescued: ${h.rescuedTasks.join(', ')}`);
  }

  // Phase 1: timeout-class failures (the reactive-signals harm signature).
  const timeoutStrats = stats.filter(s => s.timeoutCount > 0);
  console.log('\n--- Timeout-class Failures ---');
  if (timeoutStrats.length === 0) {
    console.log('  None — no strategy drove the model past EVAL_TIMEOUT.');
  } else {
    for (const s of timeoutStrats) {
      console.log(`  ${s.strategyId}: ${s.timeoutCount} timeout repeat(s) (${(s.timeoutRate * 100).toFixed(0)}% of scored runs)`);
    }
    console.log('  (Upfront-injection strategies should dominate here; deferExpansion should drive S8→0.)');
  }

  // Phase 2: family-suite-specific analysis (rescue, placebo, per-family transfer).
  if (TASK_SET === 'families') {
    console.log('\n--- Rescue (S0 majority-fails → strategy majority-passes) ---');
    let bestRescue = 0;
    for (const sid of STRATEGY_IDS) {
      if (sid === 'S0') continue;
      const r = rescueAnalysis(allResults, sid, 'S0');
      if (r.comparableTasks === 0) continue;
      bestRescue = Math.max(bestRescue, r.rescueCount);
      const brokeNote = r.brokenTasks.length ? ` | broke ${r.brokenTasks.length}: ${r.brokenTasks.join(', ')}` : '';
      console.log(`  ${sid}: ${r.rescueCount} rescue(s)${r.rescuedTasks.length ? ` (${r.rescuedTasks.join(', ')})` : ''}${brokeNote}`);
    }
    console.log(`  Target ≥5 rescues across the suite (best strategy: ${bestRescue}).`);

    if (STRATEGY_IDS.includes('S1') && STRATEGY_IDS.includes('SP')) {
      console.log('\n--- Placebo Control (oracle S1 vs wrong-family SP vs S0) ---');
      console.log(`  ${placeboAnalysis(allResults, { oracleId: 'S1', placeboId: 'SP', baselineId: 'S0' }).verdict}`);
    }

    console.log('\n--- Per-Family Transfer (S1 oracle vs S0) ---');
    for (const f of perFamilyAnalysis(allResults, TASK_FAMILY_MAP, 'S1', 'S0')) {
      if (f.strategyRate.n === 0) continue;
      const mark = f.transfers ? '✓ transfers' : (f.deltaPp > 0 ? '~ weak' : '✗ no transfer');
      console.log(`  ${f.familyId.padEnd(20)} S0 ${(f.baselineRate.mean * 100).toFixed(0)}% → S1 ${(f.strategyRate.mean * 100).toFixed(0)}% (Δ${f.deltaPp >= 0 ? '+' : ''}${f.deltaPp.toFixed(0)}pp) ${mark}`);
    }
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

if (command === 'archive') {
  // Set aside existing per-task result files so a fresh k-repeat grid starts
  // clean. Old files mix model/config across Runs 1–3 and must not be pooled
  // with a new uniform run. Archived to results-archive/<timestamp>/.
  if (!fs.existsSync(RESULTS_DIR)) {
    console.log('No results dir to archive.');
  } else {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dest = path.join(SCRIPT_DIR, 'results-archive', stamp);
    fs.mkdirSync(dest, { recursive: true });
    const files = fs.readdirSync(RESULTS_DIR).filter(f => f.endsWith('.json'));
    for (const f of files) fs.renameSync(path.join(RESULTS_DIR, f), path.join(dest, f));
    console.log(`Archived ${files.length} result files → ${path.relative(SCRIPT_DIR, dest)}`);
  }
} else if (command === 'merge') {
  const all = mergeAllResults();
  fs.writeFileSync(MERGED_FILE, JSON.stringify(all, null, 2));
  console.log(`Merged ${all.length} results from ${fs.readdirSync(RESULTS_DIR).filter(f => f.endsWith('.json')).length} task files`);
} else if (command === 'incomplete') {
  // Print comma-separated indices (into the active task set) of tasks not yet at
  // k=EVAL_REPEATS clean repeats across all active strategies. Used by run-grid.sh
  // to distribute exactly the remaining work across balanced batches.
  const all = mergeAllResults();
  const clean = new Map<string, number>();
  for (const r of all) {
    if (isInfraFailure(r)) continue;
    const k = `${r.taskId}::${r.strategyId}`;
    clean.set(k, (clean.get(k) ?? 0) + 1);
  }
  const idx: number[] = [];
  DISCLOSURE_TASKS.forEach((t, i) => {
    const done = STRATEGY_IDS.every(s => (clean.get(`${t.id}::${s}`) ?? 0) >= REPEATS);
    if (!done) idx.push(i);
  });
  console.log(idx.join(','));
} else if (command === 'summary') {
  const all = mergeAllResults();
  printSummary(all);
} else if (command === 'ledger') {
  // Append the current results' harm events to the persistent cross-run ledger,
  // then print the per-skill recurrence summary. Separate from `summary` so the
  // read-only report can be run repeatedly without duplicating ledger entries.
  const all = mergeAllResults();
  const ledgerPath = path.join(SCRIPT_DIR, 'harm-ledger.json');
  const runId = process.env.EVAL_RUN_ID ?? new Date().toISOString();
  const events = buildHarmEvents(all, [...DISCLOSURE_TASKS], { strategies: [...STRATEGY_IDS], runId });
  const merged = appendLedger(ledgerPath, events);
  console.log(`Recorded ${events.length} harm event(s) for run ${runId} → ${path.relative(SCRIPT_DIR, ledgerPath)} (${merged.length} total)`);
  console.log('\n--- Skill Harm Ledger (most-implicated first) ---');
  const summaries = summarizeLedger(merged);
  if (summaries.length === 0) {
    console.log('  No skills implicated in harm across any run.');
  } else {
    for (const s of summaries) {
      const flag = s.runs >= 2 ? ' ⚠ demotion candidate (≥2 runs)' : '';
      console.log(`  ${s.skillId} "${s.skillName}": ${s.events} event(s), ${s.runs} run(s), strategies [${s.strategies.join(', ')}]${flag}`);
      console.log(`      tasks: ${s.tasks.join(', ')}`);
    }
  }
} else {
  // EVAL_TASK_INDICES (comma-separated indices into the active task set) takes
  // precedence — lets the launcher distribute exactly the incomplete tasks across
  // N balanced batches (avoids the contiguous-range clump). Else a [start,end) range.
  let tasks: DisclosureTask[];
  let label: string;
  if (process.env.EVAL_TASK_INDICES) {
    const idx = process.env.EVAL_TASK_INDICES.split(',').map(s => Number(s.trim())).filter(n => !Number.isNaN(n));
    tasks = idx.map(i => DISCLOSURE_TASKS[i]).filter(Boolean);
    label = `task indices [${idx.join(',')}]`;
  } else {
    const startIdx = Number(process.argv[2] ?? 0);
    const endIdx = Number(process.argv[3] ?? DISCLOSURE_TASKS.length);
    tasks = DISCLOSURE_TASKS.slice(startIdx, endIdx);
    label = `tasks ${startIdx}-${endIdx - 1}`;
  }
  runBatch(tasks, label).catch(console.error);
}
