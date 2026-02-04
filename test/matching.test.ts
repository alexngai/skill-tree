import { describe, it, expect } from 'vitest';
/**
 * Tests for semantic matching module
 */

import {
  SemanticMatcher,
  SimpleHashEmbedding,
  OpenAIEmbedding,
  VoyageEmbedding,
  cosineSimilarity,
  euclideanDistance,
  type Skill,
  type MatchContext,
  MemoryStorageAdapter,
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

function assertLessThanOrEqual(actual: number, expected: number, message?: string) {
  if (actual > expected) {
    throw new Error(message || `Expected ${actual} <= ${expected}`);
  }
}

function assertThrows(fn: () => void, expectedMessage?: string) {
  let threw = false;
  let message = '';
  try {
    fn();
  } catch (error) {
    threw = true;
    message = (error as Error).message;
  }
  if (!threw) {
    throw new Error('Expected function to throw');
  }
  if (expectedMessage && !message.includes(expectedMessage)) {
    throw new Error(`Expected error message to include "${expectedMessage}", got "${message}"`);
  }
}

function assertClose(actual: number, expected: number, tolerance: number = 0.00001) {
  if (Math.abs(actual - expected) > tolerance) {
    throw new Error(`Expected ${actual} to be close to ${expected} (tolerance: ${tolerance})`);
  }
}

// Helper to create test skills
function createTestSkill(overrides: Partial<Skill> = {}): Skill {
  return {
    id: `skill-${Math.random().toString(36).slice(2, 8)}`,
    name: 'Test Skill',
    description: 'A test skill for unit testing',
    problem: 'Test problem description',
    solution: 'Test solution description',
    triggerConditions: [
      { type: 'keyword', value: 'test' },
    ],
    tags: ['test', 'unit-test'],
    version: '1.0.0',
    status: 'active',
    examples: [],
    metrics: {
      successCount: 0,
      failureCount: 0,
      lastUsed: undefined,
      averageConfidence: 0,
    },
    source: {
      type: 'manual',
      extractedAt: new Date(),
    },
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

async function runTests() {
  console.log('\nSimpleHashEmbedding:');

  const provider = new SimpleHashEmbedding();

  await test('has correct properties', () => {
    assertEqual(provider.name, 'simple-hash');
    assertEqual(provider.dimensions, 64);
  });

  await test('generates embeddings of correct dimension', async () => {
    const embedding = await provider.embed('test text');
    assertEqual(embedding.length, 64);
  });

  await test('generates normalized embeddings', async () => {
    const embedding = await provider.embed('test text');
    const magnitude = Math.sqrt(embedding.reduce((sum, v) => sum + v * v, 0));
    assertClose(magnitude, 1, 0.00001);
  });

  await test('generates similar embeddings for similar text', async () => {
    const e1 = await provider.embed('typescript error handling');
    const e2 = await provider.embed('typescript error handler');
    const e3 = await provider.embed('completely different topic');

    const sim12 = cosineSimilarity(e1, e2);
    const sim13 = cosineSimilarity(e1, e3);

    assertGreaterThan(sim12, sim13);
  });

  await test('batch embeds multiple texts', async () => {
    const texts = ['text one', 'text two', 'text three'];
    const embeddings = await provider.embedBatch(texts);

    assertEqual(embeddings.length, 3);
    embeddings.forEach((e) => {
      assertEqual(e.length, 64);
    });
  });

  console.log('\ncosineSimilarity:');

  await test('returns 1 for identical vectors', () => {
    const v = [1, 2, 3, 4, 5];
    assertClose(cosineSimilarity(v, v), 1);
  });

  await test('returns 0 for orthogonal vectors', () => {
    const v1 = [1, 0, 0];
    const v2 = [0, 1, 0];
    assertClose(cosineSimilarity(v1, v2), 0);
  });

  await test('returns -1 for opposite vectors', () => {
    const v1 = [1, 2, 3];
    const v2 = [-1, -2, -3];
    assertClose(cosineSimilarity(v1, v2), -1);
  });

  await test('throws for mismatched dimensions', () => {
    assertThrows(() => cosineSimilarity([1, 2], [1, 2, 3]), 'same length');
  });

  await test('handles zero vectors', () => {
    const v1 = [0, 0, 0];
    const v2 = [1, 2, 3];
    assertEqual(cosineSimilarity(v1, v2), 0);
  });

  console.log('\neuclideanDistance:');

  await test('returns 0 for identical vectors', () => {
    const v = [1, 2, 3];
    assertEqual(euclideanDistance(v, v), 0);
  });

  await test('calculates correct distance', () => {
    const v1 = [0, 0, 0];
    const v2 = [3, 4, 0];
    assertEqual(euclideanDistance(v1, v2), 5);
  });

  await test('throws for mismatched dimensions', () => {
    assertThrows(() => euclideanDistance([1, 2], [1, 2, 3]), 'same length');
  });

  console.log('\nSemanticMatcher - findMatches:');

  const skills = [
    createTestSkill({
      id: 'typescript-error',
      name: 'TypeScript Error Handling',
      description: 'Handle TypeScript compilation errors',
      problem: 'TypeScript shows type errors',
      solution: 'Fix type annotations',
      tags: ['typescript', 'errors', 'types'],
      triggerConditions: [
        { type: 'keyword', value: 'typescript' },
        { type: 'keyword', value: 'type error' },
      ],
    }),
    createTestSkill({
      id: 'react-hooks',
      name: 'React Hooks Best Practices',
      description: 'Using React hooks correctly',
      problem: 'Hooks called in wrong order',
      solution: 'Follow rules of hooks',
      tags: ['react', 'hooks', 'frontend'],
      triggerConditions: [
        { type: 'keyword', value: 'react' },
        { type: 'keyword', value: 'hooks' },
      ],
    }),
    createTestSkill({
      id: 'git-merge',
      name: 'Git Merge Conflicts',
      description: 'Resolving git merge conflicts',
      problem: 'Merge conflicts during git merge',
      solution: 'Manually resolve conflicts',
      tags: ['git', 'merge', 'conflicts'],
      triggerConditions: [
        { type: 'keyword', value: 'git' },
        { type: 'keyword', value: 'merge conflict' },
      ],
    }),
  ];

  const matcher = new SemanticMatcher({
    similarityThreshold: 0.3,
    maxResults: 5,
  });

  await test('finds matching skills by query', async () => {
    const results = await matcher.findMatches('typescript error', skills);
    assertGreaterThan(results.length, 0);
    assertEqual(results[0].skill.id, 'typescript-error');
    assertGreaterThan(results[0].similarity, 0);
  });

  await test('respects similarity threshold', async () => {
    const strictMatcher = new SemanticMatcher({
      similarityThreshold: 0.99,
    });

    const results = await strictMatcher.findMatches(
      'completely unrelated query xyz abc',
      skills
    );

    assertEqual(results.length, 0);
  });

  await test('respects maxResults', async () => {
    const limitedMatcher = new SemanticMatcher({
      maxResults: 1,
      similarityThreshold: 0.1,
    });

    const results = await limitedMatcher.findMatches('code', skills);
    assertLessThanOrEqual(results.length, 1);
  });

  await test('sorts results by similarity descending', async () => {
    const results = await matcher.findMatches('typescript types', skills, {
      threshold: 0.1,
    });

    if (results.length > 1) {
      for (let i = 1; i < results.length; i++) {
        assertTrue(results[i - 1].similarity >= results[i].similarity);
      }
    }
  });

  await test('identifies matched fields', async () => {
    const results = await matcher.findMatches('typescript', skills);
    const tsResult = results.find((r) => r.skill.id === 'typescript-error');
    assertTrue(tsResult !== undefined);
    assertTrue(tsResult!.matchedFields!.includes('tags'));
  });

  console.log('\nSemanticMatcher - findByContext:');

  await test('finds skills by problem description', async () => {
    const context: MatchContext = {
      problemDescription: 'I have TypeScript type errors in my code',
    };

    const results = await matcher.findByContext(context, skills);
    assertGreaterThan(results.length, 0);
    assertEqual(results[0].skill.id, 'typescript-error');
  });

  await test('finds skills by error message', async () => {
    const context: MatchContext = {
      errorMessage: 'Cannot find module react-hooks',
    };

    // Use lower threshold since SimpleHashEmbedding is not semantic
    const results = await matcher.findByContext(context, skills, { threshold: 0.1 });
    assertGreaterThan(results.length, 0);
  });

  await test('finds skills by keywords', async () => {
    const context: MatchContext = {
      keywords: ['git', 'merge', 'conflict'],
    };

    const results = await matcher.findByContext(context, skills);
    assertGreaterThan(results.length, 0);
    assertEqual(results[0].skill.id, 'git-merge');
  });

  await test('finds skills by technologies', async () => {
    const context: MatchContext = {
      technologies: ['react', 'typescript'],
    };

    const results = await matcher.findByContext(context, skills);
    assertGreaterThan(results.length, 0);
  });

  await test('extracts identifiers from code snippets', async () => {
    const context: MatchContext = {
      codeSnippet: `
        function handleTypeError(error: TypeError) {
          console.log(error.message);
        }
      `,
    };

    // Use lower threshold since SimpleHashEmbedding is not semantic
    const results = await matcher.findByContext(context, skills, { threshold: 0.1 });
    assertGreaterThan(results.length, 0);
  });

  console.log('\nSemanticMatcher - findSimilar:');

  await test('finds skills similar to a given skill', async () => {
    const results = await matcher.findSimilar(skills[0], skills);
    assertTrue(results.every((r) => r.skill.id !== skills[0].id));
  });

  await test('includes self if excludeSelf is false', async () => {
    const results = await matcher.findSimilar(skills[0], skills, {
      excludeSelf: false,
      threshold: 0.1,
    });

    assertTrue(results.some((r) => r.skill.id === skills[0].id));
  });

  console.log('\nSemanticMatcher - findForTrajectory:');

  await test('finds skills relevant to a trajectory', async () => {
    const trajectory = {
      turns: [
        { role: 'user', content: 'I have a TypeScript error' },
        { role: 'assistant', content: 'Let me help with that' },
        { role: 'user', content: 'error: Type string is not assignable' },
      ],
    };

    // Use lower threshold since SimpleHashEmbedding is not semantic
    const results = await matcher.findForTrajectory(trajectory, skills, { threshold: 0.1 });
    assertGreaterThan(results.length, 0);
  });

  await test('extracts error messages from trajectory', async () => {
    const trajectory = {
      turns: [
        { role: 'assistant', content: 'Running git merge...' },
        { role: 'assistant', content: 'error: CONFLICT (content): Merge conflict in file.ts' },
      ],
    };

    // Use lower threshold since SimpleHashEmbedding is not semantic
    const results = await matcher.findForTrajectory(trajectory, skills, { threshold: 0.1 });
    assertGreaterThan(results.length, 0);
  });

  console.log('\nSemanticMatcher - indexing:');

  await test('pre-computes embeddings for all skills', async () => {
    const testMatcher = new SemanticMatcher();
    await testMatcher.indexSkills(skills);

    const stats = testMatcher.getCacheStats();
    assertEqual(stats.size, skills.length);
  });

  await test('caches embeddings after indexing', async () => {
    const testMatcher = new SemanticMatcher();
    await testMatcher.indexSkills(skills);

    const stats = testMatcher.getCacheStats();
    assertTrue(stats.skills.includes(`${skills[0].id}@${skills[0].version}`));
  });

  await test('indexes skills from storage adapter', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    for (const skill of skills) {
      await storage.saveSkill(skill);
    }

    const testMatcher = new SemanticMatcher();
    const count = await testMatcher.indexFromStorage(storage);

    assertEqual(count, skills.length);
    assertEqual(testMatcher.getCacheStats().size, skills.length);
  });

  console.log('\nSemanticMatcher - cache management:');

  await test('clears cache', async () => {
    const testMatcher = new SemanticMatcher();
    await testMatcher.indexSkills(skills);
    assertEqual(testMatcher.getCacheStats().size, skills.length);

    testMatcher.clearCache();
    assertEqual(testMatcher.getCacheStats().size, 0);
  });

  await test('clears cache when provider changes', async () => {
    const testMatcher = new SemanticMatcher();
    await testMatcher.indexSkills(skills);
    assertEqual(testMatcher.getCacheStats().size, skills.length);

    testMatcher.setConfig({ embeddingProvider: new SimpleHashEmbedding() });
    assertEqual(testMatcher.getCacheStats().size, 0);
  });

  await test('clears cache when embedding fields change', async () => {
    const testMatcher = new SemanticMatcher();
    await testMatcher.indexSkills(skills);
    assertEqual(testMatcher.getCacheStats().size, skills.length);

    testMatcher.setConfig({ embeddingFields: ['name', 'description'] });
    assertEqual(testMatcher.getCacheStats().size, 0);
  });

  console.log('\nOpenAIEmbedding:');

  await test('requires API key', () => {
    assertThrows(() => new OpenAIEmbedding({}), 'API key is required');
  });

  await test('sets correct dimensions for text-embedding-3-small', () => {
    const openai = new OpenAIEmbedding({ apiKey: 'test-key' });
    assertEqual(openai.dimensions, 1536);
  });

  await test('sets correct dimensions for text-embedding-3-large', () => {
    const openai = new OpenAIEmbedding({
      apiKey: 'test-key',
      model: 'text-embedding-3-large',
    });
    assertEqual(openai.dimensions, 3072);
  });

  console.log('\nVoyageEmbedding:');

  await test('requires API key', () => {
    assertThrows(() => new VoyageEmbedding({}), 'API key is required');
  });

  await test('has correct properties', () => {
    const voyage = new VoyageEmbedding({ apiKey: 'test-key' });
    assertEqual(voyage.name, 'voyage');
    assertEqual(voyage.dimensions, 1024);
  });

  // Print summary
  console.log('\n' + '='.repeat(40));
  console.log(`${passed} passed, ${failed} failed`);
  console.log('='.repeat(40) + '\n');
  return failed > 0 ? 1 : 0;
}

describe('Matching', () => {
  it('passes all tests', { timeout: 60000 }, async () => {
    const result = await runTests();
    if (typeof result === 'number') {
      expect(result).toBe(0);
    }
  });
});
