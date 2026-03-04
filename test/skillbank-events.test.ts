import { describe, it, expect } from 'vitest';
/**
 * SkillBank Event System Tests
 * Tests for the enhanced event system in SkillBank
 */

import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

import { SkillBank, createSkillBank } from '../src/skill-bank.js';
import type { Skill, SkillTreeEvent } from '../src/types.js';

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

// Test directory
const TEST_DIR = path.join(os.tmpdir(), `skill-tree-events-test-${Date.now()}`);

// Helper to create test skills
function createTestSkill(overrides: Partial<Skill> = {}): Skill {
  const id = overrides.id || `test-skill-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return {
    id,
    name: overrides.name || 'Test Skill',
    version: '1.0.0',
    description: 'A test skill',
    problem: 'Test problem description',
    triggerConditions: [],
    solution: 'Test solution',
    verification: 'Test verification',
    examples: [],
    author: 'test-author',
    tags: ['test'],
    createdAt: new Date(),
    updatedAt: new Date(),
    status: 'active',
    metrics: {
      usageCount: 0,
      successRate: 0.8,
      feedbackScores: [],
    },
    source: {
      type: 'extracted',
      sessionId: 'test-session',
      importedAt: new Date(),
    },
    ...overrides,
  };
}

// Setup and teardown
function setup() {
  if (!fs.existsSync(TEST_DIR)) {
    fs.mkdirSync(TEST_DIR, { recursive: true });
  }
}

function cleanup() {
  if (fs.existsSync(TEST_DIR)) {
    fs.rmSync(TEST_DIR, { recursive: true, force: true });
  }
}

async function runTests() {
  console.log('========================================');
  console.log('SkillBank Event System Tests');
  console.log('========================================');

  // ==========================================================================
  // Basic Event Subscription
  // ==========================================================================

  console.log('\nBasic Event Subscription:');

  await test('on() subscribes to events and returns unsubscribe function', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const events: SkillTreeEvent[] = [];
    const unsubscribe = skillBank.on((event) => {
      events.push(event);
    });

    // Trigger an event
    const skill = createTestSkill();
    await skillBank.saveSkill(skill);

    // Should have received event
    assertEqual(events.length, 1);
    assertEqual(events[0].type, 'skill:created');

    // Unsubscribe
    unsubscribe();

    // Save another skill
    const skill2 = createTestSkill();
    await skillBank.saveSkill(skill2);

    // Should not receive more events after unsubscribe
    assertEqual(events.length, 1);

    cleanup();
  });

  await test('off() removes event handler', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const events: SkillTreeEvent[] = [];
    const handler = (event: SkillTreeEvent) => {
      events.push(event);
    };

    skillBank.on(handler);

    // Trigger event
    await skillBank.saveSkill(createTestSkill());
    assertEqual(events.length, 1);

    // Remove handler using off()
    skillBank.off(handler);

    // Trigger another event
    await skillBank.saveSkill(createTestSkill());

    // Should not receive
    assertEqual(events.length, 1);

    cleanup();
  });

  await test('multiple handlers receive events', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const events1: SkillTreeEvent[] = [];
    const events2: SkillTreeEvent[] = [];
    const events3: SkillTreeEvent[] = [];

    skillBank.on((event) => events1.push(event));
    skillBank.on((event) => events2.push(event));
    skillBank.on((event) => events3.push(event));

    await skillBank.saveSkill(createTestSkill());

    assertEqual(events1.length, 1);
    assertEqual(events2.length, 1);
    assertEqual(events3.length, 1);

    cleanup();
  });

  // ==========================================================================
  // Typed Event Subscription
  // ==========================================================================

  console.log('\nTyped Event Subscription:');

  await test('on() with filtering subscribes to specific event type', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const createdEvents: SkillTreeEvent[] = [];
    const updatedEvents: SkillTreeEvent[] = [];

    skillBank.on((event) => {
      if (event.type === 'skill:created') createdEvents.push(event);
    });

    skillBank.on((event) => {
      if (event.type === 'skill:updated') updatedEvents.push(event);
    });

    // Create a skill
    const skill = createTestSkill();
    await skillBank.saveSkill(skill);

    // Should trigger created
    assertEqual(createdEvents.length, 1);
    assertEqual(updatedEvents.length, 0);

    // Update the skill
    skill.name = 'Updated Name';
    await skillBank.saveSkill(skill);

    // Should trigger updated
    assertEqual(createdEvents.length, 1);
    assertEqual(updatedEvents.length, 1);

    cleanup();
  });

  await test('on() returns unsubscribe function', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const events: SkillTreeEvent[] = [];
    const unsubscribe = skillBank.on((event) => {
      if (event.type === 'skill:created') events.push(event);
    });

    await skillBank.saveSkill(createTestSkill());
    assertEqual(events.length, 1);

    unsubscribe();

    await skillBank.saveSkill(createTestSkill());
    assertEqual(events.length, 1); // No new event

    cleanup();
  });

  await test('on() receives event data', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    let receivedSkill: Skill | null = null;

    skillBank.on((event) => {
      if (event.type === 'skill:created') {
        receivedSkill = event.skill;
      }
    });

    const skill = createTestSkill({ name: 'Test Event Skill' });
    await skillBank.saveSkill(skill);

    assert(receivedSkill !== null, 'Should receive skill');
    assertEqual(receivedSkill!.name, 'Test Event Skill');

    cleanup();
  });

  // ==========================================================================
  // Event Handler Count
  // ==========================================================================

  console.log('\nEvent Handler Count:');

  await test('getEventHandlerCount returns correct count', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    assertEqual(skillBank.getEventHandlerCount(), 0);

    const unsub1 = skillBank.on(() => {});
    assertEqual(skillBank.getEventHandlerCount(), 1);

    const unsub2 = skillBank.on(() => {});
    assertEqual(skillBank.getEventHandlerCount(), 2);

    const unsub3 = skillBank.on(() => {});
    assertEqual(skillBank.getEventHandlerCount(), 3);

    unsub1();
    assertEqual(skillBank.getEventHandlerCount(), 2);

    unsub2();
    unsub3();
    assertEqual(skillBank.getEventHandlerCount(), 0);

    cleanup();
  });

  // ==========================================================================
  // Event Types
  // ==========================================================================

  console.log('\nEvent Types:');

  await test('skill:created event is emitted on new skill', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    let eventReceived = false;
    skillBank.on((event) => {
      if (event.type === 'skill:created') eventReceived = true;
    });

    await skillBank.saveSkill(createTestSkill());

    assert(eventReceived, 'Should receive created event');

    cleanup();
  });

  await test('skill:updated event is emitted on skill update', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const skill = createTestSkill();
    await skillBank.saveSkill(skill);

    let eventReceived = false;
    let previousVersion: string | undefined;

    skillBank.on((event) => {
      if (event.type === 'skill:updated') {
        eventReceived = true;
        previousVersion = event.previousVersion;
      }
    });

    skill.name = 'Updated Name';
    await skillBank.saveSkill(skill);

    assert(eventReceived, 'Should receive updated event');
    assertEqual(previousVersion, '1.0.0');

    cleanup();
  });

  await test('skill:deleted event is emitted on skill deletion', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const skill = createTestSkill();
    await skillBank.saveSkill(skill);

    let eventReceived = false;
    let deletedSkillId: string | undefined;

    skillBank.on((event) => {
      if (event.type === 'skill:deleted') {
        eventReceived = true;
        deletedSkillId = event.skillId;
      }
    });

    await skillBank.deleteSkill(skill.id);

    assert(eventReceived, 'Should receive deleted event');
    assertEqual(deletedSkillId, skill.id);

    cleanup();
  });

  await test('skill:deprecated event is emitted on deprecation', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const skill = createTestSkill();
    await skillBank.saveSkill(skill);

    let eventReceived = false;
    let deprecatedSkillId: string | undefined;

    skillBank.on((event) => {
      if (event.type === 'skill:deprecated') {
        eventReceived = true;
        deprecatedSkillId = event.skillId;
      }
    });

    await skillBank.deprecateSkill(skill.id);

    assert(eventReceived, 'Should receive deprecated event');
    assertEqual(deprecatedSkillId, skill.id);

    cleanup();
  });

  // ==========================================================================
  // saveSkill Method
  // ==========================================================================

  console.log('\nsaveSkill Method:');

  await test('saveSkill creates new skill and emits event', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    let eventType: string | undefined;
    skillBank.on((event) => {
      eventType = event.type;
    });

    const skill = createTestSkill();
    await skillBank.saveSkill(skill);

    const result = await skillBank.getSkill(skill.id);
    assert(result !== null, 'Should have saved skill');
    assertEqual(result!.id, skill.id);
    assertEqual(eventType, 'skill:created');

    cleanup();
  });

  await test('saveSkill updates existing skill and emits event', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    // First save
    const skill = createTestSkill();
    await skillBank.saveSkill(skill);

    const events: string[] = [];
    skillBank.on((event) => {
      events.push(event.type);
    });

    // Second save (update)
    skill.name = 'Updated Name';
    await skillBank.saveSkill(skill);

    const result = await skillBank.getSkill(skill.id);
    assertEqual(result!.name, 'Updated Name');
    assertEqual(events[0], 'skill:updated');

    cleanup();
  });

  await test('saveSkill sets timestamps correctly', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const skill = createTestSkill();
    delete (skill as any).createdAt; // Remove createdAt to test auto-setting

    await skillBank.saveSkill(skill);

    const result = await skillBank.getSkill(skill.id);
    assert(result!.createdAt !== undefined, 'Should have createdAt');
    assert(result!.updatedAt !== undefined, 'Should have updatedAt');

    cleanup();
  });

  // ==========================================================================
  // Error Handling in Event Handlers
  // ==========================================================================

  console.log('\nError Handling in Event Handlers:');

  await test('event handler errors do not break other handlers', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const events1: SkillTreeEvent[] = [];
    const events2: SkillTreeEvent[] = [];

    skillBank.on(() => {
      throw new Error('Handler 1 error');
    });

    skillBank.on((event) => {
      events2.push(event);
    });

    skillBank.on((event) => {
      events1.push(event);
    });

    await skillBank.saveSkill(createTestSkill());

    // Both working handlers should receive events despite error in first
    assertEqual(events1.length, 1);
    assertEqual(events2.length, 1);

    cleanup();
  });

  await test('event handler errors are logged but not thrown', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    skillBank.on(() => {
      throw new Error('Test error');
    });

    // Should not throw
    let didThrow = false;
    try {
      await skillBank.saveSkill(createTestSkill());
    } catch {
      didThrow = true;
    }

    assert(!didThrow, 'Should not throw');

    cleanup();
  });

  // ==========================================================================
  // Storage Access
  // ==========================================================================

  console.log('\nStorage Access:');

  await test('getStorage returns storage adapter', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const storage = skillBank.getStorage();

    assert(storage !== null, 'Storage should not be null');
    assert(typeof storage.saveSkill === 'function', 'Should have saveSkill');
    assert(typeof storage.getSkill === 'function', 'Should have getSkill');
    assert(typeof storage.listSkills === 'function', 'Should have listSkills');

    cleanup();
  });

  await test('getStorage allows direct storage operations', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const storage = skillBank.getStorage();

    // Save directly through storage
    const skill = createTestSkill();
    await storage.saveSkill(skill);

    // Retrieve through SkillBank
    const retrieved = await skillBank.getSkill(skill.id);
    assert(retrieved !== null, 'Should retrieve skill');
    assertEqual(retrieved!.id, skill.id);

    cleanup();
  });

  // ==========================================================================
  // Event Order
  // ==========================================================================

  console.log('\nEvent Order:');

  await test('events are delivered in subscription order', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const order: number[] = [];

    skillBank.on(() => order.push(1));
    skillBank.on(() => order.push(2));
    skillBank.on(() => order.push(3));

    await skillBank.saveSkill(createTestSkill());

    assertEqual(order[0], 1);
    assertEqual(order[1], 2);
    assertEqual(order[2], 3);

    cleanup();
  });

  await test('on() handlers are called in subscription order', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const order: string[] = [];

    skillBank.on((event) => { if (event.type === 'skill:created') order.push('filtered-1'); });
    skillBank.on(() => order.push('generic'));
    skillBank.on((event) => { if (event.type === 'skill:created') order.push('filtered-2'); });

    await skillBank.saveSkill(createTestSkill());

    // Order should reflect subscription order
    assertEqual(order[0], 'filtered-1');
    assertEqual(order[1], 'generic');
    assertEqual(order[2], 'filtered-2');

    cleanup();
  });

  // ==========================================================================
  // Complex Scenarios
  // ==========================================================================

  console.log('\nComplex Scenarios:');

  await test('batch operations emit correct events', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const createdIds: string[] = [];
    skillBank.on((event) => {
      if (event.type === 'skill:created') createdIds.push(event.skill.id);
    });

    // Add multiple skills
    const skills = [
      createTestSkill({ id: 'skill-1' }),
      createTestSkill({ id: 'skill-2' }),
      createTestSkill({ id: 'skill-3' }),
    ];

    for (const skill of skills) {
      await skillBank.saveSkill(skill);
    }

    assertEqual(createdIds.length, 3);
    assert(createdIds.includes('skill-1'), 'Should include skill-1');
    assert(createdIds.includes('skill-2'), 'Should include skill-2');
    assert(createdIds.includes('skill-3'), 'Should include skill-3');

    cleanup();
  });

  await test('event handler can trigger additional events', async () => {
    setup();

    const skillBank = createSkillBank({ storage: { type: 'memory' } });
    await skillBank.initialize();

    const allEvents: string[] = [];

    skillBank.on((event) => {
      allEvents.push(event.type);
    });

    // When a skill is created, create another one
    // Note: The emit() method doesn't await async handlers, so we track completion
    let triggeredPromise: Promise<void> | null = null;
    skillBank.on(async (event) => {
      if (event.type === 'skill:created' && !triggeredPromise && event.skill.id === 'trigger-skill') {
        triggeredPromise = skillBank.saveSkill(createTestSkill({ id: 'triggered-skill' })).then(() => {});
      }
    });

    await skillBank.saveSkill(createTestSkill({ id: 'trigger-skill' }));

    // Wait for the triggered async handler to complete
    if (triggeredPromise) {
      await triggeredPromise;
    }

    // Should have two created events
    assertEqual(allEvents.filter(e => e === 'skill:created').length, 2);

    cleanup();
  });

  // Cleanup after all tests
  cleanup();

  // Print summary
  console.log('\n========================================');
  console.log(`${passedCount} passed, ${testCount - passedCount} failed`);
  console.log('========================================');
  return testCount === passedCount ? 0 : 1;
}

describe('Skillbank Events', () => {
  it('passes all tests', { timeout: 60000 }, async () => {
    const result = await runTests();
    if (typeof result === 'number') {
      expect(result).toBe(0);
    }
  });
});
