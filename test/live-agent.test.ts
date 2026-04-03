/**
 * Live Agent E2E Tests
 *
 * These tests spawn a real Claude Code agent (via `claude` CLI) and verify
 * it can discover and use skills through all three discovery paths:
 * 1. Filesystem: AGENTS.md + .claude/skills/ symlinks
 * 2. CLI read: `skill-tree read <name>`
 * 3. Loadout CLI: `skill-tree loadout browse/search`
 *
 * Requirements:
 * - `claude` CLI installed and authenticated
 * - Set RUN_LIVE_AGENT_TESTS=1 to enable
 * - Optionally set LIVE_AGENT_MODEL (default: haiku)
 * - Optionally set LIVE_AGENT_TIMEOUT in ms (default: 120000)
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { execFileSync, execSync } from 'child_process';
import { SkillBank } from '../src/skill-bank.js';
import type { Skill } from '../src/types.js';

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

const MODEL = process.env.LIVE_AGENT_MODEL ?? 'haiku';
const TIMEOUT = Number(process.env.LIVE_AGENT_TIMEOUT) || 120_000;
const CLI_PATH = path.resolve(__dirname, '..', 'dist', 'cli', 'index.js');
const PROJECT_ROOT = path.resolve(__dirname, '..');

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function isClaudeInstalled(): boolean {
  try {
    execSync('which claude', { encoding: 'utf-8', stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
}

function ensureBuilt(): void {
  if (!fs.existsSync(CLI_PATH)) {
    console.log('  Building skill-tree CLI...');
    execSync('npm run build', { cwd: PROJECT_ROOT, stdio: 'pipe', timeout: 60_000 });
  }
}

interface SpawnClaudeOptions {
  cwd: string;
  appendSystemPrompt?: string;
  timeoutMs?: number;
}

interface SpawnClaudeResult {
  text: string;
  raw: Record<string, unknown>;
}

function spawnClaude(prompt: string, opts: SpawnClaudeOptions): SpawnClaudeResult {
  const args = [
    '-p', prompt,
    '--output-format', 'json',
    '--no-session-persistence',
    '--model', MODEL,
    '--dangerously-skip-permissions',
    '--allowedTools', 'Bash Read Glob Grep',
  ];

  if (opts.appendSystemPrompt) {
    args.push('--append-system-prompt', opts.appendSystemPrompt);
  }

  let stdout: string;
  try {
    stdout = execFileSync('claude', args, {
      encoding: 'utf-8',
      cwd: opts.cwd,
      timeout: opts.timeoutMs ?? TIMEOUT,
      env: { ...process.env, NO_COLOR: '1' },
    });
  } catch (error: any) {
    const out = error.stdout?.toString() ?? '';
    const err = error.stderr?.toString() ?? '';
    throw new Error(
      `Claude CLI failed (exit ${error.status}):\nstdout: ${out}\nstderr: ${err}`
    );
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    throw new Error(`Failed to parse Claude JSON output:\n${stdout.slice(0, 2000)}`);
  }

  const text = typeof parsed.result === 'string' ? parsed.result : JSON.stringify(parsed);
  return { text, raw: parsed };
}

// ---------------------------------------------------------------------------
// Test skill factory
// ---------------------------------------------------------------------------

function makeTestSkill(
  id: string,
  name: string,
  description: string,
  instructions: string,
  tags: string[]
): Skill {
  return {
    id,
    name,
    version: '1.0.0',
    description,
    instructions,
    author: 'live-agent-test',
    tags,
    createdAt: new Date('2025-06-01'),
    updatedAt: new Date('2025-06-01'),
    status: 'active',
    metrics: { usageCount: 0, successRate: 0, feedbackScores: [] },
  };
}

const TEST_SKILLS: Skill[] = [
  makeTestSkill(
    'python-debugging',
    'Python Debugging Guide',
    'Step-by-step guide for debugging Python applications using pdb and logging',
    '## Problem\n\nPython application crashes or produces incorrect output.\n\n## Solution\n\n1. Add breakpoints with `import pdb; pdb.set_trace()`\n2. Use logging module for structured output\n3. Check stack traces carefully\n4. Use pytest --pdb for test failures\n\n## Verification\n\nConfirm the bug is fixed and tests pass.',
    ['python', 'debugging']
  ),
  makeTestSkill(
    'typescript-testing',
    'TypeScript Testing Patterns',
    'Best practices for testing TypeScript applications with vitest and jest',
    '## Problem\n\nTypeScript project lacks test coverage or has flaky tests.\n\n## Solution\n\n1. Use vitest for fast TypeScript-native testing\n2. Mock external dependencies with vi.mock()\n3. Write integration tests for critical paths\n4. Use snapshot tests sparingly\n\n## Verification\n\nRun the full test suite and check coverage report.',
    ['typescript', 'testing']
  ),
  makeTestSkill(
    'git-workflow',
    'Git Workflow Standards',
    'Standard git branching and PR workflow for team collaboration',
    '## Problem\n\nTeam needs consistent branching and review practices.\n\n## Solution\n\n1. Use feature branches off main\n2. Keep PRs small and focused\n3. Require code review before merge\n4. Squash commits on merge\n\n## Verification\n\nTeam follows the workflow consistently across all repos.',
    ['git', 'workflow']
  ),
];

// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------

const shouldRun =
  process.env.RUN_LIVE_AGENT_TESTS === '1' && isClaudeInstalled();

const describeOrSkip = shouldRun ? describe : describe.skip;

describeOrSkip('Live Agent E2E', () => {
  let tmpDir: string;

  beforeAll(() => {
    ensureBuilt();
  });

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-tree-live-agent-'));

    const bank = new SkillBank({
      storage: { basePath: tmpDir, openSkillsCompatible: true },
      materialization: {
        enabled: true,
        mode: 'symlink',
        symlinkPaths: [path.join(tmpDir, '.claude', 'skills')],
        agentsMdPath: path.join(tmpDir, 'AGENTS.md'),
        agentsMdFormat: 'xml',
        debounceMs: 0,
      },
    });

    await bank.initialize();

    for (const skill of TEST_SKILLS) {
      await bank.saveSkill(skill);
    }

    // Give materialization a moment to complete
    await new Promise((resolve) => setTimeout(resolve, 500));

    await bank.shutdown();

    // Sanity checks
    expect(fs.existsSync(path.join(tmpDir, 'AGENTS.md'))).toBe(true);
    expect(fs.existsSync(path.join(tmpDir, '.claude', 'skills'))).toBe(true);
  });

  afterEach(() => {
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  // -------------------------------------------------------------------------
  // Test 1: Filesystem Discovery
  // -------------------------------------------------------------------------

  it(
    'discovers skills via AGENTS.md and .claude/skills/ symlinks',
    () => {
      const { text } = spawnClaude(
        'List the agent skills available in this project. ' +
          'Check the AGENTS.md file and the .claude/skills/ directory. ' +
          'List each skill name you find.',
        { cwd: tmpDir }
      );

      const lower = text.toLowerCase();
      expect(lower).toMatch(/python.*debug|debug.*python/);
      expect(lower).toMatch(/typescript.*test|test.*typescript/);
      expect(lower).toMatch(/git.*workflow|workflow.*git/);
    },
    TIMEOUT
  );

  // -------------------------------------------------------------------------
  // Test 2: CLI Read (progressive disclosure)
  // -------------------------------------------------------------------------

  it(
    'reads a skill via skill-tree read command',
    () => {
      const { text } = spawnClaude(
        `Run this exact command and tell me what the skill does:\n` +
          `node ${CLI_PATH} read python-debugging --path ${tmpDir}`,
        { cwd: tmpDir }
      );

      const lower = text.toLowerCase();
      expect(lower).toMatch(/python/);
      expect(lower).toMatch(/debug/);
      expect(lower).toMatch(/pdb|logging|breakpoint|stack/);
    },
    TIMEOUT
  );

  // -------------------------------------------------------------------------
  // Test 3: Loadout Browse (catalog discovery)
  // -------------------------------------------------------------------------

  it(
    'browses the skill catalog via loadout browse',
    () => {
      const { text } = spawnClaude(
        `Run this exact command and describe what you see:\n` +
          `node ${CLI_PATH} loadout browse --path ${tmpDir}`,
        { cwd: tmpDir }
      );

      const lower = text.toLowerCase();
      expect(lower).toMatch(/python|typescript|git|skill|catalog|categor|debug|test|workflow/);
    },
    TIMEOUT
  );

  // -------------------------------------------------------------------------
  // Test 4: Loadout Search
  // -------------------------------------------------------------------------

  it(
    'searches for skills via loadout search',
    () => {
      const { text } = spawnClaude(
        `Run this exact command and tell me the results:\n` +
          `node ${CLI_PATH} loadout search python --path ${tmpDir}`,
        { cwd: tmpDir }
      );

      const lower = text.toLowerCase();
      expect(lower).toMatch(/python/);
      expect(lower).toMatch(/debug/);
    },
    TIMEOUT
  );
});
