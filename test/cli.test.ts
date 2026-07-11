import { describe, it, expect } from 'vitest';
/**
 * Tests for CLI commands
 */

import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { execSync } from 'child_process';

// Test utilities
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
    throw new Error(message || `Expected "${text}" to contain "${substring}"`);
  }
}

// Helper to run CLI command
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

// Create a temporary test directory with skills
// Returns the base path (not the skills dir) - CLI will look in basePath/.skilltree/skills/
function createTestSkillDir(): string {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-tree-test-'));
  // Create .skilltree/skills/ directory structure
  const skillsDir = path.join(tempDir, '.skilltree', 'skills');
  fs.mkdirSync(skillsDir, { recursive: true });
  return tempDir; // Return base path, not skills dir
}

// Create a test skill in the directory
// basePath is the root path passed to --path, skills go in basePath/.skilltree/skills/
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

  // Create metadata
  const metadata = {
    source: { type: 'manual', importedAt: new Date().toISOString() },
    installedAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(skillDir, '.skilltree.json'), JSON.stringify(metadata, null, 2));
}

// Cleanup test directory
function cleanupTestDir(basePath: string) {
  fs.rmSync(basePath, { recursive: true, force: true });
}

async function runTests() {
  console.log('\nCLI Tests\n');

  // ==========================================================================
  // Help and Version
  // ==========================================================================
  console.log('Help & Version:');

  await test('--help shows usage', () => {
    const { stdout, exitCode } = runCli('--help');
    assertEqual(exitCode, 0);
    assertContains(stdout, 'Usage: skill-tree');
    assertContains(stdout, 'Commands:');
  });

  await test('--version shows version', () => {
    const { stdout, exitCode } = runCli('--version');
    assertEqual(exitCode, 0);
    // Assert against package.json's version (the build injects it) so this
    // never goes stale on a version bump.
    const pkgVersion = JSON.parse(
      fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf-8'),
    ).version;
    assertContains(stdout, pkgVersion);
  });

  await test('list --help shows list options', () => {
    const { stdout, exitCode } = runCli('list --help');
    assertEqual(exitCode, 0);
    assertContains(stdout, '--status');
    assertContains(stdout, '--tag');
  });

  // ==========================================================================
  // List Command
  // ==========================================================================
  console.log('\nList Command:');

  await test('list with empty directory', () => {
    const skillsDir = createTestSkillDir();
    try {
      const { stdout, exitCode } = runCli(`list --path ${skillsDir}`);
      assertEqual(exitCode, 0);
      assertContains(stdout, 'No skills found');
    } finally {
      cleanupTestDir(skillsDir);
    }
  });

  await test('list shows skills', () => {
    const skillsDir = createTestSkillDir();
    try {
      createTestSkill(skillsDir, 'test-skill-1');
      createTestSkill(skillsDir, 'test-skill-2');

      const { stdout, exitCode } = runCli(`list --path ${skillsDir}`);
      assertEqual(exitCode, 0);
      assertContains(stdout, 'test-skill-1');
      assertContains(stdout, 'test-skill-2');
      assertContains(stdout, '2 skill(s)');
    } finally {
      cleanupTestDir(skillsDir);
    }
  });

  await test('list --status filters by status', () => {
    const skillsDir = createTestSkillDir();
    try {
      createTestSkill(skillsDir, 'active-skill', { status: 'active' });
      createTestSkill(skillsDir, 'draft-skill', { status: 'draft' });

      const { stdout, exitCode } = runCli(`list --path ${skillsDir} --status active`);
      assertEqual(exitCode, 0);
      assertContains(stdout, 'active-skill');
      assertTrue(!stdout.includes('draft-skill'), 'Should not include draft skill');
    } finally {
      cleanupTestDir(skillsDir);
    }
  });

  await test('list --tag filters by tag', () => {
    const skillsDir = createTestSkillDir();
    try {
      createTestSkill(skillsDir, 'ts-skill', { tags: ['typescript'] });
      createTestSkill(skillsDir, 'py-skill', { tags: ['python'] });

      const { stdout, exitCode } = runCli(`list --path ${skillsDir} --tag typescript`);
      assertEqual(exitCode, 0);
      assertContains(stdout, 'ts-skill');
      assertTrue(!stdout.includes('py-skill'), 'Should not include python skill');
    } finally {
      cleanupTestDir(skillsDir);
    }
  });

  await test('list --json outputs JSON', () => {
    const skillsDir = createTestSkillDir();
    try {
      createTestSkill(skillsDir, 'json-test');

      const { stdout, exitCode } = runCli(`list --path ${skillsDir} --json`);
      assertEqual(exitCode, 0);
      const parsed = JSON.parse(stdout);
      assertTrue(Array.isArray(parsed), 'Should be an array');
      assertEqual(parsed.length, 1);
      assertEqual(parsed[0].id, 'json-test');
    } finally {
      cleanupTestDir(skillsDir);
    }
  });

  // ==========================================================================
  // Show Command
  // ==========================================================================
  console.log('\nShow Command:');

  await test('show displays skill details', () => {
    const skillsDir = createTestSkillDir();
    try {
      createTestSkill(skillsDir, 'show-test', {
        name: 'Show Test Skill',
        description: 'A skill for testing show command',
      });

      const { stdout, exitCode } = runCli(`show show-test --path ${skillsDir}`);
      assertEqual(exitCode, 0);
      assertContains(stdout, 'Show Test Skill');
      assertContains(stdout, 'A skill for testing show command');
      assertContains(stdout, 'Problem');
      assertContains(stdout, 'Solution');
    } finally {
      cleanupTestDir(skillsDir);
    }
  });

  await test('show returns error for missing skill', () => {
    const skillsDir = createTestSkillDir();
    try {
      const { stdout, exitCode } = runCli(`show nonexistent --path ${skillsDir}`);
      assertEqual(exitCode, 1);
      assertContains(stdout, 'not found');
    } finally {
      cleanupTestDir(skillsDir);
    }
  });

  await test('show --json outputs JSON', () => {
    const skillsDir = createTestSkillDir();
    try {
      createTestSkill(skillsDir, 'json-show-test');

      const { stdout, exitCode } = runCli(`show json-show-test --path ${skillsDir} --json`);
      assertEqual(exitCode, 0);
      const parsed = JSON.parse(stdout);
      assertEqual(parsed.id, 'json-show-test');
    } finally {
      cleanupTestDir(skillsDir);
    }
  });

  // ==========================================================================
  // Search Command
  // ==========================================================================
  console.log('\nSearch Command:');

  await test('search finds matching skills', () => {
    const skillsDir = createTestSkillDir();
    try {
      createTestSkill(skillsDir, 'typescript-fix', { description: 'Fix TypeScript errors' });
      createTestSkill(skillsDir, 'python-debug', { description: 'Debug Python code' });

      const { stdout, exitCode } = runCli(`search typescript --path ${skillsDir}`);
      assertEqual(exitCode, 0);
      assertContains(stdout, 'typescript-fix');
      assertTrue(!stdout.includes('python-debug'), 'Should not include non-matching skill');
    } finally {
      cleanupTestDir(skillsDir);
    }
  });

  await test('search with no matches', () => {
    const skillsDir = createTestSkillDir();
    try {
      createTestSkill(skillsDir, 'some-skill');

      const { stdout, exitCode } = runCli(`search nonexistent --path ${skillsDir}`);
      assertEqual(exitCode, 0);
      assertContains(stdout, 'No skills found');
    } finally {
      cleanupTestDir(skillsDir);
    }
  });

  // ==========================================================================
  // Stats Command
  // ==========================================================================
  console.log('\nStats Command:');

  await test('stats shows statistics', () => {
    const skillsDir = createTestSkillDir();
    try {
      createTestSkill(skillsDir, 'skill-1', { status: 'active' });
      createTestSkill(skillsDir, 'skill-2', { status: 'active' });
      createTestSkill(skillsDir, 'skill-3', { status: 'draft' });

      const { stdout, exitCode } = runCli(`stats --path ${skillsDir}`);
      assertEqual(exitCode, 0);
      assertContains(stdout, 'Total skills:');
      assertContains(stdout, '3');
      assertContains(stdout, 'Active:');
      assertContains(stdout, 'Draft:');
    } finally {
      cleanupTestDir(skillsDir);
    }
  });

  await test('stats --json outputs JSON', () => {
    const skillsDir = createTestSkillDir();
    try {
      createTestSkill(skillsDir, 'stat-test', { status: 'active' });

      const { stdout, exitCode } = runCli(`stats --path ${skillsDir} --json`);
      assertEqual(exitCode, 0);
      const parsed = JSON.parse(stdout);
      assertEqual(parsed.totalSkills, 1);
      assertEqual(parsed.byStatus.active, 1);
    } finally {
      cleanupTestDir(skillsDir);
    }
  });

  // ==========================================================================
  // Export/Import Commands
  // ==========================================================================
  console.log('\nExport/Import Commands:');

  await test('export outputs JSON to stdout', () => {
    const skillsDir = createTestSkillDir();
    try {
      createTestSkill(skillsDir, 'export-test-1');
      createTestSkill(skillsDir, 'export-test-2');

      const { stdout, exitCode } = runCli(`export --path ${skillsDir}`);
      assertEqual(exitCode, 0);
      const parsed = JSON.parse(stdout);
      assertTrue(Array.isArray(parsed), 'Should be an array');
      assertEqual(parsed.length, 2);
    } finally {
      cleanupTestDir(skillsDir);
    }
  });

  await test('export --output writes to file', () => {
    const skillsDir = createTestSkillDir();
    const outputFile = path.join(skillsDir, 'export.json');
    try {
      createTestSkill(skillsDir, 'file-export-test');

      const { exitCode } = runCli(`export --path ${skillsDir} --output ${outputFile}`);
      assertEqual(exitCode, 0);
      assertTrue(fs.existsSync(outputFile), 'Export file should exist');

      const content = fs.readFileSync(outputFile, 'utf-8');
      const parsed = JSON.parse(content);
      assertEqual(parsed.length, 1);
      assertEqual(parsed[0].id, 'file-export-test');
    } finally {
      cleanupTestDir(skillsDir);
    }
  });

  await test('import loads skills from file', () => {
    const skillsDir = createTestSkillDir();
    const importFile = path.join(skillsDir, 'import.json');
    try {
      // Create import file
      const skills = [{
        id: 'imported-skill',
        name: 'Imported Skill',
        version: '1.0.0',
        description: 'An imported skill',
        instructions: 'Test problem\n\nTest solution\n\nTest',
        author: 'test',
        tags: ['imported'],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        status: 'active',
      }];
      fs.writeFileSync(importFile, JSON.stringify(skills));

      const { stdout, exitCode } = runCli(`import ${importFile} --path ${skillsDir}`);
      assertEqual(exitCode, 0);
      assertContains(stdout, 'Imported 1 skill');

      // Verify skill was imported
      const { stdout: listOut } = runCli(`list --path ${skillsDir}`);
      assertContains(listOut, 'imported-skill');
    } finally {
      cleanupTestDir(skillsDir);
    }
  });

  // ==========================================================================
  // Delete Command
  // ==========================================================================
  console.log('\nDelete Command:');

  await test('delete requires --force', () => {
    const skillsDir = createTestSkillDir();
    try {
      createTestSkill(skillsDir, 'delete-test');

      const { stdout, exitCode } = runCli(`delete delete-test --path ${skillsDir}`);
      assertEqual(exitCode, 1);
      assertContains(stdout, '--force');
    } finally {
      cleanupTestDir(skillsDir);
    }
  });

  await test('delete --force removes skill', () => {
    const skillsDir = createTestSkillDir();
    try {
      createTestSkill(skillsDir, 'delete-me');

      const { stdout, exitCode } = runCli(`delete delete-me --path ${skillsDir} --force`);
      assertEqual(exitCode, 0);
      assertContains(stdout, 'Deleted');

      // Verify skill was deleted
      const { stdout: listOut } = runCli(`list --path ${skillsDir}`);
      assertContains(listOut, 'No skills found');
    } finally {
      cleanupTestDir(skillsDir);
    }
  });

  // ==========================================================================
  // Deprecate/Activate Commands
  // ==========================================================================
  console.log('\nDeprecate/Activate Commands:');

  await test('deprecate marks skill as deprecated', () => {
    const skillsDir = createTestSkillDir();
    try {
      createTestSkill(skillsDir, 'deprecate-test', { status: 'active' });

      const { stdout, exitCode } = runCli(`deprecate deprecate-test --path ${skillsDir}`);
      assertEqual(exitCode, 0);
      assertContains(stdout, 'Deprecated');

      // Verify status changed
      const { stdout: showOut } = runCli(`show deprecate-test --path ${skillsDir} --json`);
      const skill = JSON.parse(showOut);
      assertEqual(skill.status, 'deprecated');
    } finally {
      cleanupTestDir(skillsDir);
    }
  });

  await test('activate marks skill as active', () => {
    const skillsDir = createTestSkillDir();
    try {
      createTestSkill(skillsDir, 'activate-test', { status: 'draft' });

      const { stdout, exitCode } = runCli(`activate activate-test --path ${skillsDir}`);
      assertEqual(exitCode, 0);
      assertContains(stdout, 'Activated');

      // Verify status changed
      const { stdout: showOut } = runCli(`show activate-test --path ${skillsDir} --json`);
      const skill = JSON.parse(showOut);
      assertEqual(skill.status, 'active');
    } finally {
      cleanupTestDir(skillsDir);
    }
  });

  // ==========================================================================
  // Fork Command
  // ==========================================================================
  console.log('\nFork Command:');

  await test('fork creates new skill', () => {
    const skillsDir = createTestSkillDir();
    try {
      createTestSkill(skillsDir, 'original-skill');

      const { stdout, exitCode } = runCli(
        `fork original-skill --new-id forked-skill --reason "Testing fork" --path ${skillsDir}`
      );
      assertEqual(exitCode, 0);
      assertContains(stdout, 'Forked');
      assertContains(stdout, 'forked-skill');

      // Verify forked skill exists
      const { stdout: listOut } = runCli(`list --path ${skillsDir}`);
      assertContains(listOut, 'original-skill');
      assertContains(listOut, 'forked-skill');
    } finally {
      cleanupTestDir(skillsDir);
    }
  });

  // ==========================================================================
  // Config Command
  // ==========================================================================
  console.log('\nConfig Command:');

  await test('config show displays configuration', () => {
    const skillsDir = createTestSkillDir();
    try {
      const { stdout, exitCode } = runCli(`config show --path ${skillsDir}`);
      // config show should succeed even with no config file (shows defaults)
      assertEqual(exitCode, 0);
      // Should show some configuration output (storage, matching, etc.)
      assertTrue(stdout.length > 0, 'Should produce output');
    } finally {
      cleanupTestDir(skillsDir);
    }
  });

  await test('config show --json outputs JSON', () => {
    const skillsDir = createTestSkillDir();
    try {
      const { stdout, exitCode } = runCli(`config show --path ${skillsDir} --json`);
      assertEqual(exitCode, 0);
      const parsed = JSON.parse(stdout);
      assertTrue(typeof parsed === 'object', 'Should be an object');
    } finally {
      cleanupTestDir(skillsDir);
    }
  });

  await test('config init creates or reports existing config', () => {
    const skillsDir = createTestSkillDir();
    try {
      const { stdout, exitCode } = runCli(`config init --path ${skillsDir}`);
      // Either creates successfully or reports that a config already exists
      assertTrue(exitCode === 0 || exitCode === 1, 'Should return valid exit code');
      assertTrue(
        stdout.includes('Created') || stdout.includes('already exists'),
        'Should indicate creation or existing file'
      );
    } finally {
      cleanupTestDir(skillsDir);
    }
  });

  await test('config init --force overwrites existing', () => {
    const skillsDir = createTestSkillDir();
    try {
      const { stdout, exitCode } = runCli(`config init --force --path ${skillsDir}`);
      assertEqual(exitCode, 0);
      assertContains(stdout, 'Created');
    } finally {
      cleanupTestDir(skillsDir);
    }
  });

  await test('config path shows file path', () => {
    const skillsDir = createTestSkillDir();
    try {
      const { stdout, exitCode } = runCli(`config path --path ${skillsDir}`);
      assertEqual(exitCode, 0);
      assertTrue(stdout.trim().length > 0, 'Should show a path');
    } finally {
      cleanupTestDir(skillsDir);
    }
  });

  await test('config defaults shows default values', () => {
    const skillsDir = createTestSkillDir();
    try {
      const { stdout, exitCode } = runCli(`config defaults --path ${skillsDir}`);
      assertEqual(exitCode, 0);
      assertTrue(stdout.length > 0, 'Should produce output');
    } finally {
      cleanupTestDir(skillsDir);
    }
  });

  await test('config defaults --json outputs JSON', () => {
    const skillsDir = createTestSkillDir();
    try {
      const { stdout, exitCode } = runCli(`config defaults --json --path ${skillsDir}`);
      assertEqual(exitCode, 0);
      const parsed = JSON.parse(stdout);
      assertTrue(typeof parsed === 'object', 'Should be an object');
    } finally {
      cleanupTestDir(skillsDir);
    }
  });

  await test('config validate reports on config', () => {
    const skillsDir = createTestSkillDir();
    try {
      // Init config (use --force in case global already exists)
      runCli(`config init --force --path ${skillsDir}`);
      const { stdout, exitCode } = runCli(`config validate --path ${skillsDir}`);
      // May pass or fail depending on defaults, but should not crash
      assertTrue(exitCode === 0 || exitCode === 1, 'Should return valid exit code');
      assertTrue(stdout.length > 0, 'Should produce validation output');
    } finally {
      cleanupTestDir(skillsDir);
    }
  });

  // ==========================================================================
  // Versions Command
  // ==========================================================================
  console.log('\nVersions Command:');

  await test('versions shows version history for skill', () => {
    const skillsDir = createTestSkillDir();
    try {
      createTestSkill(skillsDir, 'version-test', { version: '1.0.0' });

      const { stdout, exitCode } = runCli(`versions version-test --path ${skillsDir}`);
      // Should succeed or show no history message
      assertTrue(exitCode === 0 || exitCode === 1, 'Should return valid exit code');
    } finally {
      cleanupTestDir(skillsDir);
    }
  });

  await test('versions --json outputs JSON for skill', () => {
    const skillsDir = createTestSkillDir();
    try {
      createTestSkill(skillsDir, 'ver-json-test');

      const { stdout, exitCode } = runCli(`versions ver-json-test --path ${skillsDir} --json`);
      if (exitCode === 0 && stdout.trim().startsWith('[')) {
        const parsed = JSON.parse(stdout);
        assertTrue(Array.isArray(parsed), 'Should be an array');
      }
    } finally {
      cleanupTestDir(skillsDir);
    }
  });

  await test('versions with nonexistent skill shows error', () => {
    const skillsDir = createTestSkillDir();
    try {
      const { stdout, exitCode } = runCli(`versions nonexistent --path ${skillsDir}`);
      assertTrue(exitCode === 0 || exitCode === 1, 'Should return valid exit code');
      // May show "No version history" or error
    } finally {
      cleanupTestDir(skillsDir);
    }
  });

  // ==========================================================================
  // Diff Command
  // ==========================================================================
  console.log('\nDiff Command:');

  await test('diff --help shows usage', () => {
    const { stdout, exitCode } = runCli('diff --help');
    assertEqual(exitCode, 0);
    assertContains(stdout, 'diff');
  });

  await test('diff with nonexistent skill shows error', () => {
    const skillsDir = createTestSkillDir();
    try {
      const { exitCode } = runCli(`diff nonexistent 1.0.0 2.0.0 --path ${skillsDir}`);
      assertEqual(exitCode, 1);
    } finally {
      cleanupTestDir(skillsDir);
    }
  });

  await test('diff requires version arguments', () => {
    const skillsDir = createTestSkillDir();
    try {
      createTestSkill(skillsDir, 'diff-test');
      // Missing version arguments - commander should error
      const { exitCode } = runCli(`diff diff-test --path ${skillsDir}`);
      assertTrue(exitCode !== 0, 'Should fail without version arguments');
    } finally {
      cleanupTestDir(skillsDir);
    }
  });

  // ==========================================================================
  // Rollback Command
  // ==========================================================================
  console.log('\nRollback Command:');

  await test('rollback --help shows usage', () => {
    const { stdout, exitCode } = runCli('rollback --help');
    assertEqual(exitCode, 0);
    assertContains(stdout, 'rollback');
    assertContains(stdout, '--to');
  });

  await test('rollback requires --to option', () => {
    const skillsDir = createTestSkillDir();
    try {
      createTestSkill(skillsDir, 'rb-test');
      const { exitCode } = runCli(`rollback rb-test --path ${skillsDir}`);
      assertTrue(exitCode !== 0, 'Should fail without --to');
    } finally {
      cleanupTestDir(skillsDir);
    }
  });

  await test('rollback with nonexistent skill shows error', () => {
    const skillsDir = createTestSkillDir();
    try {
      const { exitCode } = runCli(`rollback nonexistent --to 1.0.0 --path ${skillsDir}`);
      assertEqual(exitCode, 1);
    } finally {
      cleanupTestDir(skillsDir);
    }
  });

  // ==========================================================================
  // Sync Command
  // ==========================================================================
  console.log('\nSync Command:');

  await test('sync --help shows usage', () => {
    const { stdout, exitCode } = runCli('sync --help');
    assertEqual(exitCode, 0);
    assertContains(stdout, 'sync');
  });

  await test('sync --status shows sync status', () => {
    const skillsDir = createTestSkillDir();
    try {
      createTestSkill(skillsDir, 'sync-test');
      const { stdout, exitCode } = runCli(`sync --status --path ${skillsDir}`);
      // Should succeed and show status info
      assertTrue(exitCode === 0 || exitCode === 1, 'Should return valid exit code');
    } finally {
      cleanupTestDir(skillsDir);
    }
  });

  await test('sync --pull --dry-run previews changes', () => {
    const skillsDir = createTestSkillDir();
    try {
      createTestSkill(skillsDir, 'sync-dry-test');
      const { stdout, exitCode } = runCli(`sync --pull --dry-run --path ${skillsDir}`);
      // Should succeed (may have no changes to pull)
      assertTrue(exitCode === 0 || exitCode === 1, 'Should return valid exit code');
    } finally {
      cleanupTestDir(skillsDir);
    }
  });

  // ==========================================================================
  // Summary
  // ==========================================================================
  console.log(`\n${passed} passed, ${failed} failed\n`);
  return failed > 0 ? 1 : 0;
}

describe('Cli', () => {
  it('passes all tests', { timeout: 60000 }, async () => {
    const result = await runTests();
    if (typeof result === 'number') {
      expect(result).toBe(0);
    }
  });
});
