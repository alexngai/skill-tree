import { describe, it, expect } from 'vitest';
/**
 * Tests for loadout CLI commands and state persistence
 */

import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { execSync } from 'child_process';
import {
  MemoryStorageAdapter,
  SkillGraphServer,
  type Skill,
} from '../src/index.js';
import { loadState, saveState, clearState } from '../src/serving/state-persistence.js';
import type { LoadoutState } from '../src/serving/types.js';

// =============================================================================
// Test Utilities
// =============================================================================

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void | Promise<void>) {
  return (async () => {
    try {
      await fn();
      passed++;
      console.log(`  ✓ ${name}`);
    } catch (error) {
      failed++;
      console.log(`  ✗ ${name}`);
      console.log(`    ${error}`);
    }
  })();
}

function section(name: string) {
  console.log(`\n${name}:`);
}

function assertEqual<T>(actual: T, expected: T, message?: string) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(message || `Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

function assertTrue(condition: boolean, message?: string) {
  if (!condition) {
    throw new Error(message || 'Expected true, got false');
  }
}

function assertContains(text: string, substring: string, message?: string) {
  if (!text.includes(substring)) {
    throw new Error(message || `Expected "${text.slice(0, 200)}" to contain "${substring}"`);
  }
}

// Run CLI command
function runCli(args: string, options: { cwd?: string } = {}): { stdout: string; exitCode: number } {
  const cliPath = path.join(__dirname, '..', 'dist', 'cli', 'index.js');
  try {
    const stdout = execSync(`node ${cliPath} ${args}`, {
      encoding: 'utf-8',
      cwd: options.cwd || process.cwd(),
      env: { ...process.env, NO_COLOR: '1' },
    });
    return { stdout, exitCode: 0 };
  } catch (error: any) {
    return {
      stdout: error.stdout?.toString() || error.stderr?.toString() || '',
      exitCode: error.status || 1,
    };
  }
}

// Create temp test directory with skill storage structure
function createTestSkillDir(): string {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-tree-loadout-test-'));
  const skillsDir = path.join(tempDir, '.skilltree', 'skills');
  fs.mkdirSync(skillsDir, { recursive: true });
  return tempDir;
}

// Create a test skill on disk
function createTestSkill(basePath: string, id: string, options: {
  name?: string;
  version?: string;
  status?: string;
  description?: string;
  tags?: string[];
} = {}) {
  const skillDir = path.join(basePath, '.skilltree', 'skills', id);
  fs.mkdirSync(skillDir, { recursive: true });

  const name = options.name || id;
  const version = options.version || '1.0.0';
  const status = options.status || 'active';
  const description = options.description || `Description for ${id}`;
  const tags = options.tags || ['test'];

  const skillContent = `---
name: ${name}
description: |
  ${description}
version: ${version}
author: test
status: ${status}
date: 2024-01-01
tags:
${tags.map(t => `  - ${t}`).join('\n')}
---

## Problem

Test problem for ${id}

## Trigger Conditions

- **error**: \`Test error\`

## Solution

Test solution for ${id}

## Verification

Test verification
`;

  fs.writeFileSync(path.join(skillDir, 'SKILL.md'), skillContent);

  const metadata = {
    source: { type: 'manual', importedAt: new Date().toISOString() },
    installedAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(skillDir, '.skilltree.json'), JSON.stringify(metadata, null, 2));
}

function cleanupTestDir(basePath: string) {
  fs.rmSync(basePath, { recursive: true, force: true });
}

// Helper to create a test skill object (for unit tests)
function createTestSkillObj(overrides: Partial<Skill> = {}): Skill {
  return {
    id: overrides.id || 'test-skill',
    name: overrides.name || overrides.id || 'Test Skill',
    version: '1.0.0',
    description: overrides.description || 'Test description',
    problem: 'Test problem',
    triggerConditions: [],
    solution: 'Test solution',
    verification: 'Test verification',
    examples: [],
    author: overrides.author || 'test',
    tags: overrides.tags || ['test'],
    createdAt: new Date(),
    updatedAt: new Date(),
    status: (overrides.status as any) || 'active',
    metrics: overrides.metrics || { usageCount: 0, successRate: 0, feedbackScores: [] },
    relationships: overrides.relationships || [],
    ...(overrides as any),
  } as Skill;
}

// =============================================================================
// Test Runner
// =============================================================================

