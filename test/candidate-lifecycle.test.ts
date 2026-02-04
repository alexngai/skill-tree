/**
 * Tests for learning candidate lifecycle management
 */

import { describe, it, beforeEach, afterEach } from 'vitest';
import { SkillBank } from '../src/skill-bank.js';
import { MemoryStorageAdapter } from '../src/storage/base.js';
import type { LearningCandidateRecord, CandidateFilter } from '../src/types.js';

describe('Candidate Lifecycle', () => {
  let skillBank: SkillBank;
  let storage: MemoryStorageAdapter;

  beforeEach(async () => {
    storage = new MemoryStorageAdapter();
    skillBank = new SkillBank({
      storage: { type: 'memory' },
    });
    await skillBank.initialize();
  });

  afterEach(() => {
    storage.clear();
  });

  describe('listCandidates', () => {
    it('returns empty array when no candidates exist', async () => {
      const candidates = await skillBank.listCandidates();
      expect(candidates).toEqual([]);
    });

    it('returns candidates with optional filter', async () => {
      // Create test candidates via storage directly
      const internalStorage = skillBank.getStorage() as MemoryStorageAdapter;

      const candidate1: LearningCandidateRecord = {
        id: 'c1',
        kind: 'strategy',
        name: 'Test Strategy',
        content: { kind: 'strategy', situation: 'test', suggestion: 'do this' },
        confidence: 0.8,
        source: {
          trajectoryId: 't1',
          provider: 'naive',
          extractedAt: new Date(),
          turnRange: [0, 5],
        },
        tags: ['test'],
        createdAt: new Date(),
        updatedAt: new Date(),
        status: 'pending',
      };

      const candidate2: LearningCandidateRecord = {
        id: 'c2',
        kind: 'pattern',
        name: 'Test Pattern',
        content: { kind: 'pattern', pattern: 'foo', description: 'bar', examples: [] },
        confidence: 0.6,
        source: {
          trajectoryId: 't2',
          provider: 'naive',
          extractedAt: new Date(),
          turnRange: [0, 3],
        },
        createdAt: new Date(),
        updatedAt: new Date(),
        status: 'pending',
      };

      await internalStorage.saveCandidate(candidate1);
      await internalStorage.saveCandidate(candidate2);

      // List all
      const all = await skillBank.listCandidates();
      expect(all.length).toBe(2);

      // Filter by kind
      const strategies = await skillBank.listCandidates({ kind: ['strategy'] });
      expect(strategies.length).toBe(1);
      expect(strategies[0].kind).toBe('strategy');

      // Filter by minimum confidence
      const highConfidence = await skillBank.listCandidates({ minConfidence: 0.7 });
      expect(highConfidence.length).toBe(1);
      expect(highConfidence[0].confidence).toBeGreaterThanOrEqual(0.7);
    });
  });

  describe('getCandidate', () => {
    it('returns null for non-existent candidate', async () => {
      const candidate = await skillBank.getCandidate('nonexistent');
      expect(candidate).toBeNull();
    });

    it('returns candidate by ID', async () => {
      const internalStorage = skillBank.getStorage() as MemoryStorageAdapter;

      const candidate: LearningCandidateRecord = {
        id: 'test-candidate',
        kind: 'error-fix',
        name: 'Test Error Fix',
        content: { kind: 'error-fix', errorPattern: 'Error:', fix: 'Fix it' },
        confidence: 0.9,
        source: {
          trajectoryId: 't1',
          provider: 'naive',
          extractedAt: new Date(),
        },
        createdAt: new Date(),
        updatedAt: new Date(),
        status: 'pending',
      };

      await internalStorage.saveCandidate(candidate);

      const retrieved = await skillBank.getCandidate('test-candidate');
      expect(retrieved).not.toBeNull();
      expect(retrieved!.id).toBe('test-candidate');
      expect(retrieved!.kind).toBe('error-fix');
    });
  });

  describe('promoteCandidate', () => {
    it('promotes a pending candidate to a skill', async () => {
      const internalStorage = skillBank.getStorage() as MemoryStorageAdapter;

      const candidate: LearningCandidateRecord = {
        id: 'promote-me',
        kind: 'strategy',
        name: 'Promotable Strategy',
        content: {
          kind: 'skill',
          problem: 'Test problem',
          solution: 'Test solution',
          verification: 'Test verification',
        },
        confidence: 0.85,
        source: {
          trajectoryId: 't1',
          provider: 'naive',
          extractedAt: new Date(),
          turnRange: [0, 10],
        },
        tags: ['test', 'promoted'],
        createdAt: new Date(),
        updatedAt: new Date(),
        status: 'pending',
      };

      await internalStorage.saveCandidate(candidate);

      // Promote the candidate
      const skill = await skillBank.promoteCandidate('promote-me');
      expect(skill).not.toBeNull();
      expect(skill!.name).toBe('Promotable Strategy');
      expect(skill!.tags).toContain('test');

      // Check candidate status was updated
      const updated = await skillBank.getCandidate('promote-me');
      expect(updated!.status).toBe('promoted');
      expect(updated!.promotedToSkillId).toBe(skill!.id);
    });

    it('throws error when promoting non-pending candidate', async () => {
      const internalStorage = skillBank.getStorage() as MemoryStorageAdapter;

      const candidate: LearningCandidateRecord = {
        id: 'already-promoted',
        kind: 'pattern',
        name: 'Already Promoted',
        content: { kind: 'pattern', pattern: 'x', description: 'y', examples: [] },
        confidence: 0.7,
        source: {
          trajectoryId: 't1',
          provider: 'naive',
          extractedAt: new Date(),
        },
        createdAt: new Date(),
        updatedAt: new Date(),
        status: 'promoted',
        promotedToSkillId: 'some-skill',
      };

      await internalStorage.saveCandidate(candidate);

      await expect(skillBank.promoteCandidate('already-promoted')).rejects.toThrow(
        'Cannot promote candidate with status: promoted'
      );
    });

    it('returns null for non-existent candidate', async () => {
      const result = await skillBank.promoteCandidate('nonexistent');
      expect(result).toBeNull();
    });
  });

  describe('rejectCandidate', () => {
    it('rejects a candidate with a reason', async () => {
      const internalStorage = skillBank.getStorage() as MemoryStorageAdapter;

      const candidate: LearningCandidateRecord = {
        id: 'reject-me',
        kind: 'error-fix',
        name: 'Rejectable Candidate',
        content: { kind: 'error-fix', errorPattern: 'Bad', fix: 'Wrong' },
        confidence: 0.3,
        source: {
          trajectoryId: 't1',
          provider: 'naive',
          extractedAt: new Date(),
        },
        createdAt: new Date(),
        updatedAt: new Date(),
        status: 'pending',
      };

      await internalStorage.saveCandidate(candidate);

      const result = await skillBank.rejectCandidate('reject-me', 'Low quality extraction');
      expect(result).toBe(true);

      const updated = await skillBank.getCandidate('reject-me');
      expect(updated!.status).toBe('rejected');
      expect(updated!.rejectionReason).toBe('Low quality extraction');
    });

    it('returns false for non-existent candidate', async () => {
      const result = await skillBank.rejectCandidate('nonexistent', 'Any reason');
      expect(result).toBe(false);
    });
  });

  describe('deleteCandidate', () => {
    it('deletes a candidate', async () => {
      const internalStorage = skillBank.getStorage() as MemoryStorageAdapter;

      const candidate: LearningCandidateRecord = {
        id: 'delete-me',
        kind: 'pattern',
        name: 'Deletable',
        content: { kind: 'pattern', pattern: 'x', description: 'y', examples: [] },
        confidence: 0.5,
        source: {
          trajectoryId: 't1',
          provider: 'naive',
          extractedAt: new Date(),
        },
        createdAt: new Date(),
        updatedAt: new Date(),
        status: 'rejected',
        rejectionReason: 'Not useful',
      };

      await internalStorage.saveCandidate(candidate);

      const result = await skillBank.deleteCandidate('delete-me');
      expect(result).toBe(true);

      const retrieved = await skillBank.getCandidate('delete-me');
      expect(retrieved).toBeNull();
    });

    it('returns false for non-existent candidate', async () => {
      const result = await skillBank.deleteCandidate('nonexistent');
      expect(result).toBe(false);
    });
  });
});

