import { describe, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';

vi.mock('pg', () => {
  throw new Error('pg is unavailable in this test');
});

describe('optional PostgreSQL support', () => {
  it('does not install PostgreSQL packages for SQLite consumers', async () => {
    const packageJson = JSON.parse(
      await readFile(new URL('../package.json', import.meta.url), 'utf8')
    );

    expect(packageJson.dependencies).not.toHaveProperty('pg');
    expect(packageJson.dependencies).not.toHaveProperty('pgvector');
    expect(packageJson.peerDependencies?.pg).toBeDefined();
    expect(packageJson.peerDependenciesMeta?.pg?.optional).toBe(true);
  });

  it('loads SQLite support when pg is not installed', async () => {
    const { createDatabase, SQLiteAdapter } = await import('../src/index.js');

    const database = createDatabase({
      type: 'sqlite',
      path: ':memory:',
    });

    expect(database).toBeInstanceOf(SQLiteAdapter);
  });

  it('explains how to enable PostgreSQL when pg is not installed', async () => {
    const { createDatabase } = await import('../src/index.js');
    const database = createDatabase({
      type: 'postgresql',
      path: '',
      postgres: {
        host: 'localhost',
        port: 5432,
        database: 'skill_tree',
        user: 'skill_tree',
        password: 'secret',
      },
    });

    await expect(database.connect()).rejects.toThrow(
      'PostgreSQL support requires the optional "pg" package. Install it with "npm install pg".'
    );
  });
});