async function runTests() {
  console.log('\nLoadout CLI Tests\n');

  // ===========================================================================
  // State Persistence Unit Tests
  // ===========================================================================

  section('State Persistence');

  await test('saveState writes state to disk', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'state-test-'));
    try {
      const state: LoadoutState = {
        available: new Map([['skill-1', createTestSkillObj({ id: 'skill-1' })]]),
        expanded: new Set(['skill-1']),
        pending: new Set(['skill-2']),
        source: { type: 'manual' },
        updatedAt: new Date('2024-01-01'),
      };

      saveState(dir, state);

      const filePath = path.join(dir, '.loadout-state.json');
      assertTrue(fs.existsSync(filePath), 'State file should exist');

      const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
      assertTrue(Array.isArray(raw.available), 'available should be serialized as array');
      assertTrue(Array.isArray(raw.expanded), 'expanded should be serialized as array');
      assertTrue(Array.isArray(raw.pending), 'pending should be serialized as array');
      assertEqual(raw.expanded, ['skill-1']);
      assertEqual(raw.pending, ['skill-2']);
      assertEqual(raw.source.type, 'manual');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  await test('loadState restores state from disk', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'state-test-'));
    try {
      const originalState: LoadoutState = {
        available: new Map([
          ['skill-a', createTestSkillObj({ id: 'skill-a' })],
          ['skill-b', createTestSkillObj({ id: 'skill-b' })],
        ]),
        expanded: new Set(['skill-a']),
        pending: new Set(),
        source: { type: 'profile', profileName: 'debugging' },
        updatedAt: new Date('2024-06-15T10:30:00Z'),
      };

      saveState(dir, originalState);
      const loaded = loadState(dir);

      assertTrue(loaded !== null, 'Should load state');
      assertTrue(loaded!.available instanceof Map, 'available should be a Map');
      assertTrue(loaded!.expanded instanceof Set, 'expanded should be a Set');
      assertTrue(loaded!.pending instanceof Set, 'pending should be a Set');
      assertEqual(loaded!.available.size, 2);
      assertTrue(loaded!.available.has('skill-a'), 'Should have skill-a');
      assertTrue(loaded!.available.has('skill-b'), 'Should have skill-b');
      assertTrue(loaded!.expanded.has('skill-a'), 'skill-a should be expanded');
      assertEqual(loaded!.pending.size, 0);
      assertEqual(loaded!.source.type, 'profile');
      assertEqual(loaded!.source.profileName, 'debugging');
      assertTrue(loaded!.updatedAt instanceof Date, 'updatedAt should be a Date');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  await test('loadState returns null for missing file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'state-test-'));
    try {
      const loaded = loadState(dir);
      assertEqual(loaded, null);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  await test('loadState returns null for corrupt file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'state-test-'));
    try {
      fs.writeFileSync(path.join(dir, '.loadout-state.json'), 'not valid json{{{');
      const loaded = loadState(dir);
      assertEqual(loaded, null);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  await test('clearState removes state file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'state-test-'));
    try {
      const state: LoadoutState = {
        available: new Map(),
        expanded: new Set(),
        pending: new Set(),
        source: { type: 'manual' },
        updatedAt: new Date(),
      };
      saveState(dir, state);

      assertTrue(fs.existsSync(path.join(dir, '.loadout-state.json')), 'File should exist before clear');
      const result = clearState(dir);
      assertTrue(result, 'clearState should return true');
      assertTrue(!fs.existsSync(path.join(dir, '.loadout-state.json')), 'File should be gone after clear');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  await test('clearState returns false when no file exists', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'state-test-'));
    try {
      const result = clearState(dir);
      assertTrue(!result, 'clearState should return false');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  await test('saveState and loadState roundtrip preserves skill data', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'state-test-'));
    try {
      const skill = createTestSkillObj({
        id: 'roundtrip-skill',
        name: 'Roundtrip Skill',
        tags: ['ts', 'debugging'],
      });
      const state: LoadoutState = {
        available: new Map([['roundtrip-skill', skill]]),
        expanded: new Set(['roundtrip-skill']),
        pending: new Set(),
        source: { type: 'manual' },
        updatedAt: new Date(),
      };

      saveState(dir, state);
      const loaded = loadState(dir)!;

      const loadedSkill = loaded.available.get('roundtrip-skill')!;
      assertEqual(loadedSkill.id, 'roundtrip-skill');
      assertEqual(loadedSkill.name, 'Roundtrip Skill');
      assertEqual(loadedSkill.tags, ['ts', 'debugging']);
      assertEqual(loadedSkill.solution, 'Test solution');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  // ===========================================================================
  // SkillGraphServer.restoreState Tests
  // ===========================================================================

  section('SkillGraphServer.restoreState');

  await test('restoreState replaces current state', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(createTestSkillObj({ id: 'skill-1' }));

    const server = new SkillGraphServer(storage);

    // Start with empty state
    assertEqual(server.getState().available.size, 0);

    // Restore state with skills
    const newState: LoadoutState = {
      available: new Map([['skill-1', createTestSkillObj({ id: 'skill-1' })]]),
      expanded: new Set(['skill-1']),
      pending: new Set(),
      source: { type: 'profile', profileName: 'test' },
      updatedAt: new Date(),
    };

    server.restoreState(newState);

    const state = server.getState();
    assertEqual(state.available.size, 1);
    assertTrue(state.available.has('skill-1'), 'Should have skill-1');
    assertTrue(state.expanded.has('skill-1'), 'skill-1 should be expanded');
    assertEqual(state.source.type, 'profile');
  });

  // ===========================================================================
  // Loadout CLI - Help & Discovery
  // ===========================================================================

  section('Loadout CLI - Help & Discovery');

  await test('loadout --help shows subcommands', () => {
    const { stdout, exitCode } = runCli('loadout --help');
    assertEqual(exitCode, 0);
    assertContains(stdout, 'list');
    assertContains(stdout, 'search');
    assertContains(stdout, 'add');
    assertContains(stdout, 'remove');
    assertContains(stdout, 'profile');
    assertContains(stdout, 'set');
    assertContains(stdout, 'expand');
    assertContains(stdout, 'collapse');
    assertContains(stdout, 'use');
    assertContains(stdout, 'get');
    assertContains(stdout, 'render');
    assertContains(stdout, 'clear');
  });

  await test('loadout list --help shows options', () => {
    const { stdout, exitCode } = runCli('loadout list --help');
    assertEqual(exitCode, 0);
    assertContains(stdout, '--filter');
  });

  await test('loadout search --help shows options', () => {
    const { stdout, exitCode } = runCli('loadout search --help');
    assertEqual(exitCode, 0);
    assertContains(stdout, '--limit');
  });

  // ===========================================================================
  // Loadout CLI - Empty State
  // ===========================================================================

  section('Loadout CLI - Empty State');

  await test('loadout list with empty loadout shows message', () => {
    const dir = createTestSkillDir();
    try {
      const { stdout, exitCode } = runCli(`loadout list --path ${dir}`);
      assertEqual(exitCode, 0);
      assertContains(stdout, 'empty');
    } finally {
      cleanupTestDir(dir);
    }
  });

  await test('loadout list --json with empty loadout', () => {
    const dir = createTestSkillDir();
    try {
      const { stdout, exitCode } = runCli(`loadout list --json --path ${dir}`);
      assertEqual(exitCode, 0);
      const parsed = JSON.parse(stdout);
      assertTrue(Array.isArray(parsed.available), 'Should have available array');
      assertEqual(parsed.available.length, 0);
    } finally {
      cleanupTestDir(dir);
    }
  });

  // ===========================================================================
  // Loadout CLI - Add & List
  // ===========================================================================

  section('Loadout CLI - Add & List');

  await test('loadout add adds skills to loadout', () => {
    const dir = createTestSkillDir();
    try {
      createTestSkill(dir, 'skill-alpha', { name: 'Alpha Skill', tags: ['typescript'] });

      const { stdout, exitCode } = runCli(`loadout add skill-alpha --path ${dir}`);
      assertEqual(exitCode, 0);
      assertContains(stdout, 'Added');
    } finally {
      cleanupTestDir(dir);
    }
  });

  await test('loadout add persists state across invocations', () => {
    const dir = createTestSkillDir();
    try {
      createTestSkill(dir, 'skill-alpha', { name: 'Alpha Skill' });
      createTestSkill(dir, 'skill-beta', { name: 'Beta Skill' });

      // Add first skill
      runCli(`loadout add skill-alpha --path ${dir}`);

      // Add second skill in separate invocation
      runCli(`loadout add skill-beta --path ${dir}`);

      // Both should appear in list
      const { stdout, exitCode } = runCli(`loadout list --path ${dir}`);
      assertEqual(exitCode, 0);
      assertContains(stdout, 'skill-alpha');
      assertContains(stdout, 'skill-beta');
      assertContains(stdout, '2 skill(s)');
    } finally {
      cleanupTestDir(dir);
    }
  });

  await test('loadout add multiple skills at once', () => {
    const dir = createTestSkillDir();
    try {
      createTestSkill(dir, 'skill-1');
      createTestSkill(dir, 'skill-2');
      createTestSkill(dir, 'skill-3');

      const { exitCode } = runCli(`loadout add skill-1 skill-2 skill-3 --path ${dir}`);
      assertEqual(exitCode, 0);

      const { stdout } = runCli(`loadout list --path ${dir}`);
      assertContains(stdout, 'skill-1');
      assertContains(stdout, 'skill-2');
      assertContains(stdout, 'skill-3');
      assertContains(stdout, '3 skill(s)');
    } finally {
      cleanupTestDir(dir);
    }
  });

  await test('loadout add --json outputs JSON', () => {
    const dir = createTestSkillDir();
    try {
      createTestSkill(dir, 'json-add-skill');

      const { stdout, exitCode } = runCli(`loadout add json-add-skill --json --path ${dir}`);
      assertEqual(exitCode, 0);
      const parsed = JSON.parse(stdout);
      assertTrue(Array.isArray(parsed.added), 'Should have added array');
    } finally {
      cleanupTestDir(dir);
    }
  });

  // ===========================================================================
  // Loadout CLI - Remove
  // ===========================================================================

  section('Loadout CLI - Remove');

  await test('loadout remove removes skill from loadout', () => {
    const dir = createTestSkillDir();
    try {
      createTestSkill(dir, 'to-remove');
      createTestSkill(dir, 'to-keep');

      runCli(`loadout add to-remove to-keep --path ${dir}`);

      const { stdout, exitCode } = runCli(`loadout remove to-remove --path ${dir}`);
      assertEqual(exitCode, 0);
      assertContains(stdout, 'Removed');

      // Verify only to-keep remains
      const { stdout: listOut } = runCli(`loadout list --path ${dir}`);
      assertTrue(!listOut.includes('to-remove'), 'Removed skill should be gone');
      assertContains(listOut, 'to-keep');
    } finally {
      cleanupTestDir(dir);
    }
  });

  await test('loadout remove --json outputs JSON', () => {
    const dir = createTestSkillDir();
    try {
      createTestSkill(dir, 'json-rm');
      runCli(`loadout add json-rm --path ${dir}`);

      const { stdout, exitCode } = runCli(`loadout remove json-rm --json --path ${dir}`);
      assertEqual(exitCode, 0);
      const parsed = JSON.parse(stdout);
      assertTrue(Array.isArray(parsed.removed), 'Should have removed array');
    } finally {
      cleanupTestDir(dir);
    }
  });

  // ===========================================================================
  // Loadout CLI - Search
  // ===========================================================================

  section('Loadout CLI - Search');

  await test('loadout search finds matching skills', () => {
    const dir = createTestSkillDir();
    try {
      createTestSkill(dir, 'fix-typescript', { name: 'Fix TypeScript Errors', description: 'Fix TS compile errors' });
      createTestSkill(dir, 'debug-python', { name: 'Debug Python', description: 'Debug Python code' });

      const { stdout, exitCode } = runCli(`loadout search typescript --path ${dir}`);
      assertEqual(exitCode, 0);
      assertContains(stdout, 'fix-typescript');
      assertTrue(!stdout.includes('debug-python'), 'Should not include non-matching skill');
    } finally {
      cleanupTestDir(dir);
    }
  });

  await test('loadout search with no matches shows message', () => {
    const dir = createTestSkillDir();
    try {
      createTestSkill(dir, 'some-skill');

      const { stdout, exitCode } = runCli(`loadout search zzz-nonexistent --path ${dir}`);
      assertEqual(exitCode, 0);
      assertContains(stdout, 'No skills found');
    } finally {
      cleanupTestDir(dir);
    }
  });

  await test('loadout search --json outputs JSON', () => {
    const dir = createTestSkillDir();
    try {
      createTestSkill(dir, 'search-json-test', { description: 'Searchable description' });

      const { stdout, exitCode } = runCli(`loadout search searchable --json --path ${dir}`);
      assertEqual(exitCode, 0);
      const parsed = JSON.parse(stdout);
      assertTrue(Array.isArray(parsed), 'Should be an array');
    } finally {
      cleanupTestDir(dir);
    }
  });

  await test('loadout search --limit limits results', () => {
    const dir = createTestSkillDir();
    try {
      for (let i = 0; i < 5; i++) {
        createTestSkill(dir, `match-skill-${i}`, { description: 'matching description' });
      }

      const { stdout, exitCode } = runCli(`loadout search matching --limit 2 --json --path ${dir}`);
      assertEqual(exitCode, 0);
      const parsed = JSON.parse(stdout);
      assertTrue(parsed.length <= 2, `Should have at most 2 results, got ${parsed.length}`);
    } finally {
      cleanupTestDir(dir);
    }
  });

  // ===========================================================================
  // Loadout CLI - Profile
  // ===========================================================================

  section('Loadout CLI - Profile');

  await test('loadout profile --list shows available profiles', () => {
    const dir = createTestSkillDir();
    try {
      const { stdout, exitCode } = runCli(`loadout profile --list --path ${dir}`);
      assertEqual(exitCode, 0);
      assertContains(stdout, 'code-review');
      assertContains(stdout, 'debugging');
      assertContains(stdout, 'security');
      assertContains(stdout, 'testing');
    } finally {
      cleanupTestDir(dir);
    }
  });

  await test('loadout profile with no name lists profiles', () => {
    const dir = createTestSkillDir();
    try {
      const { stdout, exitCode } = runCli(`loadout profile --path ${dir}`);
      assertEqual(exitCode, 0);
      assertContains(stdout, 'Available profiles');
    } finally {
      cleanupTestDir(dir);
    }
  });

  await test('loadout profile --list --json outputs JSON', () => {
    const dir = createTestSkillDir();
    try {
      const { stdout, exitCode } = runCli(`loadout profile --list --json --path ${dir}`);
      assertEqual(exitCode, 0);
      const parsed = JSON.parse(stdout);
      assertTrue(Array.isArray(parsed.profiles), 'Should have profiles array');
      assertTrue(parsed.profiles.includes('debugging'), 'Should include debugging profile');
    } finally {
      cleanupTestDir(dir);
    }
  });

  await test('loadout profile switches profile with matching skills', () => {
    const dir = createTestSkillDir();
    try {
      createTestSkill(dir, 'debug-skill', { tags: ['debugging'] });
      createTestSkill(dir, 'other-skill', { tags: ['other'] });

      const { stdout, exitCode } = runCli(`loadout profile debugging --path ${dir}`);
      assertEqual(exitCode, 0);
      assertContains(stdout, 'Switched');
      assertContains(stdout, 'debugging');

      // Verify the profile was applied
      const { stdout: listOut } = runCli(`loadout list --path ${dir}`);
      assertContains(listOut, 'debug-skill');
    } finally {
      cleanupTestDir(dir);
    }
  });

  await test('loadout profile with unknown name shows error', () => {
    const dir = createTestSkillDir();
    try {
      const { exitCode } = runCli(`loadout profile nonexistent-profile --path ${dir}`);
      assertEqual(exitCode, 1);
    } finally {
      cleanupTestDir(dir);
    }
  });

  // ===========================================================================
  // Loadout CLI - Set
  // ===========================================================================

  section('Loadout CLI - Set');

  await test('loadout set --tags filters by tags', () => {
    const dir = createTestSkillDir();
    try {
      createTestSkill(dir, 'ts-skill', { tags: ['typescript'] });
      createTestSkill(dir, 'py-skill', { tags: ['python'] });

      const { stdout, exitCode } = runCli(`loadout set --tags typescript --path ${dir}`);
      assertEqual(exitCode, 0);
      assertContains(stdout, 'Loadout set');

      const { stdout: listOut } = runCli(`loadout list --path ${dir}`);
      assertContains(listOut, 'ts-skill');
      assertTrue(!listOut.includes('py-skill'), 'Should not include python skill');
    } finally {
      cleanupTestDir(dir);
    }
  });

  await test('loadout set --json outputs JSON', () => {
    const dir = createTestSkillDir();
    try {
      createTestSkill(dir, 'set-json-skill', { tags: ['test'] });

      const { stdout, exitCode } = runCli(`loadout set --tags test --json --path ${dir}`);
      assertEqual(exitCode, 0);
      const parsed = JSON.parse(stdout);
      assertTrue(Array.isArray(parsed.available), 'Should have available array');
    } finally {
      cleanupTestDir(dir);
    }
  });

  // ===========================================================================
  // Loadout CLI - Expand & Collapse
  // ===========================================================================

  section('Loadout CLI - Expand & Collapse');

  await test('loadout expand shows full skill content', () => {
    const dir = createTestSkillDir();
    try {
      createTestSkill(dir, 'expand-test', {
        name: 'Expand Test Skill',
        description: 'A detailed description for expansion test',
      });
      runCli(`loadout add expand-test --path ${dir}`);

      const { stdout, exitCode } = runCli(`loadout expand expand-test --path ${dir}`);
      assertEqual(exitCode, 0);
      assertContains(stdout, 'Expanded');
      assertContains(stdout, 'Expand Test Skill');
      assertContains(stdout, 'Problem');
      assertContains(stdout, 'Solution');
    } finally {
      cleanupTestDir(dir);
    }
  });

  await test('loadout expand marks skill as expanded in list', () => {
    const dir = createTestSkillDir();
    try {
      createTestSkill(dir, 'exp-mark');
      runCli(`loadout add exp-mark --path ${dir}`);
      runCli(`loadout expand exp-mark --path ${dir}`);

      // List should show expanded marker
      const { stdout } = runCli(`loadout list --filter expanded --json --path ${dir}`);
      const parsed = JSON.parse(stdout);
      assertTrue(parsed.available.length === 1, 'Should have 1 expanded skill');
      assertEqual(parsed.available[0].id, 'exp-mark');
    } finally {
      cleanupTestDir(dir);
    }
  });

  await test('loadout expand non-existent skill shows error', () => {
    const dir = createTestSkillDir();
    try {
      const { stdout, exitCode } = runCli(`loadout expand nonexistent --path ${dir}`);
      assertEqual(exitCode, 1);
      assertContains(stdout, 'not found');
    } finally {
      cleanupTestDir(dir);
    }
  });

  await test('loadout expand --json outputs JSON', () => {
    const dir = createTestSkillDir();
    try {
      createTestSkill(dir, 'exp-json', { name: 'JSON Expand' });
      runCli(`loadout add exp-json --path ${dir}`);

      const { stdout, exitCode } = runCli(`loadout expand exp-json --json --path ${dir}`);
      assertEqual(exitCode, 0);
      const parsed = JSON.parse(stdout);
      assertEqual(parsed.id, 'exp-json');
      assertEqual(parsed.name, 'JSON Expand');
    } finally {
      cleanupTestDir(dir);
    }
  });

  await test('loadout collapse collapses expanded skill', () => {
    const dir = createTestSkillDir();
    try {
      createTestSkill(dir, 'collapse-test');
      runCli(`loadout add collapse-test --path ${dir}`);
      runCli(`loadout expand collapse-test --path ${dir}`);

      const { stdout, exitCode } = runCli(`loadout collapse collapse-test --path ${dir}`);
      assertEqual(exitCode, 0);
      assertContains(stdout, 'Collapsed');

      // Verify no longer expanded
      const { stdout: listOut } = runCli(`loadout list --filter expanded --json --path ${dir}`);
      const parsed = JSON.parse(listOut);
      assertEqual(parsed.available.length, 0);
    } finally {
      cleanupTestDir(dir);
    }
  });

  await test('loadout collapse non-expanded skill shows error', () => {
    const dir = createTestSkillDir();
    try {
      createTestSkill(dir, 'not-expanded');
      runCli(`loadout add not-expanded --path ${dir}`);

      const { stdout, exitCode } = runCli(`loadout collapse not-expanded --path ${dir}`);
      assertEqual(exitCode, 1);
      assertContains(stdout, 'not expanded');
    } finally {
      cleanupTestDir(dir);
    }
  });

  await test('loadout collapse --json outputs JSON', () => {
    const dir = createTestSkillDir();
    try {
      createTestSkill(dir, 'coll-json');
      runCli(`loadout add coll-json --path ${dir}`);
      runCli(`loadout expand coll-json --path ${dir}`);

      const { stdout, exitCode } = runCli(`loadout collapse coll-json --json --path ${dir}`);
      assertEqual(exitCode, 0);
      const parsed = JSON.parse(stdout);
      assertTrue(parsed.collapsed, 'Should indicate collapsed');
    } finally {
      cleanupTestDir(dir);
    }
  });

  // ===========================================================================
  // Loadout CLI - Use
  // ===========================================================================

  section('Loadout CLI - Use');

  await test('loadout use expands and shows skill', () => {
    const dir = createTestSkillDir();
    try {
      createTestSkill(dir, 'use-test', { name: 'Use Test Skill' });
      runCli(`loadout add use-test --path ${dir}`);

      const { stdout, exitCode } = runCli(`loadout use use-test --path ${dir}`);
      assertEqual(exitCode, 0);
      assertContains(stdout, 'Using');
      assertContains(stdout, 'Use Test Skill');
      assertContains(stdout, 'Problem');
      assertContains(stdout, 'Solution');
    } finally {
      cleanupTestDir(dir);
    }
  });

  await test('loadout use marks skill as expanded', () => {
    const dir = createTestSkillDir();
    try {
      createTestSkill(dir, 'use-expand');
      runCli(`loadout add use-expand --path ${dir}`);
      runCli(`loadout use use-expand --path ${dir}`);

      const { stdout } = runCli(`loadout list --filter expanded --json --path ${dir}`);
      const parsed = JSON.parse(stdout);
      assertEqual(parsed.available.length, 1);
      assertEqual(parsed.available[0].id, 'use-expand');
    } finally {
      cleanupTestDir(dir);
    }
  });

  await test('loadout use non-existent skill shows error', () => {
    const dir = createTestSkillDir();
    try {
      const { stdout, exitCode } = runCli(`loadout use nonexistent --path ${dir}`);
      assertEqual(exitCode, 1);
      assertContains(stdout, 'not found');
    } finally {
      cleanupTestDir(dir);
    }
  });

  await test('loadout use --json outputs JSON', () => {
    const dir = createTestSkillDir();
    try {
      createTestSkill(dir, 'use-json');
      runCli(`loadout add use-json --path ${dir}`);

      const { stdout, exitCode } = runCli(`loadout use use-json --json --path ${dir}`);
      assertEqual(exitCode, 0);
      const parsed = JSON.parse(stdout);
      assertEqual(parsed.id, 'use-json');
    } finally {
      cleanupTestDir(dir);
    }
  });

  // ===========================================================================
  // Loadout CLI - Get
  // ===========================================================================

  section('Loadout CLI - Get');

  await test('loadout get shows skill details', () => {
    const dir = createTestSkillDir();
    try {
      createTestSkill(dir, 'get-test', { name: 'Get Test Skill', description: 'Detailed description' });
      runCli(`loadout add get-test --path ${dir}`);

      const { stdout, exitCode } = runCli(`loadout get get-test --path ${dir}`);
      assertEqual(exitCode, 0);
      assertContains(stdout, 'Get Test Skill');
      assertContains(stdout, 'Problem');
    } finally {
      cleanupTestDir(dir);
    }
  });

  await test('loadout get non-existent skill shows error', () => {
    const dir = createTestSkillDir();
    try {
      const { stdout, exitCode } = runCli(`loadout get nonexistent --path ${dir}`);
      assertEqual(exitCode, 1);
      assertContains(stdout, 'not found');
    } finally {
      cleanupTestDir(dir);
    }
  });

  await test('loadout get --json outputs JSON', () => {
    const dir = createTestSkillDir();
    try {
      createTestSkill(dir, 'get-json', { name: 'Get JSON', tags: ['a', 'b'] });
      runCli(`loadout add get-json --path ${dir}`);

      const { stdout, exitCode } = runCli(`loadout get get-json --json --path ${dir}`);
      assertEqual(exitCode, 0);
      const parsed = JSON.parse(stdout);
      assertEqual(parsed.id, 'get-json');
      assertEqual(parsed.name, 'Get JSON');
    } finally {
      cleanupTestDir(dir);
    }
  });

  // ===========================================================================
  // Loadout CLI - Render
  // ===========================================================================

  section('Loadout CLI - Render');

  await test('loadout render with empty loadout shows message', () => {
    const dir = createTestSkillDir();
    try {
      const { stdout, exitCode } = runCli(`loadout render --path ${dir}`);
      assertEqual(exitCode, 0);
      assertContains(stdout, 'empty');
    } finally {
      cleanupTestDir(dir);
    }
  });

  await test('loadout render outputs XML by default', () => {
    const dir = createTestSkillDir();
    try {
      createTestSkill(dir, 'render-test', { name: 'Render Test' });
      runCli(`loadout add render-test --path ${dir}`);

      const { stdout, exitCode } = runCli(`loadout render --path ${dir}`);
      assertEqual(exitCode, 0);
      assertContains(stdout, '<skills_system>');
      assertContains(stdout, 'render-test');
    } finally {
      cleanupTestDir(dir);
    }
  });

  await test('loadout render shows expanded skill content', () => {
    const dir = createTestSkillDir();
    try {
      createTestSkill(dir, 'render-expanded', { name: 'Render Expanded' });
      runCli(`loadout add render-expanded --path ${dir}`);
      runCli(`loadout expand render-expanded --path ${dir}`);

      const { stdout, exitCode } = runCli(`loadout render --path ${dir}`);
      assertEqual(exitCode, 0);
      assertContains(stdout, '<skills_system>');
      // Expanded skills should have more content than summary-only
      assertContains(stdout, 'render-expanded');
    } finally {
      cleanupTestDir(dir);
    }
  });

  // ===========================================================================
  // Loadout CLI - Clear
  // ===========================================================================

  section('Loadout CLI - Clear');

  await test('loadout clear removes state', () => {
    const dir = createTestSkillDir();
    try {
      createTestSkill(dir, 'clear-test');
      runCli(`loadout add clear-test --path ${dir}`);

      // Verify state exists
      const { stdout: beforeList } = runCli(`loadout list --path ${dir}`);
      assertContains(beforeList, 'clear-test');

      // Clear
      const { stdout, exitCode } = runCli(`loadout clear --path ${dir}`);
      assertEqual(exitCode, 0);
      assertContains(stdout, 'cleared');

      // Verify loadout is empty after clear
      const { stdout: afterList } = runCli(`loadout list --path ${dir}`);
      assertContains(afterList, 'empty');
    } finally {
      cleanupTestDir(dir);
    }
  });

  await test('loadout clear with no state shows info', () => {
    const dir = createTestSkillDir();
    try {
      const { stdout, exitCode } = runCli(`loadout clear --path ${dir}`);
      assertEqual(exitCode, 0);
      assertContains(stdout, 'No loadout state');
    } finally {
      cleanupTestDir(dir);
    }
  });

  await test('loadout clear --json outputs JSON', () => {
    const dir = createTestSkillDir();
    try {
      createTestSkill(dir, 'clear-json');
      runCli(`loadout add clear-json --path ${dir}`);

      const { stdout, exitCode } = runCli(`loadout clear --json --path ${dir}`);
      assertEqual(exitCode, 0);
      const parsed = JSON.parse(stdout);
      assertTrue(parsed.cleared, 'Should indicate cleared');
    } finally {
      cleanupTestDir(dir);
    }
  });

  // ===========================================================================
  // Loadout CLI - List Filters
  // ===========================================================================

  section('Loadout CLI - List Filters');

  await test('loadout list --filter expanded shows only expanded', () => {
    const dir = createTestSkillDir();
    try {
      createTestSkill(dir, 'expanded-skill');
      createTestSkill(dir, 'collapsed-skill');
      runCli(`loadout add expanded-skill collapsed-skill --path ${dir}`);
      runCli(`loadout expand expanded-skill --path ${dir}`);

      const { stdout, exitCode } = runCli(`loadout list --filter expanded --path ${dir}`);
      assertEqual(exitCode, 0);
      assertContains(stdout, 'expanded-skill');
      assertTrue(!stdout.includes('collapsed-skill'), 'Should not include collapsed skill');
    } finally {
      cleanupTestDir(dir);
    }
  });

  await test('loadout list --filter available shows only collapsed', () => {
    const dir = createTestSkillDir();
    try {
      createTestSkill(dir, 'exp-skill');
      createTestSkill(dir, 'avail-skill');
      runCli(`loadout add exp-skill avail-skill --path ${dir}`);
      runCli(`loadout expand exp-skill --path ${dir}`);

      const { stdout, exitCode } = runCli(`loadout list --filter available --path ${dir}`);
      assertEqual(exitCode, 0);
      assertContains(stdout, 'avail-skill');
      assertTrue(!stdout.includes('exp-skill'), 'Should not include expanded skill');
    } finally {
      cleanupTestDir(dir);
    }
  });

  await test('loadout list --filter pending with no pending shows message', () => {
    const dir = createTestSkillDir();
    try {
      const { stdout, exitCode } = runCli(`loadout list --filter pending --path ${dir}`);
      assertEqual(exitCode, 0);
      assertContains(stdout, 'No pending');
    } finally {
      cleanupTestDir(dir);
    }
  });

  // ===========================================================================
  // Loadout CLI - Full Workflow (E2E)
  // ===========================================================================

  section('Loadout CLI - Full Workflow (E2E)');

  await test('full workflow: add → list → expand → render → collapse → remove → clear', () => {
    const dir = createTestSkillDir();
    try {
      createTestSkill(dir, 'workflow-skill', { name: 'Workflow Skill', tags: ['test'] });
      createTestSkill(dir, 'other-skill', { name: 'Other Skill', tags: ['other'] });

      // 1. Add skills
      let result = runCli(`loadout add workflow-skill other-skill --path ${dir}`);
      assertEqual(result.exitCode, 0);

      // 2. List - both present
      result = runCli(`loadout list --path ${dir}`);
      assertContains(result.stdout, 'workflow-skill');
      assertContains(result.stdout, 'other-skill');
      assertContains(result.stdout, '2 skill(s)');

      // 3. Expand one
      result = runCli(`loadout expand workflow-skill --path ${dir}`);
      assertEqual(result.exitCode, 0);

      // 4. Render - should include both, with expanded content for workflow-skill
      result = runCli(`loadout render --path ${dir}`);
      assertEqual(result.exitCode, 0);
      assertContains(result.stdout, '<skills_system>');

      // 5. Collapse
      result = runCli(`loadout collapse workflow-skill --path ${dir}`);
      assertEqual(result.exitCode, 0);

      // 6. Remove one
      result = runCli(`loadout remove other-skill --path ${dir}`);
      assertEqual(result.exitCode, 0);

      // 7. Verify only workflow-skill remains
      result = runCli(`loadout list --path ${dir}`);
      assertContains(result.stdout, 'workflow-skill');
      assertTrue(!result.stdout.includes('other-skill'), 'other-skill should be removed');
      assertContains(result.stdout, '1 skill(s)');

      // 8. Clear everything
      result = runCli(`loadout clear --path ${dir}`);
      assertEqual(result.exitCode, 0);

      // 9. Verify empty
      result = runCli(`loadout list --path ${dir}`);
      assertContains(result.stdout, 'empty');
    } finally {
      cleanupTestDir(dir);
    }
  });

  await test('search → add → use workflow', () => {
    const dir = createTestSkillDir();
    try {
      createTestSkill(dir, 'security-review', {
        name: 'Security Review',
        description: 'Review code for security vulnerabilities',
        tags: ['security'],
      });
      createTestSkill(dir, 'code-quality', {
        name: 'Code Quality',
        description: 'Improve code quality',
        tags: ['quality'],
      });

      // 1. Search
      let result = runCli(`loadout search security --json --path ${dir}`);
      assertEqual(result.exitCode, 0);
      const searchResults = JSON.parse(result.stdout);
      assertTrue(searchResults.length >= 1, 'Should find at least 1 result');

      // 2. Add found skill
      result = runCli(`loadout add security-review --path ${dir}`);
      assertEqual(result.exitCode, 0);

      // 3. Use it
      result = runCli(`loadout use security-review --path ${dir}`);
      assertEqual(result.exitCode, 0);
      assertContains(result.stdout, 'Security Review');

      // 4. Verify expanded
      result = runCli(`loadout list --filter expanded --json --path ${dir}`);
      const expanded = JSON.parse(result.stdout);
      assertTrue(expanded.available.length === 1, 'Should have 1 expanded');
      assertEqual(expanded.available[0].id, 'security-review');
    } finally {
      cleanupTestDir(dir);
    }
  });

  await test('profile → expand → render workflow', () => {
    const dir = createTestSkillDir();
    try {
      createTestSkill(dir, 'debug-check', { name: 'Debug Check', tags: ['debugging'] });

      // 1. Switch to debugging profile
      let result = runCli(`loadout profile debugging --path ${dir}`);
      assertEqual(result.exitCode, 0);

      // 2. List skills
      result = runCli(`loadout list --path ${dir}`);
      assertContains(result.stdout, 'debug-check');

      // 3. Expand
      result = runCli(`loadout expand debug-check --path ${dir}`);
      assertEqual(result.exitCode, 0);

      // 4. Render
      result = runCli(`loadout render --path ${dir}`);
      assertEqual(result.exitCode, 0);
      assertContains(result.stdout, '<skills_system>');
    } finally {
      cleanupTestDir(dir);
    }
  });

  // ==========================================================================
  // Summary
  // ==========================================================================
  console.log(`\n========================================`);
  console.log(`${passed} passed, ${failed} failed`);
  console.log(`========================================`);
  return failed > 0 ? 1 : 0;
}

describe('Loadout CLI', () => {
  it('passes all tests', { timeout: 120000 }, async () => {
    const result = await runTests();
    if (typeof result === 'number') {
      expect(result).toBe(0);
    }
  });
});
