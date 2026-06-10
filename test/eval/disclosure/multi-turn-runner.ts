/**
 * Multi-turn disclosure evaluation runner.
 *
 * Spawns Claude CLI with an MCP server that wraps SkillGraphServer,
 * allowing the agent to interactively expand/collapse skills.
 * Collects both task results and disclosure traces.
 */

import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import type { DisclosureTask, VerifySpec } from './tasks.js';
import type { StrategySetup, McpStrategyConfig } from './strategies.js';
import type { DisclosureRunResult } from './runner.js';
import type { DisclosureTrace } from '../../../src/serving/telemetry.js';

const MODEL = process.env.EVAL_MODEL ?? 'haiku';
const TIMEOUT = Number(process.env.EVAL_TIMEOUT) || 180_000;

export interface MultiTurnRunResult extends DisclosureRunResult {
  trace?: DisclosureTrace;
}

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export function runMultiTurnTask(
  task: DisclosureTask,
  strategy: StrategySetup,
): MultiTurnRunResult {
  if (!strategy.mcpConfig) {
    throw new Error(`Strategy ${strategy.id} has no MCP config`);
  }

  const tmpDir = fs.mkdtempSync(
    path.join(os.tmpdir(), `disclosure-mt-${task.id}-${strategy.id}-`),
  );
  const traceFile = path.join(tmpDir, 'trace.json');

  try {
    const mcpConfig = writeMcpConfig(tmpDir, strategy.mcpConfig, traceFile);

    const args = [
      '-p', task.prompt,
      '--output-format', 'json',
      '--no-session-persistence',
      '--model', MODEL,
      '--allowedTools',
      'Bash Read Write Edit Glob Grep mcp__skill-tree-eval__list_skills mcp__skill-tree-eval__expand_skill mcp__skill-tree-eval__collapse_skill' +
        (strategy.mcpConfig.strategyId === 'S5' ? ' mcp__skill-tree-eval__browse_catalog' : ''),
      '--mcp-config', mcpConfig,
      '--strict-mcp-config',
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
        env: { ...process.env, NO_COLOR: '1' },
      });
    } catch (error: any) {
      const err = error.stderr?.toString() ?? '';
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
        error: `CLI failed (exit ${error.status}): ${err.slice(0, 500)}`,
        trace: readTrace(traceFile),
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
    const trace = readTrace(traceFile);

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
      trace,
    };
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  }
}

function writeMcpConfig(
  tmpDir: string,
  config: McpStrategyConfig,
  traceFile: string,
): string {
  const mcpConfigPath = path.join(tmpDir, 'mcp-config.json');
  const serverScript = path.resolve(
    import.meta.dirname ?? __dirname,
    'mcp-server.ts',
  );

  const mcpJson = {
    mcpServers: {
      'skill-tree-eval': {
        command: 'npx',
        args: ['tsx', serverScript],
        env: {
          EVAL_MCP_SKILLS: JSON.stringify(config.skills),
          EVAL_MCP_STRATEGY: config.strategyId,
          EVAL_MCP_TAGS: JSON.stringify(config.tags),
          EVAL_MCP_TRACE_FILE: traceFile,
          EVAL_MCP_TASK_ID: config.taskId,
        },
      },
    },
  };

  fs.writeFileSync(mcpConfigPath, JSON.stringify(mcpJson, null, 2));
  return mcpConfigPath;
}

function readTrace(traceFile: string): DisclosureTrace | undefined {
  try {
    if (fs.existsSync(traceFile)) {
      return JSON.parse(fs.readFileSync(traceFile, 'utf-8'));
    }
  } catch {
    // trace may not be written if server crashed
  }
  return undefined;
}

function verifyTask(spec: VerifySpec, cwd: string): { check: string; passed: boolean; detail?: string }[] {
  const details: { check: string; passed: boolean; detail?: string }[] = [];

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
