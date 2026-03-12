import { describe, it, expect } from 'vitest';
/**
 * Tests for hooks system
 *
 * ActivationManager tests removed — session lifecycle tracking
 * now belongs to sessionlog. Skill runtime hooks (matched/applied/feedback)
 * belong to cognitive-core.
 */

import {
  suite,
  test,
  assertEqual,
  assertTrue,
  assertFalse,
  assertNotNull,
  assertArrayLength,
  printSummary,
} from './utils.js';
import {
  HookRegistry,
  createLoggingHook,
  createSaveValidationHook,
  combineHandlers,
  conditionalHook,
} from '../src/hooks/index.js';
import type { Skill } from '../src/types.js';
import type { StorageHookContext } from '../src/hooks/types.js';

function createTestSkill(overrides: Partial<Skill> = {}): Skill {
  return {
    id: 'test-skill',
    name: 'Test Skill',
    description: 'A test skill',
    version: '1.0.0',
    problem: 'The problem',
    solution: 'The solution',
    triggerConditions: [{ type: 'keyword', value: 'test' }],
    examples: [],
    tags: ['test'],
    status: 'active',
    createdAt: new Date(),
    updatedAt: new Date(),
    metrics: { usageCount: 0, successRate: 0, feedbackScores: [] },
    source: { type: 'manual', importedAt: new Date() },
    verification: 'Test verification',
    author: 'test',
    ...overrides,
  };
}