describe('Anti-Pattern Persistence', () => {
  let skillBank: SkillBank;
  let storage: MemoryStorageAdapter;

  beforeEach(async () => {
    storage = new MemoryStorageAdapter();
    skillBank = new SkillBank({
      storage: { type: 'memory' },
    });
    await skillBank.initialize();
  });

  it('persists anti-patterns to storage', async () => {
    const internalStorage = skillBank.getStorage() as MemoryStorageAdapter;

    // Add an anti-pattern
    await skillBank.addAntiPattern({
      id: 'ap1',
      candidateId: 'skill1',
      pattern: 'test context',
      reason: 'Does not work in test context',
      discoveredFrom: 'trajectory1',
      createdAt: new Date(),
    });

    // Verify it was persisted
    const stored = await internalStorage.getAntiPatterns('skill1');
    expect(stored.length).toBe(1);
    expect(stored[0].id).toBe('ap1');
    expect(stored[0].pattern).toBe('test context');
    expect(stored[0].description).toBe('Does not work in test context');
  });

  it('accumulates multiple anti-patterns for same skill', async () => {
    const internalStorage = skillBank.getStorage() as MemoryStorageAdapter;

    await skillBank.addAntiPattern({
      id: 'ap1',
      candidateId: 'skill1',
      pattern: 'context 1',
      reason: 'Reason 1',
      discoveredFrom: 't1',
      createdAt: new Date(),
    });

    await skillBank.addAntiPattern({
      id: 'ap2',
      candidateId: 'skill1',
      pattern: 'context 2',
      reason: 'Reason 2',
      discoveredFrom: 't2',
      createdAt: new Date(),
    });

    const stored = await internalStorage.getAntiPatterns('skill1');
    expect(stored.length).toBe(2);
  });
});

