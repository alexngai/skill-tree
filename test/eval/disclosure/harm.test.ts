import { describe, it, expect } from 'vitest';
import { isInfraFailure, isTimeout, type DisclosureRunResult } from './runner.js';
import { computeStrategyStats, harmAnalysis } from './analysis.js';
import { buildHarmEvents, summarizeLedger, mergeLedger, type HarmEvent } from './harm-ledger.js';
import type { DisclosureTask } from './tasks.js';

/**
 * Phase 1: harm, timeout classification, and the cross-run skill ledger.
 * Deterministic — no CLI / Bedrock.
 */

function mkResult(
  taskId: string,
  strategyId: string,
  passed: boolean,
  opts: { infra?: boolean; timeout?: boolean; tokens?: number; durationMs?: number } = {},
): DisclosureRunResult {
  const skillCtx = 500;
  let error: string | undefined;
  let tokenCost = opts.tokens ?? 200_000;
  let timedOut = false;
  if (opts.timeout) {
    error = 'CLI failed (exit null, signal SIGTERM, TIMEOUT): ...';
    timedOut = true;
    tokenCost = opts.tokens ?? skillCtx; // catch path assigns low token estimate
  } else if (opts.infra) {
    error = 'CLI failed (exit 1, signal none): rate limit';
    tokenCost = skillCtx; // ≈ skill context ⇒ agent never ran
  }
  return {
    taskId, taskDifficulty: 'hard', strategyId, strategyLabel: strategyId,
    passed, verifyDetails: [], tokenCost, skillContextTokens: skillCtx,
    durationMs: opts.durationMs ?? 1000, agentOutput: '',
    ...(error ? { error } : {}), ...(timedOut ? { timedOut } : {}),
  };
}

describe('Phase 1: failure classification', () => {
  it('a timeout is NOT infra and IS a timeout', () => {
    const r = mkResult('t', 'S2', false, { timeout: true });
    expect(isInfraFailure(r)).toBe(false);
    expect(isTimeout(r)).toBe(true);
  });

  it('a high-token timeout is still a timeout, not infra', () => {
    // Even if token accounting were high, the timedOut flag governs.
    const r = mkResult('t', 'S2', false, { timeout: true, tokens: 300_000 });
    expect(isInfraFailure(r)).toBe(false);
    expect(isTimeout(r)).toBe(true);
  });

  it('a low-token crash IS infra', () => {
    const r = mkResult('t', 'S0', false, { infra: true });
    expect(isInfraFailure(r)).toBe(true);
    expect(isTimeout(r)).toBe(false);
  });

  it('a completed-but-wrong run (no error) is neither infra nor timeout', () => {
    const r = mkResult('t', 'S0', false, { tokens: 180_000 });
    expect(isInfraFailure(r)).toBe(false);
    expect(isTimeout(r)).toBe(false);
  });
});

describe('Phase 1: timeouts are scored as failures and tallied', () => {
  it('counts timeouts in passes (as false) and in timeoutCount', () => {
    const results = [
      mkResult('rsig', 'S2', false, { timeout: true }),
      mkResult('rsig', 'S2', false, { timeout: true }),
      mkResult('rsig', 'S2', true), // one clean pass
    ];
    const stats = computeStrategyStats(results, ['S2']);
    const s2 = stats[0];
    expect(s2.passRate.mean).toBeCloseTo(1 / 3, 5); // 1 pass of 3 scored
    expect(s2.timeoutCount).toBe(2);
    expect(s2.timeoutRate).toBeCloseTo(2 / 3, 5);
  });

  it('infra failures are excluded from scoring but timeouts are not', () => {
    const results = [
      mkResult('rsig', 'S2', false, { infra: true }),   // excluded
      mkResult('rsig', 'S2', false, { timeout: true }),  // scored failure
      mkResult('rsig', 'S2', true),                      // scored pass
    ];
    const stats = computeStrategyStats(results, ['S2']);
    expect(stats[0].passRate.n).toBe(2);          // infra excluded
    expect(stats[0].passRate.mean).toBe(0.5);     // 1 pass, 1 timeout-fail
    expect(stats[0].infraExcluded).toBe(1);
    expect(stats[0].timeoutCount).toBe(1);
  });
});

