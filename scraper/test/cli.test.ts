/**
 * Tests for CLI commands
 *
 * Note: These are integration tests that test CLI behavior
 * without actually making external API calls
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { execSync, spawn } from 'child_process';
import { rm, mkdir, writeFile } from 'fs/promises';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { SQLiteAdapter } from '../src/database/sqlite.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const tempDir = join(__dirname, '.temp-cli');
const testDbPath = join(tempDir, 'test.db');

// Helper to run CLI commands
function runCli(args: string[], env: Record<string, string> = {}): Promise<{ stdout: string; stderr: string; code: number }> {
  return new Promise((resolve) => {
    const cliPath = join(__dirname, '..', 'dist', 'cli.js');
    const proc = spawn('node', [cliPath, ...args], {
      env: {
        ...process.env,
        SKILLINDEXER_DB_PATH: testDbPath,
        GITHUB_TOKEN: 'test-token',
        ANTHROPIC_API_KEY: 'test-key',
        ...env,
      },
      cwd: tempDir,
    });

    let stdout = '';
    let stderr = '';

    proc.stdout.on('data', (data) => {
      stdout += data.toString();
    });

    proc.stderr.on('data', (data) => {
      stderr += data.toString();
    });

    proc.on('close', (code) => {
      resolve({ stdout, stderr, code: code ?? 1 });
    });
  });
}

describe('CLI Commands', () => {
  let db: SQLiteAdapter;

  beforeEach(async () => {
    await mkdir(tempDir, { recursive: true });
    db = new SQLiteAdapter(testDbPath);
    await db.connect();
    await db.migrate();
  });

  afterEach(async () => {
    await db.disconnect();
    await rm(tempDir, { recursive: true, force: true });
  });

  describe('stats command', () => {
    it('should show empty statistics', async () => {
      const { stdout, code } = await runCli(['stats']);

      expect(code).toBe(0);
      expect(stdout).toContain('Skills Indexer Statistics');
      expect(stdout).toContain('Total Skills:');
      expect(stdout).toContain('0');
    });

    it('should show statistics with skills', async () => {
      // Insert test skills
      await db.insertSkill({
        id: 'test-1',
        slug: 'test-skill-1',
        name: 'Test Skill 1',
        sourceRepo: 'test/repo',
        sourcePath: 'skills/test/SKILL.md',
        sourceUrl: 'https://github.com/test/repo',
        author: 'testauthor',
        description: 'A test skill',
        content: '# Test\n\nContent here',
        version: '1.0.0',
        status: 'raw',
        scrapedAt: new Date(),
        updatedAt: new Date(),
      });

      const { stdout, code } = await runCli(['stats']);

      expect(code).toBe(0);
      expect(stdout).toContain('1');
    });
  });

  describe('list command', () => {
    beforeEach(async () => {
      // Insert test skills
      await db.insertSkill({
        id: 'test-1',
        slug: 'test-skill-1',
        name: 'Test Skill 1',
        sourceRepo: 'test/repo',
        sourcePath: 'skills/test/SKILL.md',
        sourceUrl: 'https://github.com/test/repo',
        author: 'alice',
        description: 'A test skill for testing',
        content: '# Test\n\nContent here',
        version: '1.0.0',
        status: 'raw',
        scrapedAt: new Date(),
        updatedAt: new Date(),
      });

      await db.insertSkill({
        id: 'test-2',
        slug: 'test-skill-2',
        name: 'Test Skill 2',
        sourceRepo: 'test/repo',
        sourcePath: 'skills/test2/SKILL.md',
        sourceUrl: 'https://github.com/test/repo',
        author: 'bob',
        description: 'Another test skill',
        content: '# Test 2\n\nMore content',
        version: '1.0.0',
        status: 'indexed',
        scrapedAt: new Date(),
        updatedAt: new Date(),
      });
    });

    it('should list all skills', async () => {
      const { stdout, code } = await runCli(['list']);

      expect(code).toBe(0);
      expect(stdout).toContain('Test Skill 1');
      expect(stdout).toContain('Test Skill 2');
      expect(stdout).toContain('2 skill(s)');
    });

    it('should filter by status', async () => {
      const { stdout, code } = await runCli(['list', '-s', 'raw']);

      expect(code).toBe(0);
      expect(stdout).toContain('Test Skill 1');
      expect(stdout).not.toContain('Test Skill 2');
    });

    it('should filter by author', async () => {
      const { stdout, code } = await runCli(['list', '-a', 'alice']);

      expect(code).toBe(0);
      expect(stdout).toContain('Test Skill 1');
      expect(stdout).not.toContain('Test Skill 2');
    });

    it('should limit results', async () => {
      const { stdout, code } = await runCli(['list', '-l', '1']);

      expect(code).toBe(0);
      expect(stdout).toContain('1 skill(s)');
    });
  });

  describe('show command', () => {
    beforeEach(async () => {
      await db.insertSkill({
        id: 'test-1',
        slug: 'test-skill-1',
        name: 'Test Skill 1',
        sourceRepo: 'test/repo',
        sourcePath: 'skills/test/SKILL.md',
        sourceUrl: 'https://github.com/test/repo',
        author: 'testauthor',
        description: 'A detailed test skill',
        content: '# Test Skill\n\nThis is the content of the test skill.',
        version: '1.0.0',
        status: 'raw',
        scrapedAt: new Date(),
        updatedAt: new Date(),
      });
    });

    it('should show skill by id', async () => {
      const { stdout, code } = await runCli(['show', 'test-1']);

      expect(code).toBe(0);
      expect(stdout).toContain('Test Skill 1');
      expect(stdout).toContain('testauthor');
      expect(stdout).toContain('1.0.0');
      expect(stdout).toContain('A detailed test skill');
    });

    it('should show skill by slug', async () => {
      const { stdout, code } = await runCli(['show', 'test-skill-1']);

      expect(code).toBe(0);
      expect(stdout).toContain('Test Skill 1');
    });

    it('should error on non-existent skill', async () => {
      const { stderr, code } = await runCli(['show', 'non-existent']);

      expect(code).toBe(1);
      expect(stderr).toContain('not found');
    });
  });

  describe('find command', () => {
    beforeEach(async () => {
      await db.insertSkill({
        id: 'test-1',
        slug: 'react-testing',
        name: 'React Testing',
        sourceRepo: 'awesome/skills',
        sourcePath: 'skills/react/SKILL.md',
        sourceUrl: 'https://github.com/awesome/skills',
        author: 'alice',
        description: 'Testing React components',
        content: '# React Testing',
        version: '1.0.0',
        status: 'indexed',
        scrapedAt: new Date(),
        updatedAt: new Date(),
      });

      await db.insertSkill({
        id: 'test-2',
        slug: 'python-testing',
        name: 'Python Testing',
        sourceRepo: 'other/repo',
        sourcePath: 'skills/python/SKILL.md',
        sourceUrl: 'https://github.com/other/repo',
        author: 'bob',
        description: 'Testing Python code',
        content: '# Python Testing',
        version: '1.0.0',
        status: 'raw',
        scrapedAt: new Date(),
        updatedAt: new Date(),
      });
    });

    it('should find skills by author', async () => {
      const { stdout, code } = await runCli(['find', '-a', 'alice']);

      expect(code).toBe(0);
      expect(stdout).toContain('React Testing');
      expect(stdout).not.toContain('Python Testing');
    });

    it('should find skills by repo', async () => {
      const { stdout, code } = await runCli(['find', '-r', 'awesome/skills']);

      expect(code).toBe(0);
      expect(stdout).toContain('React Testing');
      expect(stdout).not.toContain('Python Testing');
    });

    it('should find skills by status', async () => {
      const { stdout, code } = await runCli(['find', '-s', 'indexed']);

      expect(code).toBe(0);
      expect(stdout).toContain('React Testing');
      expect(stdout).not.toContain('Python Testing');
    });

    it('should output JSON when requested', async () => {
      const { stdout, code } = await runCli(['find', '--json']);

      expect(code).toBe(0);
      const data = JSON.parse(stdout);
      expect(Array.isArray(data)).toBe(true);
      expect(data.length).toBe(2);
    });
  });

  describe('search command', () => {
    beforeEach(async () => {
      await db.insertSkill({
        id: 'test-1',
        slug: 'react-testing',
        name: 'React Testing Helper',
        sourceRepo: 'test/repo',
        sourcePath: 'skills/react/SKILL.md',
        sourceUrl: 'https://github.com/test/repo',
        author: 'testauthor',
        description: 'Helps test React components effectively',
        content: '# React Testing\n\nTest your React components.',
        version: '1.0.0',
        status: 'indexed',
        scrapedAt: new Date(),
        updatedAt: new Date(),
      });
    });

    it('should search skills by query', async () => {
      const { stdout, code } = await runCli(['search', 'react']);

      expect(code).toBe(0);
      expect(stdout).toContain('React Testing Helper');
    });

    it('should show no results message', async () => {
      const { stdout, code } = await runCli(['search', 'nonexistent']);

      expect(code).toBe(0);
      expect(stdout).toContain('No skills found');
    });
  });

  describe('help command', () => {
    it('should show help', async () => {
      const { stdout, code } = await runCli(['--help']);

      expect(code).toBe(0);
      expect(stdout).toContain('skillindexer');
      expect(stdout).toContain('scrape');
      expect(stdout).toContain('index');
      expect(stdout).toContain('list');
      expect(stdout).toContain('find');
    });

    it('should show version', async () => {
      const { stdout, code } = await runCli(['--version']);

      expect(code).toBe(0);
      expect(stdout).toMatch(/\d+\.\d+\.\d+/);
    });
  });
});

describe('CLI Error Handling', () => {
  it('should error on invalid command', async () => {
    const tempDir2 = join(__dirname, '.temp-cli-2');
    await mkdir(tempDir2, { recursive: true });

    try {
      const { stderr, code } = await new Promise<{ stdout: string; stderr: string; code: number }>((resolve) => {
        const cliPath = join(__dirname, '..', 'dist', 'cli.js');
        const proc = spawn('node', [cliPath, 'invalidcommand'], {
          env: {
            ...process.env,
            SKILLINDEXER_DB_PATH: join(tempDir2, 'test.db'),
          },
          cwd: tempDir2,
        });

        let stdout = '';
        let stderr = '';

        proc.stdout.on('data', (data) => { stdout += data.toString(); });
        proc.stderr.on('data', (data) => { stderr += data.toString(); });
        proc.on('close', (code) => { resolve({ stdout, stderr, code: code ?? 1 }); });
      });

      expect(code).toBe(1);
      expect(stderr).toContain('unknown command');
    } finally {
      await rm(tempDir2, { recursive: true, force: true });
    }
  });
});
