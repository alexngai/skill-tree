/**
 * Phase 2: Integration test runner.
 *
 * Spawns Claude CLI for each (task × condition) combination,
 * collects results, and verifies output.
 */

import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import type { EvalTask, VerifySpec } from './tasks/index.js';
import type { ConditionSetup } from './conditions.js';

const MODEL = process.env.EVAL_MODEL ?? 'haiku';
const TIMEOUT = Number(process.env.EVAL_TIMEOUT) || 120_000;

export interface RunResult {
  taskId: string;
  conditionId: string;
  conditionLabel: string;
  passed: boolean;
  verifyDetails: VerifyDetail[];
  tokenCost: number;
  durationMs: number;
  agentOutput: string;
  error?: string;
}

interface VerifyDetail {
  check: string;
  passed: boolean;
  detail?: string;
}

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export function runTaskWithCondition(
  task: EvalTask,
  condition: ConditionSetup,
): RunResult {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `eval-${task.id}-${condition.id}-`));

  try {
    const args = [
      '-p', task.prompt,
      '--output-format', 'json',
      '--no-session-persistence',
      '--model', MODEL,
      '--allowedTools', 'Bash Read Write Edit Glob Grep',
    ];

    if (condition.systemPromptAppendix) {
      args.push('--append-system-prompt', condition.systemPromptAppendix);
    }

    const start = Date.now();
    let stdout: string;
    try {
      stdout = execFileSync('claude', args, {
        encoding: 'utf-8',
        cwd: tmpDir,
        timeout: TIMEOUT,
        env: { ...process.env, NO_COLOR: '1' },
      });
    } catch (error: any) {
      const out = error.stdout?.toString() ?? '';
      const err = error.stderr?.toString() ?? '';
      return {
        taskId: task.id,
        conditionId: condition.id,
        conditionLabel: condition.label,
        passed: false,
        verifyDetails: [],
        tokenCost: estimateTokens(condition.systemPromptAppendix),
        durationMs: Date.now() - start,
        agentOutput: '',
        error: `CLI failed (exit ${error.status}): ${err.slice(0, 500)}`,
      };
    }
    const durationMs = Date.now() - start;

    let parsed: Record<string, unknown>;
    let agentOutput = '';
    let tokenCost = 0;

    try {
      parsed = JSON.parse(stdout);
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
          : estimateTokens(condition.systemPromptAppendix);
      }
    } catch {
      agentOutput = stdout.slice(0, 2000);
    }

    const verifyDetails = verifyTask(task.verify, tmpDir);
    const passed = verifyDetails.every(v => v.passed);

    return {
      taskId: task.id,
      conditionId: condition.id,
      conditionLabel: condition.label,
      passed,
      verifyDetails,
      tokenCost,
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

function verifyTask(spec: VerifySpec, cwd: string): VerifyDetail[] {
  const details: VerifyDetail[] = [];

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
