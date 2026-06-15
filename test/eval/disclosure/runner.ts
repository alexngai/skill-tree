/**
 * Phase 3: Disclosure evaluation runner.
 *
 * Spawns Claude CLI for each (task × strategy) combination,
 * collects results including token cost, and verifies output.
 * Adapted from Phase 2 runner with strategy-specific fields.
 */

import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import type { DisclosureTask, VerifySpec } from './tasks.js';
import type { StrategySetup } from './strategies.js';

const MODEL = process.env.EVAL_MODEL ?? 'haiku';
const TIMEOUT = Number(process.env.EVAL_TIMEOUT) || 300_000;

export interface DisclosureRunResult {
  taskId: string;
  taskDifficulty: string;
  strategyId: string;
  strategyLabel: string;
  passed: boolean;
  verifyDetails: VerifyDetail[];
  tokenCost: number;
  skillContextTokens: number;
  durationMs: number;
  agentOutput: string;
  error?: string;
  /**
   * Repeat index within a (task × strategy) cell. Absent on legacy single-run
   * result files; treated as 0 by the stats layer. Set by the batch runner
   * when EVAL_REPEATS > 1.
   */
  repeat?: number;
  /**
   * True when the CLI was killed by our own EVAL_TIMEOUT (SIGTERM). This is a
   * real timeout-class *strategy* failure — the injected context made the model
   * too slow to finish — NOT an infra crash. Captured here because a timeout
   * and a rate-limit crash both surface as `exit null` and cannot be told apart
   * from the error string alone.
   */
  timedOut?: boolean;
}

/**
 * Classify a result as an infrastructure failure (rate limit / auth /
 * connection crash) rather than a genuine strategy failure. Heuristic: the CLI
 * errored having produced essentially no model output — token cost barely
 * exceeds the injected skill context, meaning the agent never got to work.
 * These are excluded from scoring and re-attempted on resume.
 *
 * A timeout is explicitly NOT infra: it's a real timeout-class strategy
 * failure (see `isTimeout`) and is scored as a failed repeat, never retried.
 *
 * Shared by the batch runner (retry + repeat accounting) and the stats layer
 * (cell grouping) so both agree on what counts.
 */
export function isInfraFailure(result: DisclosureRunResult): boolean {
  if (result.passed) return false;
  if (!result.error) return false;        // ran to completion; verify failed ⇒ strategy failure
  if (result.timedOut) return false;       // timeout ⇒ scored failure, not infra
  // No model output (tokens ≈ injected skill context) ⇒ the agent never ran.
  return result.tokenCost <= result.skillContextTokens + 500;
}

/**
 * A timeout-class failure: the agent was killed by EVAL_TIMEOUT. This is the
 * reactive-signals harm signature — upfront skill injection driving the model
 * into an approach that never finishes. Scored as a failure (a real strategy
 * outcome), tracked separately so Phase 1 can verify deferExpansion removes it.
 */
export function isTimeout(result: DisclosureRunResult): boolean {
  return result.timedOut === true;
}

