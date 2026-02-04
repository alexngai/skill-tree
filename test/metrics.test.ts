import { describe, it, expect } from 'vitest';
/**
 * Metrics and Analytics Tests
 */

import {
  MetricsTracker,
  MemoryMetricsStorage,
  createMetricsTracker,
} from '../src/metrics/index.js';
import { MemoryStorageAdapter } from '../src/storage/base.js';
import type { Skill } from '../src/types.js';

// Test utilities
let testCount = 0;
let passedCount = 0;

function test(name: string, fn: () => void | Promise<void>) {
  return (async () => {
    testCount++;
    try {
      await fn();
      console.log(`  ✓ ${name}`);
      passedCount++;
    } catch (error) {
      console.log(`  ✗ ${name}`);
      console.log(`    Error: ${(error as Error).message}`);
    }
  })();
}

function assert(condition: boolean, message: string) {
  if (!condition) {
    throw new Error(message);
  }
}

function assertEqual<T>(actual: T, expected: T, message?: string) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      message || `Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
    );
  }
}

function assertApprox(actual: number, expected: number, tolerance: number = 0.01) {
  if (Math.abs(actual - expected) > tolerance) {
    throw new Error(`Expected ${expected} (±${tolerance}), got ${actual}`);
  }
}

// Test data
function createTestSkill(id: string, name: string = `Test Skill ${id}`): Skill {
  return {
    id,
    name,
    version: '1.0.0',
    description: 'A test skill',
    problem: 'Test problem',
    triggerConditions: [],
    solution: 'Test solution',
    verification: 'Test verification',
    examples: [],
    author: 'test',
    tags: ['test'],
    createdAt: new Date(),
    updatedAt: new Date(),
    status: 'active',
    metrics: {
      usageCount: 0,
      successRate: 0,
      feedbackScores: [],
    },
  };
}

async function runTests() {
  console.log('========================================');
  console.log('Metrics and Analytics Tests');
  console.log('========================================\n');

  // ============================================
  // Basic Usage Tracking
  // ============================================
  console.log('Basic Usage Tracking:');

  await test('records usage event', async () => {
    const tracker = createMetricsTracker();
    await tracker.recordUsage('skill-1', '1.0.0', true);

    const metrics = await tracker.getSkillMetrics('skill-1');
    assertEqual(metrics.totalUsage, 1);
    assertEqual(metrics.successRate, 1);
  });

  await test('tracks multiple usage events', async () => {
    const tracker = createMetricsTracker();
    await tracker.recordUsage('skill-1', '1.0.0', true);
    await tracker.recordUsage('skill-1', '1.0.0', true);
    await tracker.recordUsage('skill-1', '1.0.0', false);

    const metrics = await tracker.getSkillMetrics('skill-1');
    assertEqual(metrics.totalUsage, 3);
    assertApprox(metrics.successRate, 2 / 3);
  });

  await test('tracks execution time', async () => {
    const tracker = createMetricsTracker();
    await tracker.recordUsage('skill-1', '1.0.0', true, { executionTimeMs: 100 });
    await tracker.recordUsage('skill-1', '1.0.0', true, { executionTimeMs: 200 });

    const metrics = await tracker.getSkillMetrics('skill-1');
    assertEqual(metrics.avgExecutionTime, 150);
  });

  await test('tracks session context', async () => {
    const storage = new MemoryMetricsStorage();
    const tracker = new MetricsTracker({}, storage);
    await tracker.recordUsage('skill-1', '1.0.0', true, {
      sessionId: 'session-123',
      context: { task: 'debug' },
    });

    const events = await storage.getUsageEvents('skill-1');
    assertEqual(events.length, 1);
    assertEqual(events[0].sessionId, 'session-123');
    assertEqual(events[0].context?.task, 'debug');
  });

  // ============================================
  // Feedback Tracking
  // ============================================
  console.log('\nFeedback Tracking:');

  await test('records feedback event', async () => {
    const tracker = createMetricsTracker();
    await tracker.recordFeedback('skill-1', '1.0.0', 0.8);

    const metrics = await tracker.getSkillMetrics('skill-1');
    assertEqual(metrics.feedbackCount, 1);
    assertApprox(metrics.avgFeedbackScore, 0.8);
  });

  await test('calculates average feedback score', async () => {
    const tracker = createMetricsTracker();
    await tracker.recordFeedback('skill-1', '1.0.0', 1.0);
    await tracker.recordFeedback('skill-1', '1.0.0', 0.5);
    await tracker.recordFeedback('skill-1', '1.0.0', -0.5);

    const metrics = await tracker.getSkillMetrics('skill-1');
    assertEqual(metrics.feedbackCount, 3);
    assertApprox(metrics.avgFeedbackScore, (1.0 + 0.5 - 0.5) / 3);
  });

  await test('clamps feedback score to valid range', async () => {
    const storage = new MemoryMetricsStorage();
    const tracker = new MetricsTracker({}, storage);

    await tracker.recordFeedback('skill-1', '1.0.0', 5.0); // Should be clamped to 1
    await tracker.recordFeedback('skill-1', '1.0.0', -5.0); // Should be clamped to -1

    const events = await storage.getFeedbackEvents('skill-1');
    assertEqual(events[0].score, 1);
    assertEqual(events[1].score, -1);
  });

  await test('tracks feedback source', async () => {
    const storage = new MemoryMetricsStorage();
    const tracker = new MetricsTracker({}, storage);

    await tracker.recordFeedback('skill-1', '1.0.0', 0.5, {
      source: 'automated',
      comment: 'Automated test result',
    });

    const events = await storage.getFeedbackEvents('skill-1');
    assertEqual(events[0].source, 'automated');
    assertEqual(events[0].comment, 'Automated test result');
  });

  // ============================================
  // Metrics Calculation
  // ============================================
  console.log('\nMetrics Calculation:');

  await test('calculates popularity score', async () => {
    const tracker = createMetricsTracker();

    // Add usage events
    for (let i = 0; i < 20; i++) {
      await tracker.recordUsage('skill-1', '1.0.0', true);
    }
    await tracker.recordFeedback('skill-1', '1.0.0', 0.9);

    const metrics = await tracker.getSkillMetrics('skill-1');
    assert(metrics.popularityScore > 0, 'Popularity score should be positive');
    assert(metrics.popularityScore <= 100, 'Popularity score should be <= 100');
  });

  await test('calculates freshness score', async () => {
    const tracker = createMetricsTracker({ freshnessHalfLife: 30 });

    await tracker.recordUsage('skill-1', '1.0.0', true);

    const metrics = await tracker.getSkillMetrics('skill-1');
    // Just used, should be very fresh
    assert(metrics.freshnessScore > 0.9, `Freshness should be high, got ${metrics.freshnessScore}`);
  });

  await test('tracks first and last used dates', async () => {
    const tracker = createMetricsTracker();

    await tracker.recordUsage('skill-1', '1.0.0', true);
    await new Promise((resolve) => setTimeout(resolve, 10));
    await tracker.recordUsage('skill-1', '1.0.0', true);

    const metrics = await tracker.getSkillMetrics('skill-1');
    assert(metrics.firstUsed !== undefined, 'Should have firstUsed');
    assert(metrics.lastUsed !== undefined, 'Should have lastUsed');
    assert(metrics.lastUsed! >= metrics.firstUsed!, 'lastUsed should be >= firstUsed');
  });

  await test('returns zero metrics for skill with no usage', async () => {
    const tracker = createMetricsTracker();

    const metrics = await tracker.getSkillMetrics('nonexistent');
    assertEqual(metrics.totalUsage, 0);
    assertEqual(metrics.successRate, 0);
    assertEqual(metrics.avgFeedbackScore, 0);
    assertEqual(metrics.freshnessScore, 0);
  });

  // ============================================
  // Usage Trends
  // ============================================
  console.log('\nUsage Trends:');

  await test('generates daily usage trends', async () => {
    const tracker = createMetricsTracker();

    // Add usage events
    await tracker.recordUsage('skill-1', '1.0.0', true);
    await tracker.recordUsage('skill-1', '1.0.0', false);

    const trends = await tracker.getUsageTrends('skill-1', 'day', 7);
    assertEqual(trends.length, 7);

    // Last day should have usage
    const today = trends[trends.length - 1];
    assertEqual(today.usage, 2);
    assertApprox(today.successRate, 0.5);
  });

  await test('generates weekly usage trends', async () => {
    const tracker = createMetricsTracker();
    await tracker.recordUsage('skill-1', '1.0.0', true);

    const trends = await tracker.getUsageTrends('skill-1', 'week', 4);
    assertEqual(trends.length, 4);
  });

  await test('returns empty trends for skill with no usage', async () => {
    const tracker = createMetricsTracker();
    const trends = await tracker.getUsageTrends('nonexistent', 'day', 7);
    assertEqual(trends.length, 7);
    assert(trends.every((t) => t.usage === 0), 'All trends should have 0 usage');
  });

  // ============================================
  // Rankings
  // ============================================
  console.log('\nRankings:');

  await test('ranks skills by usage', async () => {
    const skillStorage = new MemoryStorageAdapter();
    await skillStorage.initialize();

    await skillStorage.saveSkill(createTestSkill('skill-1', 'High Usage'));
    await skillStorage.saveSkill(createTestSkill('skill-2', 'Medium Usage'));
    await skillStorage.saveSkill(createTestSkill('skill-3', 'Low Usage'));

    const tracker = createMetricsTracker();
    tracker.setSkillStorage(skillStorage);

    // Add varying usage
    for (let i = 0; i < 10; i++) await tracker.recordUsage('skill-1', '1.0.0', true);
    for (let i = 0; i < 5; i++) await tracker.recordUsage('skill-2', '1.0.0', true);
    for (let i = 0; i < 2; i++) await tracker.recordUsage('skill-3', '1.0.0', true);

    const rankings = await tracker.getSkillRankings('usage', 10, 1);
    assertEqual(rankings.length, 3);
    assertEqual(rankings[0].skillId, 'skill-1');
    assertEqual(rankings[1].skillId, 'skill-2');
    assertEqual(rankings[2].skillId, 'skill-3');
  });

  await test('ranks skills by success rate', async () => {
    const skillStorage = new MemoryStorageAdapter();
    await skillStorage.initialize();

    await skillStorage.saveSkill(createTestSkill('skill-1', 'High Success'));
    await skillStorage.saveSkill(createTestSkill('skill-2', 'Low Success'));

    const tracker = createMetricsTracker();
    tracker.setSkillStorage(skillStorage);

    // skill-1: 90% success
    for (let i = 0; i < 9; i++) await tracker.recordUsage('skill-1', '1.0.0', true);
    await tracker.recordUsage('skill-1', '1.0.0', false);

    // skill-2: 50% success
    for (let i = 0; i < 5; i++) await tracker.recordUsage('skill-2', '1.0.0', true);
    for (let i = 0; i < 5; i++) await tracker.recordUsage('skill-2', '1.0.0', false);

    const rankings = await tracker.getSkillRankings('success_rate', 10, 5);
    assertEqual(rankings.length, 2);
    assertEqual(rankings[0].skillId, 'skill-1');
  });

  await test('respects minimum usage threshold', async () => {
    const skillStorage = new MemoryStorageAdapter();
    await skillStorage.initialize();

    await skillStorage.saveSkill(createTestSkill('skill-1'));
    await skillStorage.saveSkill(createTestSkill('skill-2'));

    const tracker = createMetricsTracker();
    tracker.setSkillStorage(skillStorage);

    // skill-1: 10 uses
    for (let i = 0; i < 10; i++) await tracker.recordUsage('skill-1', '1.0.0', true);
    // skill-2: 2 uses (below threshold of 5)
    for (let i = 0; i < 2; i++) await tracker.recordUsage('skill-2', '1.0.0', true);

    const rankings = await tracker.getSkillRankings('usage', 10, 5);
    assertEqual(rankings.length, 1);
    assertEqual(rankings[0].skillId, 'skill-1');
  });

  await test('throws error if skill storage not set', async () => {
    const tracker = createMetricsTracker();

    let threw = false;
    try {
      await tracker.getSkillRankings('usage');
    } catch {
      threw = true;
    }
    assert(threw, 'Should throw if skill storage not set');
  });

  // ============================================
  // Usage Reports
  // ============================================
  console.log('\nUsage Reports:');

  await test('generates comprehensive report', async () => {
    const skillStorage = new MemoryStorageAdapter();
    await skillStorage.initialize();

    await skillStorage.saveSkill(createTestSkill('skill-1', 'Active Skill'));
    await skillStorage.saveSkill(createTestSkill('skill-2', 'Unused Skill'));

    const tracker = createMetricsTracker();
    tracker.setSkillStorage(skillStorage);

    // Add usage
    for (let i = 0; i < 10; i++) {
      await tracker.recordUsage('skill-1', '1.0.0', i < 8); // 80% success
    }

    const periodStart = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const report = await tracker.generateReport(periodStart);

    assertEqual(report.totalSkills, 2);
    assertEqual(report.activeSkills, 1);
    assertEqual(report.totalUsage, 10);
    assertApprox(report.overallSuccessRate, 0.8);
    assert(report.unusedSkills.includes('skill-2'), 'Should identify unused skills');
  });

  await test('identifies skills needing attention', async () => {
    const skillStorage = new MemoryStorageAdapter();
    await skillStorage.initialize();

    await skillStorage.saveSkill(createTestSkill('skill-1', 'Problem Skill'));

    const tracker = createMetricsTracker();
    tracker.setSkillStorage(skillStorage);

    // Add mostly failed usage
    for (let i = 0; i < 10; i++) {
      await tracker.recordUsage('skill-1', '1.0.0', i < 2); // 20% success
    }

    const periodStart = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const report = await tracker.generateReport(periodStart);

    assertEqual(report.needsAttention.length, 1);
    assertEqual(report.needsAttention[0].skillId, 'skill-1');
  });

  // ============================================
  // Deprecation Suggestions
  // ============================================
  console.log('\nDeprecation Suggestions:');

  await test('suggests deprecation for low success rate', async () => {
    const skillStorage = new MemoryStorageAdapter();
    await skillStorage.initialize();

    await skillStorage.saveSkill(createTestSkill('failing-skill'));

    const tracker = createMetricsTracker();
    tracker.setSkillStorage(skillStorage);

    // Add mostly failed usage
    for (let i = 0; i < 10; i++) {
      await tracker.recordUsage('failing-skill', '1.0.0', i < 2); // 20% success
    }

    const suggestions = await tracker.suggestDeprecations({
      minUsageForRating: 5,
      maxSuccessRate: 0.3,
    });

    assertEqual(suggestions.length, 1);
    assertEqual(suggestions[0].skillId, 'failing-skill');
    assert(suggestions[0].reason.includes('success rate'), 'Reason should mention success rate');
  });

  // ============================================
  // Skill Metrics Update
  // ============================================
  console.log('\nSkill Metrics Update:');

  await test('updates skill metrics in storage', async () => {
    const skillStorage = new MemoryStorageAdapter();
    await skillStorage.initialize();

    const skill = createTestSkill('updateable');
    await skillStorage.saveSkill(skill);

    const tracker = createMetricsTracker();
    tracker.setSkillStorage(skillStorage);

    await tracker.recordUsage('updateable', '1.0.0', true);
    await tracker.recordUsage('updateable', '1.0.0', true);
    await tracker.recordFeedback('updateable', '1.0.0', 0.9);

    // Manually trigger update
    await tracker.updateSkillMetrics('updateable');

    const updated = await skillStorage.getSkill('updateable');
    assertEqual(updated?.metrics.usageCount, 2);
    assertEqual(updated?.metrics.successRate, 1);
    assert(updated?.metrics.lastUsed !== undefined, 'Should have lastUsed');
  });

  // ============================================
  // Memory Storage
  // ============================================
  console.log('\nMemory Storage:');

  await test('clears events', async () => {
    const storage = new MemoryMetricsStorage();

    await storage.saveUsageEvent({
      skillId: 'skill-1',
      version: '1.0.0',
      timestamp: new Date(),
      success: true,
    });

    storage.clear();
    const counts = storage.getCounts();
    assertEqual(counts.usage, 0);
    assertEqual(counts.feedback, 0);
  });

  await test('clears old events', async () => {
    const storage = new MemoryMetricsStorage();

    // Old event
    await storage.saveUsageEvent({
      skillId: 'skill-1',
      version: '1.0.0',
      timestamp: new Date(Date.now() - 100 * 24 * 60 * 60 * 1000),
      success: true,
    });

    // Recent event
    await storage.saveUsageEvent({
      skillId: 'skill-1',
      version: '1.0.0',
      timestamp: new Date(),
      success: true,
    });

    const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const removed = await storage.clearOldEvents(cutoff);

    assertEqual(removed, 1);
    const counts = storage.getCounts();
    assertEqual(counts.usage, 1);
  });

  await test('filters events by date', async () => {
    const storage = new MemoryMetricsStorage();

    await storage.saveUsageEvent({
      skillId: 'skill-1',
      version: '1.0.0',
      timestamp: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000),
      success: true,
    });

    await storage.saveUsageEvent({
      skillId: 'skill-1',
      version: '1.0.0',
      timestamp: new Date(),
      success: false,
    });

    const since = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000);
    const events = await storage.getUsageEvents('skill-1', since);
    assertEqual(events.length, 1);
    assertEqual(events[0].success, false);
  });

  // ============================================
  // Cleanup
  // ============================================
  console.log('\nCleanup:');

  await test('cleans up old events via tracker', async () => {
    const storage = new MemoryMetricsStorage();
    const tracker = new MetricsTracker({}, storage);

    // Add old event
    await storage.saveUsageEvent({
      skillId: 'skill-1',
      version: '1.0.0',
      timestamp: new Date(Date.now() - 400 * 24 * 60 * 60 * 1000),
      success: true,
    });

    // Add recent event
    await storage.saveUsageEvent({
      skillId: 'skill-1',
      version: '1.0.0',
      timestamp: new Date(),
      success: true,
    });

    const removed = await tracker.cleanup(365);
    assertEqual(removed, 1);
  });

  // Print summary
  console.log('\n========================================');
  console.log(`${passedCount} passed, ${testCount - passedCount} failed`);
  console.log('========================================');
  return testCount === passedCount ? 0 : 1;
}

describe('Metrics', () => {
  it('passes all tests', { timeout: 60000 }, async () => {
    const result = await runTests();
    if (typeof result === 'number') {
      expect(result).toBe(0);
    }
  });
});