describe('Phase 1: harm analysis', () => {
  // S0 passes both tasks; S2 harms t1 (fails) and ties t2; S6 rescues nothing, ties both.
  const results: DisclosureRunResult[] = [
    mkResult('t1', 'S0', true), mkResult('t2', 'S0', true),
    mkResult('t1', 'S2', false, { timeout: true }), mkResult('t2', 'S2', true),
    mkResult('t1', 'S6', true), mkResult('t2', 'S6', true),
  ];

  it('detects harmed tasks where strategy underperforms S0', () => {
    const h = harmAnalysis(results, 'S2', 'S0');
    expect(h.harmedTasks).toEqual(['t1']);
    expect(h.comparableTasks).toBe(2);
    expect(h.harmRate).toBe(0.5);
    expect(h.rescueRate).toBe(0);
  });

  it('detects rescues where strategy outperforms S0', () => {
    const r2 = [
      mkResult('t1', 'S0', false), // S0 fails
      mkResult('t1', 'S6', true),  // S6 rescues
    ];
    const h = harmAnalysis(r2, 'S6', 'S0');
    expect(h.rescuedTasks).toEqual(['t1']);
    expect(h.rescueRate).toBe(1);
    expect(h.harmRate).toBe(0);
  });

  it('no harm where strategy ties baseline', () => {
    const h = harmAnalysis(results, 'S6', 'S0');
    expect(h.harmRate).toBe(0);
    expect(h.rescueRate).toBe(0);
    expect(h.comparableTasks).toBe(2);
  });
});

describe('Phase 1: harm ledger', () => {
  function mkTask(id: string, skillId: string, skillName: string): DisclosureTask {
    return {
      id, difficulty: 'hard', description: id, prompt: id,
      oracleSkill: {
        id: skillId, name: skillName, version: '1.0.0', description: '', instructions: '',
        author: 'eval', tags: [], createdAt: new Date('2026-01-01'), updatedAt: new Date('2026-01-01'),
        status: 'active',
      },
      oracleSkillIds: [skillId], distractorTags: [], verify: {},
    } as DisclosureTask;
  }

  const tasks = [mkTask('t1', 'sk-a', 'Skill A'), mkTask('t2', 'sk-b', 'Skill B')];

  it('builds harm events keyed to the task oracle skill', () => {
    const results = [
      mkResult('t1', 'S0', true), mkResult('t1', 'S2', false, { timeout: true }),
      mkResult('t2', 'S0', true), mkResult('t2', 'S2', true),
    ];
    const events = buildHarmEvents(results, tasks, { strategies: ['S0', 'S2'], runId: 'run-1' });
    expect(events).toHaveLength(1);
    expect(events[0].skillId).toBe('sk-a');
    expect(events[0].taskId).toBe('t1');
    expect(events[0].strategyId).toBe('S2');
    expect(events[0].strategyRate).toBe(0);
    expect(events[0].baselineRate).toBe(1);
  });

  it('summarizeLedger ranks recurrence across runs and flags ≥2-run skills', () => {
    const ledger: HarmEvent[] = [
      { skillId: 'sk-a', skillName: 'Skill A', taskId: 't1', strategyId: 'S2', baselineId: 'S0', runId: 'r1', strategyRate: 0, baselineRate: 1 },
      { skillId: 'sk-a', skillName: 'Skill A', taskId: 't1', strategyId: 'S2', baselineId: 'S0', runId: 'r2', strategyRate: 0, baselineRate: 1 },
      { skillId: 'sk-b', skillName: 'Skill B', taskId: 't2', strategyId: 'S3', baselineId: 'S0', runId: 'r1', strategyRate: 0, baselineRate: 1 },
    ];
    const summary = summarizeLedger(ledger);
    expect(summary[0].skillId).toBe('sk-a'); // 2 runs ⇒ ranked first
    expect(summary[0].runs).toBe(2);
    expect(summary[1].skillId).toBe('sk-b');
    expect(summary[1].runs).toBe(1);
  });

  it('mergeLedger preserves recurrence (no dedup)', () => {
    const a: HarmEvent[] = [{ skillId: 'sk-a', skillName: 'A', taskId: 't1', strategyId: 'S2', baselineId: 'S0', runId: 'r1', strategyRate: 0, baselineRate: 1 }];
    const merged = mergeLedger(a, a);
    expect(merged).toHaveLength(2);
  });
});
