import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { verifyTask } from './runner.js';
import {
  TASK_FAMILIES, FAMILY_TASKS, TASK_FAMILY_MAP,
  ALL_REFERENCE, ALL_WRONG,
} from './families.js';

/**
 * Phase 2: family-suite validation. The behavioral verify specs are only
 * trustworthy if they PASS a correct solution and FAIL a wrong one — otherwise
 * "rescue" is unmeasurable. Every instance across all families is checked
 * against both (no agent — we supply the solutions), running the project's tsx
 * so it exercises the exact path the live runner uses. This is the central gate
 * on the per-family modules: a non-discriminating verify spec fails here.
 */

function runVerify(instanceId: string, solution: string): boolean {
  const task = FAMILY_TASKS.find(t => t.id === instanceId)!;
  const solutionFile = task.verify.filesExist![0];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `fam-${instanceId}-`));
  try {
    fs.writeFileSync(path.join(dir, solutionFile), solution);
    return verifyTask(task.verify, dir).every(d => d.passed);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe('Phase 2: family suite structure', () => {
  it('has ≥6 families, each ≥4 instances sharing one oracle skill', () => {
    expect(TASK_FAMILIES.length).toBeGreaterThanOrEqual(6);
    for (const fam of TASK_FAMILIES) {
      expect(fam.instances.length, `${fam.id} instance count`).toBeGreaterThanOrEqual(4);
      for (const inst of fam.instances) {
        expect(inst.oracleSkill.id, `${inst.id} oracle`).toBe(fam.oracleSkill.id);
        expect(inst.oracleSkillIds).toEqual([fam.oracleSkill.id]);
      }
    }
  });

  it('instance ids are globally unique and map to their family', () => {
    const ids = FAMILY_TASKS.map(t => t.id);
    expect(new Set(ids).size, 'duplicate instance ids').toBe(ids.length);
    for (const fam of TASK_FAMILIES) {
      for (const inst of fam.instances) expect(TASK_FAMILY_MAP.get(inst.id)).toBe(fam.id);
    }
  });

  it('every instance has a behavioral verify (writeFiles + commandSucceeds)', () => {
    for (const t of FAMILY_TASKS) {
      expect(t.verify.writeFiles?.length, `${t.id} writeFiles`).toBeGreaterThan(0);
      expect(t.verify.commandSucceeds?.length, `${t.id} commandSucceeds`).toBeGreaterThan(0);
    }
  });

  it('every instance has both a reference and a wrong solution', () => {
    for (const t of FAMILY_TASKS) {
      expect(ALL_REFERENCE[t.id], `${t.id} reference`).toBeDefined();
      expect(ALL_WRONG[t.id], `${t.id} wrong`).toBeDefined();
    }
  });
});

describe('Phase 2: behavioral verify discriminates correct vs wrong', () => {
  for (const fam of TASK_FAMILIES) {
    for (const inst of fam.instances) {
      it(`${inst.id}: reference PASSES`, () => {
        expect(runVerify(inst.id, ALL_REFERENCE[inst.id])).toBe(true);
      }, 30_000);
      it(`${inst.id}: wrong FAILS`, () => {
        expect(runVerify(inst.id, ALL_WRONG[inst.id])).toBe(false);
      }, 30_000);
    }
  }
});
