import { describe, it, expect } from 'vitest';
/**
 * Tests for hooks and activation system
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
  ActivationManager,
  createActivationManager,
  createLoggingHook,
  createExtractionValidationHook,
  createExtractionEnrichmentHook,
  createQualityLoggingHook,
  createSaveValidationHook,
  combineHandlers,
  conditionalHook,
  DEFAULT_ACTIVATION_CONFIG,
} from '../src/hooks/index.js';
import type { Trajectory, Skill } from '../src/types.js';
import type { ExtractionHookContext, HookResult } from '../src/hooks/types.js';

// Helper to create a test trajectory
function createTestTrajectory(overrides: Partial<Trajectory> = {}): Trajectory {
  return {
    sessionId: 'test-session',
    startedAt: new Date(),
    turns: [
      { index: 0, role: 'user', content: 'Help me fix this bug' },
      { index: 1, role: 'assistant', content: 'I can help with that' },
      {
        index: 2,
        role: 'assistant',
        content: 'Let me look at the code',
        toolCalls: [{ callId: 'call-1', name: 'Read', input: { path: 'src/index.ts' } }],
      },
      {
        index: 3,
        role: 'tool',
        content: '',
        toolResults: [{ callId: 'call-1', name: 'Read', output: 'code here', success: true }],
      },
      { index: 4, role: 'assistant', content: 'Fixed the bug!' },
    ],
    metadata: { agentType: 'test' },
    outcome: { success: true, filesModified: ['src/index.ts'] },
    ...overrides,
  };
}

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
      events: 'extraction:before',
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
      events: ['extraction:before', 'extraction:after'],
      handler: async () => ({ continue: true }),
    });

    const hook = registry.get(id);
    assertArrayLength(hook!.events, 2);
  });

  await test('unregisters hooks', () => {
    const id = registry.register({
      name: 'to-remove',
      events: 'extraction:before',
      handler: async () => ({ continue: true }),
    });

    assertTrue(registry.unregister(id));
    assertEqual(registry.get(id), undefined);
    assertFalse(registry.unregister(id)); // Already removed
  });

  await test('enables and disables hooks', () => {
    const id = registry.register({
      name: 'toggle-hook',
      events: 'extraction:before',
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
      events: 'extraction:before',
      handler: async () => ({ continue: true }),
    });
    registry.register({
      name: 'hook-2',
      events: 'extraction:after',
      handler: async () => ({ continue: true }),
    });

    const hooks = registry.list();
    assertArrayLength(hooks, 2);
  });

  await test('lists hooks for specific event', () => {
    registry.clear();
    registry.register({
      name: 'before-hook',
      events: 'extraction:before',
      handler: async () => ({ continue: true }),
    });
    registry.register({
      name: 'after-hook',
      events: 'extraction:after',
      handler: async () => ({ continue: true }),
    });

    const beforeHooks = registry.listForEvent('extraction:before');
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
      events: 'extraction:before',
      priority: 'low',
      handler: async () => {
        order.push('low');
        return { continue: true };
      },
    });

    registry.register({
      name: 'high-priority',
      events: 'extraction:before',
      priority: 'high',
      handler: async () => {
        order.push('high');
        return { continue: true };
      },
    });

    registry.register({
      name: 'normal-priority',
      events: 'extraction:before',
      priority: 'normal',
      handler: async () => {
        order.push('normal');
        return { continue: true };
      },
    });

    await registry.execute('extraction:before', {
      event: 'extraction:before',
      trajectory: createTestTrajectory(),
    } as ExtractionHookContext);

    assertEqual(order[0], 'high');
    assertEqual(order[1], 'normal');
    assertEqual(order[2], 'low');
  });

  await test('aborts execution when hook returns continue: false', async () => {
    registry.clear();
    const executed: string[] = [];

    registry.register({
      name: 'blocker',
      events: 'extraction:before',
      priority: 'high',
      handler: async () => {
        executed.push('blocker');
        return { continue: false, message: 'Blocked!' };
      },
    });

    registry.register({
      name: 'should-not-run',
      events: 'extraction:before',
      priority: 'low',
      handler: async () => {
        executed.push('should-not-run');
        return { continue: true };
      },
    });

    const result = await registry.execute('extraction:before', {
      event: 'extraction:before',
      trajectory: createTestTrajectory(),
    } as ExtractionHookContext);

    assertTrue(result.aborted);
    assertArrayLength(executed, 1);
    assertEqual(executed[0], 'blocker');
  });

  await test('captures hook errors without crashing', async () => {
    registry.clear();

    registry.register({
      name: 'error-hook',
      events: 'extraction:before',
      handler: async () => {
        throw new Error('Hook error');
      },
    });

    const result = await registry.execute('extraction:before', {
      event: 'extraction:before',
      trajectory: createTestTrajectory(),
    } as ExtractionHookContext);

    assertEqual(result.executedCount, 1);
    assertNotNull(result.results[0].result.error);
  });

  await test('respects filter function', async () => {
    registry.clear();
    let executed = false;

    registry.register({
      name: 'filtered-hook',
      events: 'extraction:before',
      handler: async () => {
        executed = true;
        return { continue: true };
      },
      filter: (ctx) => ctx.event === 'extraction:after', // Won't match
    });

    await registry.execute('extraction:before', {
      event: 'extraction:before',
      trajectory: createTestTrajectory(),
    } as ExtractionHookContext);

    assertFalse(executed);
  });

  await test('provides execution statistics', () => {
    registry.clear();
    registry.register({
      name: 'high-hook',
      events: 'extraction:before',
      priority: 'high',
      handler: async () => ({ continue: true }),
    });
    registry.register({
      name: 'normal-hook',
      events: ['extraction:before', 'extraction:after'],
      priority: 'normal',
      handler: async () => ({ continue: true }),
    });

    const stats = registry.stats();
    assertEqual(stats.totalHooks, 2);
    assertEqual(stats.enabledHooks, 2);
    assertEqual(stats.hooksByPriority.high, 1);
    assertEqual(stats.hooksByPriority.normal, 1);
    assertEqual(stats.hooksByEvent['extraction:before'], 2);
    assertEqual(stats.hooksByEvent['extraction:after'], 1);
  });

  // ==========================================================================
  // ActivationManager Tests
  // ==========================================================================

  suite('ActivationManager - Session Lifecycle:');

  const activationMgr = new ActivationManager();

  await test('starts and ends sessions', async () => {
    const sessionId = activationMgr.startSession('test-session');
    assertEqual(sessionId, 'test-session');

    const state = activationMgr.getState();
    assertEqual(state.currentSessionId, 'test-session');
    assertEqual(state.sessionActivations, 0);

    await activationMgr.endSession();
    const endState = activationMgr.getState();
    assertEqual(endState.currentSessionId, undefined);
  });

  await test('auto-generates session ID if not provided', () => {
    const sessionId = activationMgr.startSession();
    assertNotNull(sessionId);
    assertTrue(sessionId.length > 0);
  });

  suite('ActivationManager - Activation Checks:');

  await test('checks minimum session length', () => {
    const mgr = new ActivationManager({ minSessionLength: 5 });

    const shortTrajectory = createTestTrajectory({
      turns: [
        { index: 0, role: 'user', content: 'Hi' },
        { index: 1, role: 'assistant', content: 'Hello' },
      ],
    });

    const result = mgr.checkActivation(shortTrajectory, 'session-end');
    assertFalse(result.shouldActivate);
    assertTrue(result.reason.includes('too short'));
  });

  await test('checks minimum confidence', () => {
    const mgr = new ActivationManager({ minConfidence: 0.99, minSessionLength: 1 });

    const lowConfidenceTrajectory = createTestTrajectory({
      turns: [
        { index: 0, role: 'user', content: 'Hi' },
        { index: 1, role: 'assistant', content: 'Hello' },
      ],
      outcome: undefined,
    });

    const result = mgr.checkActivation(lowConfidenceTrajectory, 'session-end');
    assertFalse(result.shouldActivate);
    assertTrue(result.reason.includes('Confidence'));
  });

  await test('respects session activation limit', async () => {
    const mgr = new ActivationManager({
      maxExtractionsPerSession: 1,
      minSessionLength: 1,
      minConfidence: 0,
      activationCooldown: 0, // Disable cooldown for test
    });

    mgr.startSession();
    const trajectory = createTestTrajectory();

    // First activation should work
    const first = mgr.checkActivation(trajectory, 'manual');
    assertTrue(first.shouldActivate);

    // Simulate activation (this increments the counter)
    await mgr.manualActivate(trajectory);

    // Second should fail because we've hit the limit
    const second = mgr.checkActivation(trajectory, 'manual');
    assertFalse(second.shouldActivate);
    assertTrue(second.reason.includes('limit reached'));
  });

  await test('calculates confidence based on trajectory quality', () => {
    const goodTrajectory = createTestTrajectory({
      outcome: { success: true, filesModified: ['file.ts'] },
    });

    const result = activationMgr.checkActivation(goodTrajectory, 'session-end');
    assertTrue(result.confidence > 0);
  });

  suite('ActivationManager - Callbacks:');

  await test('calls registered callbacks on activation', async () => {
    const mgr = new ActivationManager({ minSessionLength: 1, minConfidence: 0 });
    let callbackCalled = false;
    let receivedTrigger: string | undefined;

    mgr.onActivate(async (trajectory, trigger) => {
      callbackCalled = true;
      receivedTrigger = trigger;
    });

    mgr.startSession();
    await mgr.manualActivate(createTestTrajectory());

    assertTrue(callbackCalled);
    assertEqual(receivedTrigger, 'manual');
  });

  await test('allows unsubscribing callbacks', async () => {
    const mgr = new ActivationManager({ minSessionLength: 1, minConfidence: 0 });
    let callCount = 0;

    const unsubscribe = mgr.onActivate(async () => {
      callCount++;
    });

    mgr.startSession();
    await mgr.manualActivate(createTestTrajectory());
    assertEqual(callCount, 1);

    unsubscribe();
    await mgr.manualActivate(createTestTrajectory());
    assertEqual(callCount, 1); // Still 1, callback removed
  });

  suite('ActivationManager - Configuration:');

  await test('uses default configuration', () => {
    const mgr = new ActivationManager();
    const config = mgr.getConfig();

    assertEqual(config.autoExtractOnSessionEnd, DEFAULT_ACTIVATION_CONFIG.autoExtractOnSessionEnd);
    assertEqual(config.minSessionLength, DEFAULT_ACTIVATION_CONFIG.minSessionLength);
  });

  await test('allows configuration updates', () => {
    const mgr = new ActivationManager();
    mgr.setConfig({ minSessionLength: 10 });

    const config = mgr.getConfig();
    assertEqual(config.minSessionLength, 10);
  });

  await test('createActivationManager factory', () => {
    const mgr = createActivationManager({ autoExtractOnSessionEnd: true });
    assertEqual(mgr.getConfig().autoExtractOnSessionEnd, true);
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

    await testRegistry.execute('extraction:before', {
      event: 'extraction:before',
      trajectory: createTestTrajectory(),
    } as ExtractionHookContext);

    assertTrue(logs.some((l) => l.includes('extraction:before')));
  });

  suite('Built-in Hooks - Extraction Validation:');

  await test('createExtractionValidationHook validates min turns', async () => {
    const validationHook = createExtractionValidationHook({ minTurns: 5 });
    const testRegistry = new HookRegistry();
    testRegistry.register(validationHook);

    const shortTrajectory = createTestTrajectory({
      turns: [
        { index: 0, role: 'user', content: 'Hi' },
        { index: 1, role: 'assistant', content: 'Hello' },
      ],
    });

    const result = await testRegistry.execute('extraction:before', {
      event: 'extraction:before',
      trajectory: shortTrajectory,
    } as ExtractionHookContext);

    assertTrue(result.aborted);
    assertTrue(result.results[0].result.message!.includes('too short'));
  });

  await test('createExtractionValidationHook validates tool use', async () => {
    const validationHook = createExtractionValidationHook({ requireToolUse: true });
    const testRegistry = new HookRegistry();
    testRegistry.register(validationHook);

    const noToolTrajectory = createTestTrajectory({
      turns: [
        { index: 0, role: 'user', content: 'Hi' },
        { index: 1, role: 'assistant', content: 'Hello' },
      ],
    });

    const result = await testRegistry.execute('extraction:before', {
      event: 'extraction:before',
      trajectory: noToolTrajectory,
    } as ExtractionHookContext);

    assertTrue(result.aborted);
    assertTrue(result.results[0].result.message!.includes('no tool usage'));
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
      event: 'extraction:before',
      trajectory: createTestTrajectory(),
      invocationId: 'test',
      timestamp: new Date(),
    } as ExtractionHookContext);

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
      event: 'extraction:before',
      trajectory: createTestTrajectory(),
      invocationId: 'test',
      timestamp: new Date(),
    } as ExtractionHookContext);

    assertArrayLength(results, 1);
  });

  await test('conditionalHook respects filter', async () => {
    let executed = false;

    const conditional = conditionalHook(
      (ctx) => ctx.event === 'extraction:after',
      async () => {
        executed = true;
        return { continue: true };
      }
    );

    // Should not run
    await conditional({
      event: 'extraction:before',
      trajectory: createTestTrajectory(),
      invocationId: 'test',
      timestamp: new Date(),
    } as ExtractionHookContext);
    assertFalse(executed);

    // Should run
    await conditional({
      event: 'extraction:after',
      trajectory: createTestTrajectory(),
      invocationId: 'test',
      timestamp: new Date(),
    } as ExtractionHookContext);
    assertTrue(executed);
  });

  // ==========================================================================
  // ActivationManager - Additional Tests
  // ==========================================================================

  suite('ActivationManager - Pattern Matching:');

  await test('processMessage detects trigger patterns', async () => {
    const mgr = new ActivationManager({
      minSessionLength: 1,
      minConfidence: 0,
      activationCooldown: 0,
      triggerPatterns: ['fixed the issue', 'problem solved'],
    });

    let activated = false;
    mgr.onActivate(async () => {
      activated = true;
    });

    mgr.startSession();

    // Should trigger on pattern match
    await mgr.processMessage(
      'assistant',
      'I fixed the issue! The code should work now.',
      createTestTrajectory()
    );

    assertTrue(activated);
  });

  await test('processMessage ignores non-matching content', async () => {
    const mgr = new ActivationManager({
      minSessionLength: 1,
      minConfidence: 0,
      triggerPatterns: ['fixed the issue'],
    });

    let activated = false;
    mgr.onActivate(async () => {
      activated = true;
    });

    mgr.startSession();

    // Should not trigger - no matching pattern
    await mgr.processMessage(
      'assistant',
      'Let me look at the code.',
      createTestTrajectory()
    );

    assertFalse(activated);
  });

  await test('processMessage only triggers on assistant messages', async () => {
    const mgr = new ActivationManager({
      minSessionLength: 1,
      minConfidence: 0,
      activationCooldown: 0,
      triggerPatterns: ['fixed the issue'],
    });

    let activated = false;
    mgr.onActivate(async () => {
      activated = true;
    });

    mgr.startSession();

    // User message should not trigger even with matching pattern
    await mgr.processMessage(
      'user',
      'I fixed the issue myself',
      createTestTrajectory()
    );

    assertFalse(activated);
  });

  suite('ActivationManager - Cooldown:');

  await test('enforces cooldown between activations', async () => {
    const mgr = new ActivationManager({
      minSessionLength: 1,
      minConfidence: 0,
      activationCooldown: 10000, // 10 seconds
      maxExtractionsPerSession: 10,
    });

    mgr.startSession();
    const trajectory = createTestTrajectory();

    // First activation
    await mgr.manualActivate(trajectory);

    // Check should fail due to cooldown
    const result = mgr.checkActivation(trajectory, 'manual');
    assertFalse(result.shouldActivate);
    assertTrue(result.reason.includes('Cooldown'));
  });

  suite('ActivationManager - Auto-Extract:');

  await test('auto-extracts on session end when enabled', async () => {
    const mgr = new ActivationManager({
      autoExtractOnSessionEnd: true,
      minSessionLength: 1,
      minConfidence: 0,
      activationCooldown: 0,
    });

    let activated = false;
    mgr.onActivate(async () => {
      activated = true;
    });

    mgr.startSession();
    await mgr.endSession(createTestTrajectory());

    assertTrue(activated);
  });

  await test('does not auto-extract when disabled', async () => {
    const mgr = new ActivationManager({
      autoExtractOnSessionEnd: false,
      minSessionLength: 1,
      minConfidence: 0,
    });

    let activated = false;
    mgr.onActivate(async () => {
      activated = true;
    });

    mgr.startSession();
    await mgr.endSession(createTestTrajectory());

    assertFalse(activated);
  });

  await test('does not auto-extract without trajectory', async () => {
    const mgr = new ActivationManager({
      autoExtractOnSessionEnd: true,
    });

    let activated = false;
    mgr.onActivate(async () => {
      activated = true;
    });

    mgr.startSession();
    await mgr.endSession(); // No trajectory

    assertFalse(activated);
  });

  suite('ActivationManager - State Management:');

  await test('reset clears state', () => {
    const mgr = new ActivationManager();
    mgr.startSession();

    mgr.reset();

    const state = mgr.getState();
    assertEqual(state.sessionActivations, 0);
    assertEqual(state.pendingExtractions.length, 0);
  });

  await test('endSession without active session', async () => {
    const mgr = new ActivationManager();

    const result = await mgr.endSession();
    assertFalse(result.shouldActivate);
    assertTrue(result.reason.includes('No active session'));
  });

  // ==========================================================================
  // Additional Built-in Hooks Tests
  // ==========================================================================

  suite('Built-in Hooks - Extraction Enrichment:');

  await test('createExtractionEnrichmentHook adds timestamp', async () => {
    const enrichmentHook = createExtractionEnrichmentHook({ addTimestamp: true });
    const testRegistry = new HookRegistry();
    testRegistry.register(enrichmentHook);

    const context = {
      event: 'extraction:after' as const,
      trajectory: createTestTrajectory(),
      result: { skill: createTestSkill() },
    };

    const result = await testRegistry.execute('extraction:after', context);

    assertTrue(result.allPassed);
  });

  await test('createExtractionEnrichmentHook adds session info', async () => {
    const enrichmentHook = createExtractionEnrichmentHook({ addSessionInfo: true });
    const testRegistry = new HookRegistry();
    testRegistry.register(enrichmentHook);

    const context = {
      event: 'extraction:after' as const,
      trajectory: createTestTrajectory(),
      result: { skill: createTestSkill() },
    };

    const result = await testRegistry.execute('extraction:after', context);

    assertTrue(result.allPassed);
  });

  await test('createExtractionEnrichmentHook adds custom metadata', async () => {
    const enrichmentHook = createExtractionEnrichmentHook({
      customMetadata: { source: 'test', version: '1.0' },
    });
    const testRegistry = new HookRegistry();
    testRegistry.register(enrichmentHook);

    const context = {
      event: 'extraction:after' as const,
      trajectory: createTestTrajectory(),
      result: { skill: createTestSkill() },
    };

    const result = await testRegistry.execute('extraction:after', context);

    assertTrue(result.allPassed);
  });

  suite('Built-in Hooks - Quality:');

  await test('createQualityLoggingHook logs failed gates', async () => {
    const failedGates: string[] = [];
    const qualityHook = createQualityLoggingHook((skillId, gates) => {
      failedGates.push(...gates);
    });

    const testRegistry = new HookRegistry();
    testRegistry.register(qualityHook);

    const context = {
      event: 'quality:failed' as const,
      skill: createTestSkill(),
      results: [
        { gateName: 'reusability', passed: false, reason: 'Too specific' },
        { gateName: 'non-trivial', passed: true, reason: '' },
      ],
    };

    await testRegistry.execute('quality:failed', context);

    assertTrue(failedGates.includes('reusability'));
  });

  suite('Built-in Hooks - Validation Success:');

  await test('createExtractionValidationHook passes valid trajectory', async () => {
    const validationHook = createExtractionValidationHook({
      minTurns: 2,
      requireToolUse: false,
    });
    const testRegistry = new HookRegistry();
    testRegistry.register(validationHook);

    const result = await testRegistry.execute('extraction:before', {
      event: 'extraction:before',
      trajectory: createTestTrajectory(),
    } as ExtractionHookContext);

    assertFalse(result.aborted);
    assertTrue(result.allPassed);
  });

  await test('createExtractionValidationHook validates success requirement', async () => {
    const validationHook = createExtractionValidationHook({ requireSuccess: true });
    const testRegistry = new HookRegistry();
    testRegistry.register(validationHook);

    const failedTrajectory = createTestTrajectory({
      outcome: { success: false },
    });

    const result = await testRegistry.execute('extraction:before', {
      event: 'extraction:before',
      trajectory: failedTrajectory,
    } as ExtractionHookContext);

    assertTrue(result.aborted);
    assertTrue(result.results[0].result.message!.includes('not end successfully'));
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

  // ==========================================================================
  // HookRegistry - Additional Tests
  // ==========================================================================

  suite('HookRegistry - Edge Cases:');

  await test('executeWithTransform applies modifications', async () => {
    const testRegistry = new HookRegistry();

    testRegistry.register({
      name: 'modifier',
      events: 'extraction:before',
      handler: async () => ({
        continue: true,
        modified: { transformed: true },
      }),
    });

    const { result, data } = await testRegistry.executeWithTransform(
      'extraction:before',
      {
        event: 'extraction:before',
        trajectory: createTestTrajectory(),
      } as ExtractionHookContext,
      { original: true }
    );

    assertTrue(result.allPassed);
    assertEqual((data as { transformed: boolean }).transformed, true);
  });

  await test('execute returns timing information', async () => {
    const testRegistry = new HookRegistry();

    testRegistry.register({
      name: 'slow-hook',
      events: 'extraction:before',
      handler: async () => {
        await new Promise((r) => setTimeout(r, 10));
        return { continue: true };
      },
    });

    const result = await testRegistry.execute('extraction:before', {
      event: 'extraction:before',
      trajectory: createTestTrajectory(),
    } as ExtractionHookContext);

    assertTrue(result.totalDuration >= 10);
    assertTrue(result.results[0].duration >= 10);
  });

  await test('disabled hooks are not listed for event', () => {
    const testRegistry = new HookRegistry();

    const id = testRegistry.register({
      name: 'disabled-hook',
      events: 'extraction:before',
      handler: async () => ({ continue: true }),
    });

    testRegistry.disable(id);

    const hooks = testRegistry.listForEvent('extraction:before');
    assertArrayLength(hooks, 0);
  });

  await test('enable/disable returns false for non-existent hook', () => {
    const testRegistry = new HookRegistry();

    assertFalse(testRegistry.enable('non-existent-id'));
    assertFalse(testRegistry.disable('non-existent-id'));
  });

  await test('execute with no hooks for event', async () => {
    const testRegistry = new HookRegistry();

    const result = await testRegistry.execute('extraction:after', {
      event: 'extraction:after',
      trajectory: createTestTrajectory(),
    } as ExtractionHookContext);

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
