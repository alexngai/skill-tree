import { describe, it, expect } from 'vitest';
/**
 * Tests for batch processing module
 */

import {
  BatchProcessor,
  type BatchProgress,
  type BatchResult,
  type SessionInput,
  type Trajectory,
  ClaudeCodeAdapter,
} from '../src/index.js';

// Simple test runner
let passed = 0;
let failed = 0;

function test(name: string, fn: () => void | Promise<void>) {
  const result = fn();
  if (result instanceof Promise) {
    return result
      .then(() => {
        passed++;
        console.log(`  ✓ ${name}`);
      })
      .catch((error) => {
        failed++;
        console.log(`  ✗ ${name}`);
        console.log(`    ${error}`);
      });
  }
  try {
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    failed++;
    console.log(`  ✗ ${name}`);
    console.log(`    ${error}`);
  }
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

function assertGreaterThan(actual: number, expected: number, message?: string) {
  if (actual <= expected) {
    throw new Error(message || `Expected ${actual} > ${expected}`);
  }
}

function assertGreaterThanOrEqual(actual: number, expected: number, message?: string) {
  if (actual < expected) {
    throw new Error(message || `Expected ${actual} >= ${expected}`);
  }
}

// Create sample session JSONL (matches Claude Code format)
function createSampleSession(problemText: string, sessionId: string): string {
  const lines = [
    JSON.stringify({
      type: 'user',
      sessionId,
      message: { role: 'user', content: problemText },
      timestamp: new Date().toISOString(),
    }),
    JSON.stringify({
      type: 'assistant',
      message: { role: 'assistant', content: 'I can help with that. Let me investigate.' },
      timestamp: new Date().toISOString(),
    }),
    JSON.stringify({
      type: 'assistant',
      message: { role: 'assistant', content: 'The solution is to fix the import path.' },
      timestamp: new Date().toISOString(),
    }),
  ];
  return lines.join('\n');
}

// Parse session using Claude Code adapter
async function parseSession(content: string): Promise<Trajectory> {
  const adapter = new ClaudeCodeAdapter();
  return adapter.parse(content);
}

async function runTests() {
  console.log('\nBatchProcessor - Basic:');

  await test('creates with default config', () => {
    const processor = new BatchProcessor();
    assertTrue(processor !== undefined);
  });

  await test('creates with custom config', () => {
    const processor = new BatchProcessor({
      concurrency: 10,
      minConfidence: 0.7,
      deduplication: 'exact',
      skipQualityGates: true,
    });
    assertTrue(processor !== undefined);
  });

  console.log('\nBatchProcessor - Process Sessions:');

  await test('processes single session', async () => {
    const processor = new BatchProcessor({
      skipQualityGates: true,
      extractionMode: 'candidates-only',
    });

    const sessions: SessionInput[] = [
      {
        content: createSampleSession('Fix the TypeScript import error', 'session-1'),
        source: 'session1.jsonl',
      },
    ];

    const result = await processor.process(sessions, parseSession);

    assertEqual(result.totalSessions, 1);
    assertEqual(result.failedSessions.length, 0);
    assertGreaterThanOrEqual(result.skills.length, 1);
  });

  await test('processes multiple sessions', async () => {
    const processor = new BatchProcessor({
      skipQualityGates: true,
      extractionMode: 'candidates-only',
      deduplication: 'none',
    });

    const sessions: SessionInput[] = [
      {
        content: createSampleSession('Fix the TypeScript import error', 'session-1'),
        source: 'session1.jsonl',
      },
      {
        content: createSampleSession('Debug the React component', 'session-2'),
        source: 'session2.jsonl',
      },
      {
        content: createSampleSession('Resolve git merge conflict', 'session-3'),
        source: 'session3.jsonl',
      },
    ];

    const result = await processor.process(sessions, parseSession);

    assertEqual(result.totalSessions, 3);
    assertEqual(result.failedSessions.length, 0);
    assertEqual(result.skills.length, 3);
  });

  await test('handles failed sessions gracefully', async () => {
    const processor = new BatchProcessor({
      skipQualityGates: true,
      extractionMode: 'candidates-only',
    });

    // Use a parser that throws on invalid content
    const strictParser = async (content: string): Promise<Trajectory> => {
      if (!content.includes('"type"')) {
        throw new Error('Invalid session format');
      }
      return parseSession(content);
    };

    const sessions: SessionInput[] = [
      {
        content: createSampleSession('Valid session', 'session-1'),
        source: 'valid.jsonl',
      },
      {
        content: 'invalid content that will fail to parse',
        source: 'invalid.jsonl',
      },
    ];

    const result = await processor.process(sessions, strictParser);

    assertEqual(result.totalSessions, 2);
    // At least one session should fail (the invalid one)
    assertGreaterThanOrEqual(result.failedSessions.length, 1);
    assertTrue(result.failedSessions.some(f => f.source === 'invalid.jsonl'));
  });

  console.log('\nBatchProcessor - Progress Reporting:');

  await test('reports progress during processing', async () => {
    const progressUpdates: BatchProgress[] = [];

    const processor = new BatchProcessor({
      skipQualityGates: true,
      extractionMode: 'candidates-only',
      onProgress: (progress) => {
        progressUpdates.push({ ...progress });
      },
    });

    const sessions: SessionInput[] = [
      {
        content: createSampleSession('Session 1', 'session-1'),
        source: 'session1.jsonl',
      },
      {
        content: createSampleSession('Session 2', 'session-2'),
        source: 'session2.jsonl',
      },
    ];

    await processor.process(sessions, parseSession);

    assertGreaterThan(progressUpdates.length, 0);

    // Should have updates for parsing, extracting, deduplicating, complete
    const phases = progressUpdates.map((p) => p.phase);
    assertTrue(phases.includes('extracting'));
    assertTrue(phases.includes('deduplicating'));
    assertTrue(phases.includes('complete'));

    // Final progress should be 100%
    const finalProgress = progressUpdates[progressUpdates.length - 1];
    assertEqual(finalProgress.percentage, 100);
    assertEqual(finalProgress.phase, 'complete');
  });

  console.log('\nBatchProcessor - Deduplication:');

  await test('deduplicates with exact match', async () => {
    const processor = new BatchProcessor({
      skipQualityGates: true,
      extractionMode: 'candidates-only',
      deduplication: 'exact',
    });

    // Two sessions with same first message (will generate same skill name)
    const sessions: SessionInput[] = [
      {
        content: createSampleSession('Fix the error', 'session-1'),
        source: 'session1.jsonl',
      },
      {
        content: createSampleSession('Fix the error', 'session-2'),
        source: 'session2.jsonl',
      },
    ];

    const result = await processor.process(sessions, parseSession);

    assertEqual(result.skills.length, 1);
    assertEqual(result.duplicates.length, 1);
    assertEqual(result.stats.duplicatesRemoved, 1);
  });

  await test('deduplicates with semantic similarity', async () => {
    const processor = new BatchProcessor({
      skipQualityGates: true,
      extractionMode: 'candidates-only',
      deduplication: 'semantic',
      deduplicationThreshold: 0.5, // Lower threshold for simple hash embedding
    });

    // Sessions with similar content
    const sessions: SessionInput[] = [
      {
        content: createSampleSession('Fix TypeScript error in imports', 'session-1'),
        source: 'session1.jsonl',
      },
      {
        content: createSampleSession('Fix TypeScript error in import statements', 'session-2'),
        source: 'session2.jsonl',
      },
    ];

    const result = await processor.process(sessions, parseSession);

    // Should detect as duplicates with semantic matching
    assertEqual(result.skills.length, 1);
    assertEqual(result.duplicates.length, 1);
    assertTrue(result.duplicates[0].similarity !== undefined);
  });

  await test('no deduplication when disabled', async () => {
    const processor = new BatchProcessor({
      skipQualityGates: true,
      extractionMode: 'candidates-only',
      deduplication: 'none',
    });

    const sessions: SessionInput[] = [
      {
        content: createSampleSession('Fix the error', 'session-1'),
        source: 'session1.jsonl',
      },
      {
        content: createSampleSession('Fix the error', 'session-2'),
        source: 'session2.jsonl',
      },
    ];

    const result = await processor.process(sessions, parseSession);

    assertEqual(result.skills.length, 2);
    assertEqual(result.duplicates.length, 0);
  });

  console.log('\nBatchProcessor - Concurrency:');

  await test('respects concurrency limit', async () => {
    const processor = new BatchProcessor({
      concurrency: 2,
      skipQualityGates: true,
      extractionMode: 'candidates-only',
      deduplication: 'none',
    });

    const sessions: SessionInput[] = [];
    for (let i = 0; i < 6; i++) {
      sessions.push({
        content: createSampleSession(`Session ${i} problem`, `session-${i}`),
        source: `session${i}.jsonl`,
      });
    }

    const result = await processor.process(sessions, parseSession);

    assertEqual(result.totalSessions, 6);
    assertEqual(result.skills.length, 6);
  });

  console.log('\nBatchProcessor - Statistics:');

  await test('calculates correct statistics', async () => {
    const processor = new BatchProcessor({
      skipQualityGates: true,
      extractionMode: 'candidates-only',
      deduplication: 'exact',
    });

    const sessions: SessionInput[] = [
      {
        content: createSampleSession('Problem A', 'session-1'),
        source: 'session1.jsonl',
      },
      {
        content: createSampleSession('Problem B', 'session-2'),
        source: 'session2.jsonl',
      },
      {
        content: createSampleSession('Problem A', 'session-3'), // Duplicate
        source: 'session3.jsonl',
      },
    ];

    const result = await processor.process(sessions, parseSession);

    assertEqual(result.stats.totalExtractions, 3);
    assertEqual(result.stats.uniqueSkills, 2);
    assertEqual(result.stats.duplicatesRemoved, 1);
    // Processing time can be 0 on fast systems
    assertGreaterThanOrEqual(result.stats.processingTimeMs, 0);
  });

  console.log('\nBatchProcessor - Configuration:');

  await test('setConfig updates configuration', async () => {
    const processor = new BatchProcessor({
      concurrency: 5,
      deduplication: 'exact',
    });

    processor.setConfig({
      concurrency: 10,
      deduplication: 'semantic',
      skipQualityGates: true,
    });

    // Verify by running a process
    const sessions: SessionInput[] = [
      {
        content: createSampleSession('Test', 'session-1'),
        source: 'test.jsonl',
      },
    ];

    const result = await processor.process(sessions, parseSession);
    assertTrue(result.totalSessions === 1);
  });

  console.log('\nBatchProcessor - Pre-parsed Trajectories:');

  await test('accepts pre-parsed trajectories', async () => {
    const processor = new BatchProcessor({
      skipQualityGates: true,
      extractionMode: 'candidates-only',
    });

    const trajectory: Trajectory = {
      sessionId: 'pre-parsed-session',
      startedAt: new Date(),
      turns: [
        { index: 0, role: 'user', content: 'Pre-parsed problem' },
        { index: 1, role: 'assistant', content: 'Pre-parsed solution' },
      ],
      metadata: {
        agentType: 'test',
      },
    };

    const sessions: SessionInput[] = [
      {
        content: '', // Not used since trajectory is provided
        source: 'pre-parsed.jsonl',
        trajectory,
      },
    ];

    const result = await processor.process(sessions, parseSession);

    assertEqual(result.totalSessions, 1);
    assertEqual(result.skills.length, 1);
    assertTrue(result.skills[0].skill!.problem.includes('Pre-parsed problem'));
  });

  // Print summary
  console.log('\n' + '='.repeat(40));
  console.log(`${passed} passed, ${failed} failed`);
  console.log('='.repeat(40) + '\n');
  return failed > 0 ? 1 : 0;
}

describe('Batch', () => {
  it('passes all tests', { timeout: 60000 }, async () => {
    const result = await runTests();
    if (typeof result === 'number') {
      expect(result).toBe(0);
    }
  });
});