export interface VerifyDetail {
  check: string;
  passed: boolean;
  detail?: string;
}

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export function runTaskWithStrategy(
  task: DisclosureTask,
  strategy: StrategySetup,
): DisclosureRunResult {
  const tmpDir = fs.mkdtempSync(
    path.join(os.tmpdir(), `disclosure-${task.id}-${strategy.id}-`),
  );

  try {
    const args = [
      '-p', task.prompt,
      '--output-format', 'json',
      '--no-session-persistence',
      '--model', MODEL,
      '--allowedTools', 'Bash Read Write Edit Glob Grep',
    ];

    if (strategy.systemPromptAppendix) {
      args.push('--append-system-prompt', strategy.systemPromptAppendix);
    }

    const start = Date.now();
    let stdout: string;
    try {
      stdout = execFileSync('claude', args, {
        encoding: 'utf-8',
        cwd: tmpDir,
        timeout: TIMEOUT,
        // Disable any OMC / orchestration layer in the spawned headless agent.
        // Two reasons: (1) the OMC plugin/hook/MCP layer hangs headless `claude
        // -p` calls indefinitely and ignores the execFileSync timeout (observed
        // 49-min hung procs); (2) it confounds the eval — we want to measure the
        // base agent + skill-injection strategy, not base + OMC. Lean calls are
        // also ~5-10x faster.
        env: { ...process.env, NO_COLOR: '1', DISABLE_OMC: '1', OMC_SKIP_HOOKS: '1' },
      });
    } catch (error: any) {
      const err = error.stderr?.toString() ?? '';
      // execFileSync kills on timeout with SIGTERM and a null exit status; a
      // rate-limit/connection crash also yields a null status but is not killed.
      const timedOut = error.killed === true || error.signal === 'SIGTERM';
      return {
        taskId: task.id,
        taskDifficulty: task.difficulty,
        strategyId: strategy.id,
        strategyLabel: strategy.label,
        passed: false,
        verifyDetails: [],
        tokenCost: estimateTokens(strategy.systemPromptAppendix),
        skillContextTokens: strategy.skillContextTokens,
        durationMs: Date.now() - start,
        agentOutput: '',
        error: `CLI failed (exit ${error.status}, signal ${error.signal ?? 'none'}${timedOut ? ', TIMEOUT' : ''}): ${err.slice(0, 500)}`,
        timedOut,
      };
    }
    const durationMs = Date.now() - start;

    let agentOutput = '';
    let tokenCost = 0;

    try {
      const parsed = JSON.parse(stdout) as Record<string, unknown>;
      agentOutput = typeof parsed.result === 'string' ? parsed.result : '';
      const usage = parsed.usage as Record<string, unknown> | undefined;
      if (usage) {
        tokenCost = (
          (usage.input_tokens as number ?? 0) +
          (usage.cache_creation_input_tokens as number ?? 0) +
          (usage.cache_read_input_tokens as number ?? 0)
        );
      }
      if (tokenCost === 0) {
        tokenCost = (parsed.total_cost_usd as number ?? 0) > 0
          ? Math.ceil((parsed.total_cost_usd as number) / 0.000003)
          : estimateTokens(strategy.systemPromptAppendix);
      }
    } catch {
      agentOutput = stdout.slice(0, 2000);
    }

    const verifyDetails = verifyTask(task.verify, tmpDir);
    const passed = verifyDetails.every(v => v.passed);

    return {
      taskId: task.id,
      taskDifficulty: task.difficulty,
      strategyId: strategy.id,
      strategyLabel: strategy.label,
      passed,
      verifyDetails,
      tokenCost,
      skillContextTokens: strategy.skillContextTokens,
      durationMs,
      agentOutput: agentOutput.slice(0, 500),
    };
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  }
}

export function verifyTask(spec: VerifySpec, cwd: string): VerifyDetail[] {
  const details: VerifyDetail[] = [];

  // Drop any behavioral test harness files before running commands. Written
  // after the agent finishes so the agent can't see (or overwrite) the tests.
  if (spec.writeFiles) {
    for (const { path: filePath, content } of spec.writeFiles) {
      const fullPath = path.join(cwd, filePath);
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      fs.writeFileSync(fullPath, content);
    }
  }

  if (spec.filesExist) {
    for (const file of spec.filesExist) {
      const fullPath = path.join(cwd, file);
      const exists = fs.existsSync(fullPath);
      details.push({
        check: `file exists: ${file}`,
        passed: exists,
        detail: exists ? undefined : `Not found at ${fullPath}`,
      });
    }
  }

  if (spec.fileContains) {
    for (const { path: filePath, pattern } of spec.fileContains) {
      const fullPath = path.join(cwd, filePath);
      if (!fs.existsSync(fullPath)) {
        details.push({
          check: `file contains /${pattern}/: ${filePath}`,
          passed: false,
          detail: `File not found: ${filePath}`,
        });
        continue;
      }
      const content = fs.readFileSync(fullPath, 'utf-8');
      const regex = new RegExp(pattern);
      const matches = regex.test(content);
      details.push({
        check: `file contains /${pattern}/: ${filePath}`,
        passed: matches,
        detail: matches ? undefined : `Pattern not found in ${filePath}`,
      });
    }
  }

  if (spec.commandSucceeds) {
    for (const cmd of spec.commandSucceeds) {
      try {
        execFileSync('sh', ['-c', cmd], { cwd, timeout: 10_000, stdio: 'pipe' });
        details.push({ check: `command: ${cmd}`, passed: true });
      } catch (e: any) {
        details.push({
          check: `command: ${cmd}`,
          passed: false,
          detail: e.stderr?.toString().slice(0, 200) ?? 'Command failed',
        });
      }
    }
  }

  return details;
}
