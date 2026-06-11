/**
 * Phase 2: shared kit for authoring task families.
 *
 * Extracted so each family lives in its own module under families/ and imports
 * only from here — no import cycle through the families.ts registry, so family
 * modules can be authored independently and in parallel.
 *
 * See families/eviction-caches.ts for the canonical template; every family
 * module exports { FAMILY, REFERENCE, WRONG } so families.test.ts can prove its
 * behavioral verify specs discriminate a correct solution from a wrong one.
 */

import { fileURLToPath } from 'url';
import * as path from 'path';
import type { Skill } from '../../../src/types.js';
import type { DisclosureTask, VerifySpec } from './tasks.js';

/** Repo root, resolved from this file (test/eval/disclosure/family-kit.ts). */
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
/** Absolute path to the project's tsx, so behavioral tests run regardless of cwd. */
export const TSX_BIN = path.join(ROOT, 'node_modules', '.bin', 'tsx');

export interface TaskFamily {
  id: string;
  name: string;
  /** The single insight shared across all instances — the family oracle skill. */
  oracleSkill: Skill;
  /** ≥4 task instances that the one oracle skill should help. */
  instances: DisclosureTask[];
}

/** A family module's exports: the family plus solutions that validate its verify. */
export interface FamilyModule {
  FAMILY: TaskFamily;
  /** instanceId → a correct solution that MUST pass the verify spec. */
  REFERENCE: Record<string, string>;
  /** instanceId → a wrong solution that MUST fail the verify spec. */
  WRONG: Record<string, string>;
}

export function makeFamilySkill(
  id: string,
  name: string,
  description: string,
  instructions: string,
  tags: string[],
): Skill {
  return {
    id, name, version: '1.0.0', description, instructions,
    author: 'eval', tags,
    createdAt: new Date('2026-01-01'), updatedAt: new Date('2026-01-01'),
    status: 'active',
  };
}

/**
 * Build a behavioral VerifySpec: drop `testSource` as `__test.ts` next to the
 * agent's solution, then run it with the project's tsx. The test must exit 0 on
 * pass and non-zero on fail (throw / process.exit(1)).
 */
export function behavioralVerify(solutionFile: string, testSource: string): VerifySpec {
  return {
    filesExist: [solutionFile],
    writeFiles: [{ path: '__test.ts', content: testSource }],
    commandSucceeds: [`${TSX_BIN} __test.ts`],
  };
}

/**
 * Helper to build a family instance whose oracle skill is the family skill.
 * `solutionFile` is the file the agent must create; the behavioral `testSource`
 * imports it.
 */
export function familyInstance(
  family: { skill: Skill; distractorTags: string[] },
  opts: {
    id: string;
    difficulty?: DisclosureTask['difficulty'];
    description: string;
    prompt: string;
    solutionFile: string;
    testSource: string;
  },
): DisclosureTask {
  return {
    id: opts.id,
    difficulty: opts.difficulty ?? 'hard',
    description: opts.description,
    prompt: opts.prompt,
    oracleSkill: family.skill,
    oracleSkillIds: [family.skill.id],
    distractorTags: family.distractorTags,
    verify: behavioralVerify(opts.solutionFile, opts.testSource),
  };
}

/** Flatten families into the DisclosureTask[] shape the runner/strategies consume. */
export function flattenFamilies(families: TaskFamily[]): DisclosureTask[] {
  return families.flatMap(f => f.instances);
}

/** Map task id → family id, for family-aware analysis. */
export function taskFamilyMap(families: TaskFamily[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const f of families) for (const t of f.instances) m.set(t.id, f.id);
  return m;
}