describe('Hook Registry Integration', () => {
  it('exposes hook registry for external registration', async () => {
    const skillBank = new SkillBank({
      storage: { type: 'memory' },
    });
    await skillBank.initialize();

    const hookRegistry = skillBank.getHookRegistry();
    expect(hookRegistry).toBeDefined();
    expect(typeof hookRegistry.register).toBe('function');
    expect(typeof hookRegistry.execute).toBe('function');
  });

  it('executes hooks when skills are created', async () => {
    const skillBank = new SkillBank({
      storage: { type: 'memory' },
    });
    await skillBank.initialize();

    const hookRegistry = skillBank.getHookRegistry();

    let hookCalled = false;
    hookRegistry.register({
      name: 'test-skill-created-hook',
      events: ['skill:created'],
      handler: async (context) => {
        hookCalled = true;
        return { continue: true };
      },
    });

    // Add a skill to trigger the hook
    await skillBank.addSkill({
      id: 'test-skill',
      name: 'Test Skill',
      version: '1.0.0',
      description: 'A test skill',
      problem: 'Test problem',
      solution: 'Test solution',
      verification: 'Test verification',
      triggerConditions: [],
      tags: [],
      status: 'active',
      metrics: {
        usageCount: 0,
        successRate: 1.0,
        lastUsed: new Date(),
        averageConfidence: 1.0,
      },
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // Give the async hook time to execute
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(hookCalled).toBe(true);
  });
});

// Helper for expect assertions
function expect(value: unknown) {
  return {
    toBe(expected: unknown) {
      if (value !== expected) {
        throw new Error(`Expected ${value} to be ${expected}`);
      }
    },
    toEqual(expected: unknown) {
      if (JSON.stringify(value) !== JSON.stringify(expected)) {
        throw new Error(`Expected ${JSON.stringify(value)} to equal ${JSON.stringify(expected)}`);
      }
    },
    toBeNull() {
      if (value !== null) {
        throw new Error(`Expected ${value} to be null`);
      }
    },
    not: {
      toBeNull() {
        if (value === null) {
          throw new Error(`Expected value to not be null`);
        }
      },
    },
    toContain(expected: unknown) {
      if (!Array.isArray(value) || !value.includes(expected)) {
        throw new Error(`Expected ${JSON.stringify(value)} to contain ${expected}`);
      }
    },
    toBeDefined() {
      if (value === undefined) {
        throw new Error(`Expected value to be defined`);
      }
    },
    toBeGreaterThanOrEqual(expected: number) {
      if (typeof value !== 'number' || value < expected) {
        throw new Error(`Expected ${value} to be >= ${expected}`);
      }
    },
    rejects: {
      async toThrow(message: string) {
        try {
          await value;
          throw new Error(`Expected promise to reject`);
        } catch (error) {
          if (!(error as Error).message.includes(message)) {
            throw new Error(`Expected error "${(error as Error).message}" to include "${message}"`);
          }
        }
      },
    },
  };
}
