/**
 * Phase 2: task-family suite registry.
 *
 * Aggregates the per-family modules under families/ into the flat
 * DisclosureTask[] the runner and strategies consume. Each family is ≥4 task
 * instances sharing ONE family-level oracle skill (the shared insight), with
 * behavioral verification (executable+verified). See family-kit.ts for the kit
 * and families/eviction-caches.ts for the canonical template; families.test.ts
 * proves every family's verify specs discriminate correct from wrong.
 *
 * Why this exists (vs tasks.ts): the disclosure suite has one bespoke oracle
 * skill per task, so it cannot measure skill *reuse* or the placebo question.
 * Families make both measurable — see Eval Roadmap v2 Phase 2 in EVAL_TRACKING.md.
 */

import evictionCaches from './families/eviction-caches.js';
import asyncCoordination from './families/async-coordination.js';
import patternMatching from './families/pattern-matching.js';
import augmentedTrees from './families/augmented-trees.js';
import reactiveGraph from './families/reactive-graph.js';
import streamState from './families/stream-state.js';
import { flattenFamilies, taskFamilyMap, type TaskFamily, type FamilyModule } from './family-kit.js';

export { flattenFamilies, taskFamilyMap, type TaskFamily } from './family-kit.js';

/** All family modules, in registry order. */
export const FAMILY_MODULES: FamilyModule[] = [
  evictionCaches,
  asyncCoordination,
  patternMatching,
  augmentedTrees,
  reactiveGraph,
  streamState,
];

export const TASK_FAMILIES: TaskFamily[] = FAMILY_MODULES.map(m => m.FAMILY);

/**
 * Flattened tasks, each tagged with a placebo skill from a DIFFERENT family
 * (rotation: family i → family i+1's oracle). The placebo is a real, plausible
 * skill that is simply irrelevant to this task — strategy SP injects it with
 * the same framing as the oracle to isolate "specific insight" from "any text".
 */
export const FAMILY_TASKS = TASK_FAMILIES.flatMap((fam, i) => {
  const placebo = TASK_FAMILIES[(i + 1) % TASK_FAMILIES.length].oracleSkill;
  return fam.instances.map(t => ({ ...t, placeboSkill: placebo }));
});

/** Aggregated reference/wrong solutions across all families (for validation). */
export const ALL_REFERENCE: Record<string, string> = Object.assign({}, ...FAMILY_MODULES.map(m => m.REFERENCE));
export const ALL_WRONG: Record<string, string> = Object.assign({}, ...FAMILY_MODULES.map(m => m.WRONG));

/** Map task id → family id. */
export const TASK_FAMILY_MAP = taskFamilyMap(TASK_FAMILIES);
