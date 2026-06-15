/**
 * Harvests labeled examples for the utility scorer (Tier 2, T2.1).
 *
 * The training signal comes from observed loadout→outcome traces: when a skill
 * was in the served loadout and the task succeeded, that's weak positive
 * evidence the skill helped; on failure, weak negative. Accumulated across many
 * tasks, this teaches the scorer which skills genuinely contribute (vs which
 * are merely retrieved often). Also supports offline supervision from curated
 * ground-truth sets (e.g. a benchmark's reference skills).
 *
 * The recorder is a plain accumulator — the orchestrator (or cognitive-core's
 * evaluator) calls `recordOutcome` after each task and periodically retrains
 * the scorer on `getExamples()`. This keeps authoring (the agent run) and the
 * learning pass in separate lanes.
 *
 * @packageDocumentation
 */

import type { UtilityFeatures, UtilityExample } from './types.js';

/** A scored candidate plus whether it was actually served for the task. */
export interface OutcomeCandidate {
  features: UtilityFeatures;
  selected: boolean;
}

export interface TaskOutcome {
  taskText?: string;
  candidates: OutcomeCandidate[];
  /** Did the task ultimately succeed (e.g. verifier passed)? */
  success: boolean;
  /** Weight for these examples (e.g. confidence in the outcome). Default 1. */
  weight?: number;
}

export class FeedbackRecorder {
  private examples: UtilityExample[] = [];

  /** Append a single pre-built example. */
  record(example: UtilityExample): void {
    this.examples.push(example);
  }

  /**
   * Label a task outcome. Each *selected* candidate becomes an example whose
   * `helped` label is the task's success. Unselected candidates are not
   * labeled (we have no counterfactual signal for them).
   */
  recordOutcome(outcome: TaskOutcome): void {
    for (const c of outcome.candidates) {
      if (!c.selected) continue;
      this.examples.push({
        taskText: outcome.taskText,
        features: c.features,
        helped: outcome.success,
        weight: outcome.weight,
      });
    }
  }

  /**
   * Offline supervision from a curated ground-truth set: every candidate in
   * `curatedIds` is labeled helped, the rest not-helped. Useful for
   * cold-starting the scorer from a benchmark or human-authored loadouts
   * before real execution traces exist.
   */
  recordCurated(
    taskText: string | undefined,
    candidates: UtilityFeatures[],
    curatedIds: string[],
    weight?: number,
  ): void {
    const curated = new Set(curatedIds);
    for (const f of candidates) {
      this.examples.push({
        taskText,
        features: f,
        helped: curated.has(f.skillId),
        weight,
      });
    }
  }

  getExamples(): UtilityExample[] {
    return this.examples;
  }

  get size(): number {
    return this.examples.length;
  }

  clear(): void {
    this.examples = [];
  }

  toJSON(): UtilityExample[] {
    return this.examples;
  }

  static fromJSON(examples: UtilityExample[]): FeedbackRecorder {
    const r = new FeedbackRecorder();
    r.examples = [...examples];
    return r;
  }
}