async function runTests() {
  // ==========================================================================
  // HookRegistry Tests
  // ==========================================================================

  suite('HookRegistry - Registration:');

  const registry = new HookRegistry();

  await test('registers hooks and returns ID', () => {
    const id = registry.register({
      name: 'test-hook',
      events: 'storage:before-save',
      handler: async () => ({ continue: true }),
    });

    assertNotNull(id);
    const hook = registry.get(id);
    assertNotNull(hook);
    assertEqual(hook!.name, 'test-hook');
  });

  await test('registers hooks for multiple events', () => {
    const id = registry.register({
      name: 'multi-event-hook',
      events: ['storage:before-save', 'storage:after-save'],
      handler: async () => ({ continue: true }),
    });

    const hook = registry.get(id);
    assertArrayLength(hook!.events, 2);
  });

  await test('unregisters hooks', () => {
    const id = registry.register({
      name: 'to-remove',
      events: 'storage:before-save',
      handler: async () => ({ continue: true }),
    });

    assertTrue(registry.unregister(id));
    assertEqual(registry.get(id), undefined);
    assertFalse(registry.unregister(id)); // Already removed
  });

  await test('enables and disables hooks', () => {
    const id = registry.register({
      name: 'toggle-hook',
      events: 'storage:before-save',
      handler: async () => ({ continue: true }),
      enabled: true,
    });

    assertTrue(registry.disable(id));
    assertFalse(registry.get(id)!.enabled);

    assertTrue(registry.enable(id));
    assertTrue(registry.get(id)!.enabled);
  });

  await test('lists all hooks', () => {
    registry.clear();
    registry.register({
      name: 'hook-1',
      events: 'storage:before-save',
      handler: async () => ({ continue: true }),
    });
    registry.register({
      name: 'hook-2',
      events: 'storage:after-save',
      handler: async () => ({ continue: true }),
    });

    const hooks = registry.list();
    assertArrayLength(hooks, 2);
  });

  await test('lists hooks for specific event', () => {
    registry.clear();
    registry.register({
      name: 'before-hook',
      events: 'storage:before-save',
      handler: async () => ({ continue: true }),
    });
    registry.register({
      name: 'after-hook',
      events: 'storage:after-save',
      handler: async () => ({ continue: true }),
    });

    const beforeHooks = registry.listForEvent('storage:before-save');
    assertArrayLength(beforeHooks, 1);
    assertEqual(beforeHooks[0].name, 'before-hook');
  });

  // ==========================================================================
  // HookRegistry Execution Tests
  // ==========================================================================

  suite('HookRegistry - Execution:');

  await test('executes hooks in priority order', async () => {
    registry.clear();
    const order: string[] = [];

    registry.register({
      name: 'low-priority',
      events: 'storage:before-save',
      priority: 'low',
      handler: async () => {
        order.push('low');
        return { continue: true };
      },
    });

    registry.register({
      name: 'high-priority',
      events: 'storage:before-save',
      priority: 'high',
      handler: async () => {
        order.push('high');
        return { continue: true };
      },
    });

    registry.register({
      name: 'normal-priority',
      events: 'storage:before-save',
      priority: 'normal',
      handler: async () => {
        order.push('normal');
        return { continue: true };
      },
    });

    await registry.execute('storage:before-save', {
      event: 'storage:before-save',
      skill: createTestSkill(),
      operation: 'save',
    } as StorageHookContext);

    assertEqual(order[0], 'high');
    assertEqual(order[1], 'normal');
    assertEqual(order[2], 'low');
  });

  await test('aborts execution when hook returns continue: false', async () => {
    registry.clear();
    const executed: string[] = [];

    registry.register({
      name: 'blocker',
      events: 'storage:before-save',
      priority: 'high',
      handler: async () => {
        executed.push('blocker');
        return { continue: false, message: 'Blocked!' };
      },
    });

    registry.register({
      name: 'should-not-run',
      events: 'storage:before-save',
      priority: 'low',
      handler: async () => {
        executed.push('should-not-run');
        return { continue: true };
      },
    });

    const result = await registry.execute('storage:before-save', {
      event: 'storage:before-save',
      skill: createTestSkill(),
      operation: 'save',
    } as StorageHookContext);

    assertTrue(result.aborted);
    assertArrayLength(executed, 1);
    assertEqual(executed[0], 'blocker');
  });

  await test('captures hook errors without crashing', async () => {
    registry.clear();

    registry.register({
      name: 'error-hook',
      events: 'storage:before-save',
      handler: async () => {
        throw new Error('Hook error');
      },
    });

    const result = await registry.execute('storage:before-save', {
      event: 'storage:before-save',
      skill: createTestSkill(),
      operation: 'save',
    } as StorageHookContext);

    assertEqual(result.executedCount, 1);
    assertNotNull(result.results[0].result.error);
  });

  await test('respects filter function', async () => {
    registry.clear();
    let executed = false;

    registry.register({
      name: 'filtered-hook',
      events: 'storage:before-save',
      handler: async () => {
        executed = true;
        return { continue: true };
      },
      filter: (ctx) => ctx.event === 'storage:after-save', // Won't match
    });

    await registry.execute('storage:before-save', {
      event: 'storage:before-save',
      skill: createTestSkill(),
      operation: 'save',
    } as StorageHookContext);

    assertFalse(executed);
  });

  await test('provides execution statistics', () => {
    registry.clear();
    registry.register({
      name: 'high-hook',
      events: 'storage:before-save',
      priority: 'high',
      handler: async () => ({ continue: true }),
    });
    registry.register({
      name: 'normal-hook',
      events: ['storage:before-save', 'storage:after-save'],
      priority: 'normal',
      handler: async () => ({ continue: true }),
    });

    const stats = registry.stats();
    assertEqual(stats.totalHooks, 2);
    assertEqual(stats.enabledHooks, 2);
    assertEqual(stats.hooksByPriority.high, 1);
    assertEqual(stats.hooksByPriority.normal, 1);
    assertEqual(stats.hooksByEvent['storage:before-save'], 2);
    assertEqual(stats.hooksByEvent['storage:after-save'], 1);
  });

  // ==========================================================================
  // Built-in Hooks Tests
  // ==========================================================================

  suite('Built-in Hooks - Logging:');

  await test('createLoggingHook logs events', async () => {
    const logs: string[] = [];
    const loggingHook = createLoggingHook((msg) => logs.push(msg));

    const testRegistry = new HookRegistry();
    testRegistry.register(loggingHook);

    await testRegistry.execute('storage:before-save', {
      event: 'storage:before-save',
      skill: createTestSkill(),
      operation: 'save',
    } as StorageHookContext);

    assertTrue(logs.some((l) => l.includes('storage:before-save')));
  });

  suite('Built-in Hooks - Save Validation:');

  await test('createSaveValidationHook checks required fields', async () => {
    const validationHook = createSaveValidationHook({
      requiredFields: ['problem', 'solution'] as (keyof Skill)[],
    });
    const testRegistry = new HookRegistry();
    testRegistry.register(validationHook);

    const incompleteSkill = createTestSkill({ problem: '', solution: '' });

    const result = await testRegistry.execute('storage:before-save', {
      event: 'storage:before-save',
      skill: incompleteSkill,
      operation: 'save',
    });

    assertTrue(result.aborted);
  });

  await test('createSaveValidationHook checks triggers requirement', async () => {
    const validationHook = createSaveValidationHook({ requireTriggers: true });
    const testRegistry = new HookRegistry();
    testRegistry.register(validationHook);

    const noTriggersSkill = createTestSkill({ triggerConditions: [] });

    const result = await testRegistry.execute('storage:before-save', {
      event: 'storage:before-save',
      skill: noTriggersSkill,
      operation: 'save',
    });

    assertTrue(result.aborted);
    assertTrue(result.results[0].result.message!.includes('trigger condition'));
  });

  await test('createSaveValidationHook checks max description length', async () => {
    const validationHook = createSaveValidationHook({ maxDescriptionLength: 10 });
    const testRegistry = new HookRegistry();
    testRegistry.register(validationHook);

    const longDescSkill = createTestSkill({
      description: 'This is a very long description that exceeds the limit',
    });

    const result = await testRegistry.execute('storage:before-save', {
      event: 'storage:before-save',
      skill: longDescSkill,
      operation: 'save',
    });

    assertTrue(result.aborted);
    assertTrue(result.results[0].result.message!.includes('too long'));
  });

  await test('createSaveValidationHook passes valid skill', async () => {
    const validationHook = createSaveValidationHook({
      requireTriggers: true,
      maxDescriptionLength: 1000,
    });
    const testRegistry = new HookRegistry();
    testRegistry.register(validationHook);

    const validSkill = createTestSkill();

    const result = await testRegistry.execute('storage:before-save', {
      event: 'storage:before-save',
      skill: validSkill,
      operation: 'save',
    });

    assertFalse(result.aborted);
  });

  suite('Built-in Hooks - Utilities:');

  await test('combineHandlers runs multiple handlers', async () => {
    const results: string[] = [];

    const combined = combineHandlers(
      async () => {
        results.push('first');
        return { continue: true };
      },
      async () => {
        results.push('second');
        return { continue: true };
      }
    );

    await combined({
      event: 'storage:before-save',
      skill: createTestSkill(),
      operation: 'save',
      invocationId: 'test',
      timestamp: new Date(),
    } as StorageHookContext);

    assertArrayLength(results, 2);
    assertEqual(results[0], 'first');
    assertEqual(results[1], 'second');
  });

  await test('combineHandlers stops on abort', async () => {
    const results: string[] = [];

    const combined = combineHandlers(
      async () => {
        results.push('first');
        return { continue: false };
      },
      async () => {
        results.push('second');
        return { continue: true };
      }
    );

    await combined({
      event: 'storage:before-save',
      skill: createTestSkill(),
      operation: 'save',
      invocationId: 'test',
      timestamp: new Date(),
    } as StorageHookContext);

    assertArrayLength(results, 1);
  });

  await test('conditionalHook respects filter', async () => {
    let executed = false;

    const conditional = conditionalHook(
      (ctx) => ctx.event === 'storage:after-save',
      async () => {
        executed = true;
        return { continue: true };
      }
    );

    // Should not run
    await conditional({
      event: 'storage:before-save',
      skill: createTestSkill(),
      operation: 'save',
      invocationId: 'test',
      timestamp: new Date(),
    } as StorageHookContext);
    assertFalse(executed);

    // Should run
    await conditional({
      event: 'storage:after-save',
      skill: createTestSkill(),
      operation: 'save',
      invocationId: 'test',
      timestamp: new Date(),
    } as StorageHookContext);
    assertTrue(executed);
  });

  // ==========================================================================
  // HookRegistry - Edge Cases
  // ==========================================================================

  suite('HookRegistry - Edge Cases:');

  await test('executeWithTransform applies modifications', async () => {
    const testRegistry = new HookRegistry();

    testRegistry.register({
      name: 'modifier',
      events: 'storage:before-save',
      handler: async () => ({
        continue: true,
        modified: { transformed: true },
      }),
    });

    const { result, data } = await testRegistry.executeWithTransform(
      'storage:before-save',
      {
        event: 'storage:before-save',
        skill: createTestSkill(),
        operation: 'save',
      } as StorageHookContext,
      { original: true }
    );

    assertTrue(result.allPassed);
    assertEqual((data as { transformed: boolean }).transformed, true);
  });

  await test('execute returns timing information', async () => {
    const testRegistry = new HookRegistry();

    testRegistry.register({
      name: 'slow-hook',
      events: 'storage:before-save',
      handler: async () => {
        await new Promise((r) => setTimeout(r, 10));
        return { continue: true };
      },
    });

    const result = await testRegistry.execute('storage:before-save', {
      event: 'storage:before-save',
      skill: createTestSkill(),
      operation: 'save',
    } as StorageHookContext);

    assertTrue(result.totalDuration >= 10);
    assertTrue(result.results[0].duration >= 10);
  });

  await test('disabled hooks are not listed for event', () => {
    const testRegistry = new HookRegistry();

    const id = testRegistry.register({
      name: 'disabled-hook',
      events: 'storage:before-save',
      handler: async () => ({ continue: true }),
    });

    testRegistry.disable(id);

    const hooks = testRegistry.listForEvent('storage:before-save');
    assertArrayLength(hooks, 0);
  });

  await test('enable/disable returns false for non-existent hook', () => {
    const testRegistry = new HookRegistry();

    assertFalse(testRegistry.enable('non-existent-id'));
    assertFalse(testRegistry.disable('non-existent-id'));
  });

  await test('execute with no hooks for event', async () => {
    const testRegistry = new HookRegistry();

    const result = await testRegistry.execute('storage:after-save', {
      event: 'storage:after-save',
      skill: createTestSkill(),
      operation: 'save',
    } as StorageHookContext);

    assertEqual(result.executedCount, 0);
    assertTrue(result.allPassed);
    assertFalse(result.aborted);
  });

  return printSummary();
}

describe('Hooks', () => {
  it('passes all tests', { timeout: 60000 }, async () => {
    const failed = await runTests();
    expect(failed).toBe(0);
  });
});
