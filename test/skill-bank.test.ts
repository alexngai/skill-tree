import { describe, it, expect } from 'vitest';
/**
 * Tests for SkillBank orchestrator
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import { suite, test, assertEqual, assertTrue, assertFalse, assertNotNull, assertArrayLength, assertGreaterThan, printSummary } from './utils.js';
import { SkillBank, createSkillBank } from '../src/skill-bank.js';
import type { Skill, SkillTreeEvent, LLMProvider } from '../src/types.js';

// Test data directory
const TEST_DIR = path.join(process.cwd(), '.test-skillbank');

// Sample session data
const sampleSession = `{"type":"user","message":{"role":"user","content":"Fix the import error in my TypeScript code"}}
{"type":"assistant","message":{"role":"assistant","content":"I'll help you fix that import error."}}
{"type":"assistant","message":{"role":"assistant","content":[{"type":"tool_use","id":"call_1","name":"Read","input":{"file_path":"src/index.ts"}}]}}
{"type":"result","toolUseId":"call_1","toolName":"Read","result":"import { helper } from './utils'"}
{"type":"assistant","message":{"role":"assistant","content":[{"type":"tool_use","id":"call_2","name":"Edit","input":{"file_path":"src/index.ts","old_string":"./utils","new_string":"./utils.js"}}]}}
{"type":"result","toolUseId":"call_2","toolName":"Edit","result":"File edited successfully"}
{"type":"assistant","message":{"role":"assistant","content":"Fixed! Added .js extension to the import."}}`;

// Helper to create a skill
function createSkill(overrides?: Partial<Skill>): Skill {
  return {
    id: 'test-skill',
    name: 'Test Skill',
    version: '1.0.0',
    description: 'A test skill',
    problem: 'Test problem',
    triggerConditions: [{ type: 'error', value: 'test error' }],
    solution: 'Test solution',
    verification: 'Test verification',
    examples: [],
    author: 'test',
    tags: ['test'],
    createdAt: new Date(),
    updatedAt: new Date(),
    status: 'active',
    metrics: { usageCount: 0, successRate: 0, feedbackScores: [] },
    ...overrides,
  };
}

async function cleanup() {
  try {
    await fs.rm(TEST_DIR, { recursive: true });
  } catch {
    // Ignore
  }
}

async function runTests() {
  // ==========================================================================
  // Initialization Tests
  // ==========================================================================

  suite('SkillBank - Initialization:');

  await test('creates with default memory storage', async () => {
    const bank = createSkillBank();
    await bank.initialize();
    // Should not throw
    assertTrue(true);
  });

  await test('creates with filesystem storage', async () => {
    await cleanup();
    const bank = createSkillBank({
      storage: { type: 'filesystem', basePath: TEST_DIR },
    });
    await bank.initialize();

    const exists = await fs.access(TEST_DIR).then(() => true).catch(() => false);
    assertTrue(exists);
    await cleanup();
  });

  await test('throws if not initialized', async () => {
    const bank = createSkillBank();
    let threw = false;
    try {
      await bank.getSkill('test');
    } catch {
      threw = true;
    }
    assertTrue(threw);
  });

  // ==========================================================================
  // Session Parsing Tests
  // ==========================================================================

  suite('SkillBank - Session Parsing:');

  await test('parses Claude Code session', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    const trajectory = await bank.parseSession(sampleSession);

    assertNotNull(trajectory.sessionId);
    assertTrue(trajectory.turns.length > 0);
    assertEqual(trajectory.metadata.agentType, 'claude-code');
  });

  await test('parses with explicit adapter name', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    const trajectory = await bank.parseSession(sampleSession, 'claude-code');
    assertNotNull(trajectory);
  });

  await test('throws for unknown adapter', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    let threw = false;
    try {
      await bank.parseSession(sampleSession, 'unknown-adapter');
    } catch {
      threw = true;
    }
    assertTrue(threw);
  });

  await test('parseSessions returns array', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    const trajectories = await bank.parseSessions(sampleSession);
    assertArrayLength(trajectories, 1);
  });

  // ==========================================================================
  // Skill Extraction Tests
  // ==========================================================================

  suite('SkillBank - Extraction:');

  await test('extracts skill manually', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    const trajectory = await bank.parseSession(sampleSession);
    const result = await bank.extractManual(trajectory, {
      suggestedName: 'import-fix',
      skipValidation: true,
    });

    assertTrue(result.success);
    assertNotNull(result.skill);
    assertEqual(result.skill!.name, 'import-fix');
  });

  await test('saves extracted skill automatically', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    const trajectory = await bank.parseSession(sampleSession);
    await bank.extractManual(trajectory, {
      suggestedName: 'saved-skill',
      skipValidation: true,
    });

    const skill = await bank.getSkill('saved-skill');
    assertNotNull(skill);
  });

  await test('extractFromSession convenience method', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    const results = await bank.extractFromSession(sampleSession, {
      mode: 'manual',
      suggestedName: 'convenience-skill',
      skipValidation: true,
    });

    assertArrayLength(results, 1);
    assertTrue(results[0].success);
  });

  await test('automatic extraction requires LLM provider', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    const trajectory = await bank.parseSession(sampleSession);
    const results = await bank.extractAutomatic(trajectory);

    assertArrayLength(results, 1);
    assertFalse(results[0].success);
    assertTrue(results[0].failureReason!.includes('LLM'));
  });

  await test('automatic extraction with mock LLM', async () => {
    const mockLLM: LLMProvider = {
      name: 'mock',
      async complete() { return ''; },
      async completeStructured<T>() {
        return {
          candidates: [{
            name: 'auto-skill',
            description: 'Auto extracted',
            problem: 'Problem',
            solution: 'Solution',
            triggerConditions: [],
            verification: 'Verify',
            turnRange: [0, 3],
            confidence: 0.9,
            reasoning: 'High confidence',
          }],
        } as T;
      },
    };

    const bank = createSkillBank({ llmProvider: mockLLM });
    await bank.initialize();

    const trajectory = await bank.parseSession(sampleSession);
    const results = await bank.extractAutomatic(trajectory, { skipValidation: true });

    assertTrue(results.length > 0);
    assertTrue(results[0].success);
  });

  // ==========================================================================
  // Skill CRUD Tests
  // ==========================================================================

  suite('SkillBank - CRUD:');

  await test('saves and retrieves skill', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    const skill = createSkill({ id: 'crud-test', name: 'CRUD Test' });
    await bank.saveSkill(skill);

    const retrieved = await bank.getSkill('crud-test');
    assertNotNull(retrieved);
    assertEqual(retrieved!.name, 'CRUD Test');
  });

  await test('lists all skills', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    await bank.saveSkill(createSkill({ id: 'skill-1' }));
    await bank.saveSkill(createSkill({ id: 'skill-2' }));
    await bank.saveSkill(createSkill({ id: 'skill-3' }));

    const skills = await bank.listSkills();
    assertArrayLength(skills, 3);
  });

  await test('lists with filter', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    await bank.saveSkill(createSkill({ id: 'active-1', status: 'active' }));
    await bank.saveSkill(createSkill({ id: 'draft-1', status: 'draft' }));

    const active = await bank.listSkills({ status: ['active'] });
    assertArrayLength(active, 1);
  });

  await test('searches skills', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    await bank.saveSkill(createSkill({
      id: 'ts-skill',
      name: 'TypeScript Skill',
      description: 'Helps with TypeScript',
    }));
    await bank.saveSkill(createSkill({
      id: 'py-skill',
      name: 'Python Skill',
    }));

    const results = await bank.searchSkills('typescript');
    assertArrayLength(results, 1);
  });

  await test('deletes skill', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    await bank.saveSkill(createSkill({ id: 'to-delete' }));
    const deleted = await bank.deleteSkill('to-delete');

    assertTrue(deleted);
    const skill = await bank.getSkill('to-delete');
    assertEqual(skill, null);
  });

  await test('deprecates skill', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    await bank.saveSkill(createSkill({ id: 'to-deprecate', status: 'active' }));
    const deprecated = await bank.deprecateSkill('to-deprecate');

    assertEqual(deprecated.status, 'deprecated');

    const retrieved = await bank.getSkill('to-deprecate');
    assertEqual(retrieved!.status, 'deprecated');
  });

  // ==========================================================================
  // Version Management Tests
  // ==========================================================================

  suite('SkillBank - Versioning:');

  await test('creates new version', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    await bank.saveSkill(createSkill({ version: '1.0.0' }));

    const updated = await bank.createVersion('test-skill', {
      solution: 'Updated solution',
    }, { bumpType: 'minor' });

    assertEqual(updated.version, '1.1.0');
    assertEqual(updated.parentVersion, '1.0.0');
  });

  await test('gets version history', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    await bank.saveSkill(createSkill({ version: '1.0.0' }));
    await bank.createVersion('test-skill', {}, { bumpType: 'patch' });
    await bank.createVersion('test-skill', {}, { bumpType: 'minor' });

    const history = await bank.getVersionHistory('test-skill');
    assertArrayLength(history, 3);
  });

  await test('forks skill', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    await bank.saveSkill(createSkill({ id: 'original', name: 'Original' }));

    const forked = await bank.forkSkill('original', {
      newId: 'forked',
      newName: 'Forked Skill',
      reason: 'Testing fork',
    });

    assertEqual(forked.id, 'forked');
    assertEqual(forked.name, 'Forked Skill');
    assertTrue(forked.derivedFrom!.includes('original'));
  });

  await test('rolls back skill', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    await bank.saveSkill(createSkill({ version: '1.0.0', solution: 'V1' }));
    await bank.createVersion('test-skill', { solution: 'V2' }, { bumpType: 'major' });

    const rolledBack = await bank.rollbackSkill('test-skill', '1.0.0');

    assertEqual(rolledBack.solution, 'V1');
    assertEqual(rolledBack.version, '2.0.1');
  });

  await test('compares versions', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    await bank.saveSkill(createSkill({ version: '1.0.0', solution: 'Old' }));
    await bank.createVersion('test-skill', { solution: 'New' }, { bumpType: 'major' });

    const diff = await bank.compareVersions('test-skill', '1.0.0', '2.0.0');

    assertEqual(diff.versionA, '1.0.0');
    assertEqual(diff.versionB, '2.0.0');
    assertTrue(diff.changes.modified.length > 0);
  });

  // ==========================================================================
  // Event System Tests
  // ==========================================================================

  suite('SkillBank - Events:');

  await test('emits skill:created on save', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    const events: SkillTreeEvent[] = [];
    bank.on((event) => events.push(event));

    await bank.saveSkill(createSkill({ id: 'new-skill' }));

    const createEvent = events.find(e => e.type === 'skill:created');
    assertNotNull(createEvent);
  });

  await test('emits skill:updated on version create', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    const events: SkillTreeEvent[] = [];
    bank.on((event) => events.push(event));

    await bank.saveSkill(createSkill({ version: '1.0.0' }));
    await bank.createVersion('test-skill', {}, { bumpType: 'patch' });

    const updateEvent = events.find(e => e.type === 'skill:updated');
    assertNotNull(updateEvent);
  });

  await test('emits skill:deprecated', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    const events: SkillTreeEvent[] = [];
    bank.on((event) => events.push(event));

    await bank.saveSkill(createSkill());
    await bank.deprecateSkill('test-skill');

    const deprecateEvent = events.find(e => e.type === 'skill:deprecated');
    assertNotNull(deprecateEvent);
  });

  await test('emits extraction events', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    const events: SkillTreeEvent[] = [];
    bank.on((event) => events.push(event));

    const trajectory = await bank.parseSession(sampleSession);
    await bank.extractManual(trajectory, { skipValidation: true });

    const startEvent = events.find(e => e.type === 'extraction:started');
    const completeEvent = events.find(e => e.type === 'extraction:completed');

    assertNotNull(startEvent);
    assertNotNull(completeEvent);
  });

  await test('unsubscribes from events', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    let eventCount = 0;
    const unsubscribe = bank.on(() => eventCount++);

    await bank.saveSkill(createSkill({ id: 'skill-1' }));
    assertEqual(eventCount, 1);

    unsubscribe();

    await bank.saveSkill(createSkill({ id: 'skill-2' }));
    assertEqual(eventCount, 1); // No new events
  });

  // ==========================================================================
  // Statistics Tests
  // ==========================================================================

  suite('SkillBank - Statistics:');

  await test('gets stats', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    await bank.saveSkill(createSkill({ id: 's1', status: 'active', tags: ['ts'] }));
    await bank.saveSkill(createSkill({ id: 's2', status: 'active', tags: ['ts', 'js'] }));
    await bank.saveSkill(createSkill({ id: 's3', status: 'draft', tags: ['js'] }));

    const stats = await bank.getStats();

    assertEqual(stats.totalSkills, 3);
    assertEqual(stats.byStatus.active, 2);
    assertEqual(stats.byStatus.draft, 1);
    assertEqual(stats.byTag.ts, 2);
    assertEqual(stats.byTag.js, 2);
  });

  // ==========================================================================
  // Import/Export Tests
  // ==========================================================================

  suite('SkillBank - Import/Export:');

  await test('exports all skills', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    await bank.saveSkill(createSkill({ id: 'skill-1' }));
    await bank.saveSkill(createSkill({ id: 'skill-2' }));

    const exported = await bank.exportAll();
    assertArrayLength(exported, 2);
  });

  await test('imports skills', async () => {
    const bank = createSkillBank();
    await bank.initialize();

    const skills = [
      createSkill({ id: 'import-1' }),
      createSkill({ id: 'import-2' }),
      createSkill({ id: 'import-3' }),
    ];

    const result = await bank.importSkills(skills);

    assertEqual(result.imported, 3);
    assertEqual(result.failed, 0);

    const all = await bank.listSkills();
    assertArrayLength(all, 3);
  });

  // Cleanup
  await cleanup();

  return printSummary();
}

describe('Skill Bank', () => {
  it('passes all tests', { timeout: 60000 }, async () => {
    const failed = await runTests();
    expect(failed).toBe(0);
  });
});
