/**
 * Phase 1: cross-run harm ledger.
 *
 * The roadmap (EVAL_TRACKING.md) calls for a persistent, append-only record of
 * which skills repeatedly appear in negative-delta cells — a skill implicated
 * across many runs is a demotion candidate, and this ledger is the negative-
 * feedback channel the serving layer currently lacks.
 *
 * Scope / honesty note: the "implicated skill" is the task's *oracle* skill —
 * the one meant to help. For served strategies (S6/S8) that also inject
 * distractors, the harm could in principle come from a distractor; but the
 * oracle is the actionable signal (its description/content is under suspicion,
 * which feeds the Ψ work). A later iteration can attribute to the full served
 * set once strategies expose which skills they injected.
 *
 * Pure functions (buildHarmEvents, summarizeLedger, mergeLedger) carry the
 * logic and are unit-tested with no fs; loadLedger/appendLedger are the thin
 * I/O wrappers used by the batch runner.
 */

import * as fs from 'fs';
import * as path from 'path';
import type { DisclosureRunResult } from './runner.js';
import type { DisclosureTask } from './tasks.js';
import { harmAnalysis, groupCells } from './analysis.js';

export interface HarmEvent {
  /** The task's oracle skill — the implicated skill (see scope note). */
  skillId: string;
  skillName: string;
  taskId: string;
  strategyId: string;
  baselineId: string;
  /** Identifier for the run that produced this event (e.g. a timestamp). */
  runId: string;
  /** Strategy and baseline pass rates on this task, for context. */
  strategyRate: number;
  baselineRate: number;
}

/**
 * Build harm events for one run: for each strategy, every task it harmed
 * relative to the baseline yields an event keyed to that task's oracle skill.
 */
export function buildHarmEvents(
  results: DisclosureRunResult[],
  tasks: DisclosureTask[],
  opts: { strategies: string[]; baselineId?: string; runId: string },
): HarmEvent[] {
  const baselineId = opts.baselineId ?? 'S0';
  const taskById = new Map(tasks.map(t => [t.id, t]));
  const cells = groupCells(results);
  const rate = (taskId: string, sid: string) => {
    const c = cells.get(`${taskId}::${sid}`);
    if (!c || c.passes.length === 0) return NaN;
    return c.passes.reduce((s, p) => s + (p ? 1 : 0), 0) / c.passes.length;
  };
  const events: HarmEvent[] = [];

  for (const strategyId of opts.strategies) {
    if (strategyId === baselineId) continue;
    const harm = harmAnalysis(results, strategyId, baselineId);
    for (const taskId of harm.harmedTasks) {
      const task = taskById.get(taskId);
      if (!task) continue;
      events.push({
        skillId: task.oracleSkill.id,
        skillName: task.oracleSkill.name,
        taskId,
        strategyId,
        baselineId,
        runId: opts.runId,
        strategyRate: rate(taskId, strategyId),
        baselineRate: rate(taskId, baselineId),
      });
    }
  }
  return events;
}

export interface SkillHarmSummary {
  skillId: string;
  skillName: string;
  /** Total harm events recorded for this skill across all runs. */
  events: number;
  /** Distinct runs in which this skill was implicated. */
  runs: number;
  /** Distinct strategies that harmed a task using this skill. */
  strategies: string[];
  /** Distinct tasks harmed. */
  tasks: string[];
}

/**
 * Aggregate a ledger into per-skill summaries, sorted by recurrence. A skill
 * implicated across multiple distinct runs (not just multiple strategies in
 * one run) is the strongest demotion candidate.
 */
export function summarizeLedger(ledger: HarmEvent[]): SkillHarmSummary[] {
  const bySkill = new Map<string, HarmEvent[]>();
  for (const e of ledger) {
    const arr = bySkill.get(e.skillId) ?? [];
    arr.push(e);
    bySkill.set(e.skillId, arr);
  }
  const summaries: SkillHarmSummary[] = [];
  for (const [skillId, events] of bySkill) {
    summaries.push({
      skillId,
      skillName: events[0].skillName,
      events: events.length,
      runs: new Set(events.map(e => e.runId)).size,
      strategies: [...new Set(events.map(e => e.strategyId))].sort(),
      tasks: [...new Set(events.map(e => e.taskId))].sort(),
    });
  }
  // Most-implicated first: by distinct runs, then total events.
  return summaries.sort((a, b) => b.runs - a.runs || b.events - a.events);
}

/** Merge two ledgers (append-only); plain concatenation, dedup-free by design
 * so recurrence across runs is preserved. */
export function mergeLedger(existing: HarmEvent[], incoming: HarmEvent[]): HarmEvent[] {
  return [...existing, ...incoming];
}

// --- thin fs wrappers ---

export function loadLedger(ledgerPath: string): HarmEvent[] {
  if (!fs.existsSync(ledgerPath)) return [];
  try {
    return JSON.parse(fs.readFileSync(ledgerPath, 'utf-8')) as HarmEvent[];
  } catch {
    return [];
  }
}

export function appendLedger(ledgerPath: string, events: HarmEvent[]): HarmEvent[] {
  const merged = mergeLedger(loadLedger(ledgerPath), events);
  fs.mkdirSync(path.dirname(ledgerPath), { recursive: true });
  fs.writeFileSync(ledgerPath, JSON.stringify(merged, null, 2));
  return merged;
}
