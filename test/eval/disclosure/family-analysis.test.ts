import { describe, it, expect } from 'vitest';
import type { DisclosureRunResult } from './runner.js';
import { rescueAnalysis, placeboAnalysis, perFamilyAnalysis } from './family-analysis.js';
import { setupSP } from './strategies.js';
import { FAMILY_TASKS, TASK_FAMILY_MAP } from './families.js';

/**
 * Phase 2: family-aware analysis (rescue, placebo, per-family transfer) and the
 * placebo strategy wiring. Deterministic — no CLI.
 */

function mk(taskId: string, strategyId: string, passed: boolean): DisclosureRunResult {
  return {
    taskId, taskDifficulty: 'hard', strategyId, strategyLabel: strategyId,
    passed, verifyDetails: [], tokenCost: 100_000, skillContextTokens: 500,
    durationMs: 1000, agentOutput: '',
  };
}

// Helper: k identical repeats of a cell.
function cell(taskId: string, strategyId: string, passed: boolean, k = 3): DisclosureRunResult[] {
  return Array.from({ length: k }, () => mk(taskId, strategyId, passed));
}

describe('Phase 2: rescue analysis', () => {
  it('counts tasks the baseline fails but the strategy passes', () => {
    const results = [
      ...cell('t1', 'S0', false), ...cell('t1', 'S1', true),   // rescue
      ...cell('t2', 'S0', true), ...cell('t2', 'S1', true),    // both pass — not a rescue
      ...cell('t3', 'S0', true), ...cell('t3', 'S1', false),   // strategy broke it
    ];
    const r = rescueAnalysis(results, 'S1', 'S0');
    expect(r.rescuedTasks).toEqual(['t1']);
    expect(r.rescueCount).toBe(1);
    expect(r.brokenTasks).toEqual(['t3']);
    expect(r.comparableTasks).toBe(3);
  });
});

describe('Phase 2: placebo analysis', () => {
  it('flags SPECIFIC INSIGHT when oracle helps significantly and placebo does not', () => {
    // S0 fails everything; S1 (oracle) passes everything; SP (placebo) fails like S0.
    const results: DisclosureRunResult[] = [];
    for (const t of ['t1', 't2', 't3', 't4', 't5', 't6']) {
      results.push(...cell(t, 'S0', false), ...cell(t, 'S1', true), ...cell(t, 'SP', false));
    }
    const p = placeboAnalysis(results, { oracleId: 'S1', placeboId: 'SP', baselineId: 'S0' });
    expect(p.oracleDeltaPp).toBeCloseTo(100, 0);
    expect(p.placeboDeltaPp).toBeCloseTo(0, 0);
    expect(p.specificInsight).toBe(true);
    expect(p.verdict).toContain('SPECIFIC INSIGHT');
  });

  it('flags CONFOUND when the placebo also helps significantly', () => {
    const results: DisclosureRunResult[] = [];
    for (const t of ['t1', 't2', 't3', 't4', 't5', 't6']) {
      // Both oracle and placebo pass everything; baseline fails — any text helps.
      results.push(...cell(t, 'S0', false), ...cell(t, 'S1', true), ...cell(t, 'SP', true));
    }
    const p = placeboAnalysis(results, { oracleId: 'S1', placeboId: 'SP', baselineId: 'S0' });
    expect(p.placeboSignificant).toBe(true);
    expect(p.specificInsight).toBe(false);
    expect(p.verdict).toContain('CONFOUND');
  });
});

describe('Phase 2: per-family transfer', () => {
  it('computes per-family delta and transfer flag', () => {
    // Two families in the map; family A skill transfers, family B does not.
    const familyMap = new Map<string, string>([
      ['a1', 'famA'], ['a2', 'famA'], ['a3', 'famA'], ['a4', 'famA'],
      ['b1', 'famB'], ['b2', 'famB'], ['b3', 'famB'], ['b4', 'famB'],
    ]);
    const results: DisclosureRunResult[] = [];
    for (const t of ['a1', 'a2', 'a3', 'a4']) results.push(...cell(t, 'S0', false), ...cell(t, 'S1', true));
    for (const t of ['b1', 'b2', 'b3', 'b4']) results.push(...cell(t, 'S0', true), ...cell(t, 'S1', true));
    const fams = perFamilyAnalysis(results, familyMap, 'S1', 'S0');
    const a = fams.find(f => f.familyId === 'famA')!;
    const b = fams.find(f => f.familyId === 'famB')!;
    expect(a.deltaPp).toBeCloseTo(100, 0);
    expect(a.transfers).toBe(true);
    expect(b.deltaPp).toBeCloseTo(0, 0);
    expect(b.transfers).toBe(false); // skill doesn't help where baseline already passes
  });
});

describe('Phase 2: placebo strategy wiring', () => {
  it('every family task carries a placebo skill from a DIFFERENT family', () => {
    for (const t of FAMILY_TASKS) {
      expect(t.placeboSkill, `${t.id} placeboSkill`).toBeDefined();
      // Placebo must not be the task's own oracle (it's a wrong-family skill).
      expect(t.placeboSkill!.id).not.toBe(t.oracleSkill.id);
    }
  });

  it('SP renders the placebo skill expanded, same framing as the oracle', async () => {
    const task = FAMILY_TASKS[0];
    const sp = await setupSP(task);
    expect(sp.id).toBe('SP');
    expect(sp.skillContextTokens).toBeGreaterThan(0);
    // Contains the placebo skill's instructions (expanded), not the oracle's.
    expect(sp.systemPromptAppendix).toContain(task.placeboSkill!.name);
    expect(sp.systemPromptAppendix).not.toContain(task.oracleSkill.name);
  });

  it('SP throws when no placebo skill is set (disclosure tasks)', async () => {
    const bare = { ...FAMILY_TASKS[0], placeboSkill: undefined };
    await expect(setupSP(bare)).rejects.toThrow(/placebo/i);
  });
});
