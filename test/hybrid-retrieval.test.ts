import { describe, it, expect } from 'vitest';
/**
 * Tests for Tier 1 hybrid-retrieval scoring:
 *  - T1.1 field-weighted BM25 + dense (RRF/weighted fusion)
 *  - T1.2 indexing the skill BODY, not just name/description
 *  - T1.3 first-class abstain floor (minConfidence)
 */

import {
  MemoryStorageAdapter,
  LoadoutCompiler,
  SkillGraphServer,
  scoreSkillsHybrid,
  bm25Scores,
  cosineSimilarity,
  reciprocalRankFusion,
  type Skill,
  type ScoredSkill,
  type EmbeddingProvider,
} from '../src/index.js';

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
        console.log(`    ${error instanceof Error ? error.message : error}`);
      });
  }
  passed++;
  console.log(`  ✓ ${name}`);
}

function section(name: string) {
  console.log(`\n${name}`);
}

function createTestSkill(overrides: Partial<Skill> = {}): Skill {
  const id = overrides.id ?? `skill-${Math.random().toString(36).slice(2, 8)}`;
  return {
    id,
    name: overrides.name ?? `Test Skill ${id}`,
    version: '1.0.0',
    description: overrides.description ?? 'A test skill',
    instructions: overrides.instructions ?? 'Test problem\n\nTest solution\n\nTest verification',
    author: overrides.author ?? 'test',
    tags: overrides.tags ?? [],
    createdAt: new Date(),
    updatedAt: new Date(),
    status: overrides.status ?? 'active',
    relationships: overrides.relationships,
    serving: overrides.serving,
  };
}

function rank(scored: ScoredSkill[]): string[] {
  return scored.map((s) => s.skill.id);
}

async function runTests() {
  console.log('========================================');
  console.log('Hybrid Retrieval Tests (Tier 1)');
  console.log('========================================');

  // ===========================================================================
  // Primitives
  // ===========================================================================
  section('Primitives - cosineSimilarity');

  await test('identical vectors → 1', () => {
    if (Math.abs(cosineSimilarity([1, 2, 3], [1, 2, 3]) - 1) > 1e-9) {
      throw new Error('Expected 1 for identical vectors');
    }
  });

  await test('orthogonal vectors → 0', () => {
    if (Math.abs(cosineSimilarity([1, 0], [0, 1])) > 1e-9) {
      throw new Error('Expected 0 for orthogonal vectors');
    }
  });

  await test('degenerate (zero) vector → 0', () => {
    if (cosineSimilarity([0, 0], [1, 1]) !== 0) {
      throw new Error('Expected 0 for zero vector');
    }
  });

  section('Primitives - reciprocalRankFusion');

  await test('rewards items ranked high in multiple lists', () => {
    // 'a' is #1 in both lists → should win; 'c' only appears once.
    const fused = reciprocalRankFusion([['a', 'b', 'c'], ['a', 'c', 'd']], 60);
    const ordered = [...fused.entries()].sort((x, y) => y[1] - x[1]).map(([id]) => id);
    if (ordered[0] !== 'a') throw new Error(`Expected 'a' first, got ${ordered[0]}`);
    // 'a' contributes 1/61 + 1/61; 'c' contributes 1/63 + 1/62.
    if ((fused.get('a') ?? 0) <= (fused.get('c') ?? 0)) {
      throw new Error("'a' should outrank 'c'");
    }
  });

  // ===========================================================================
  // BM25 — body indexing (T1.2)
  // ===========================================================================
  section('BM25 - indexes the skill body (T1.2)');

  await test('a body-only term match scores > 0', () => {
    const skills = [
      createTestSkill({
        id: 'kafka',
        name: 'Streaming Helper',
        description: 'A helper skill',
        instructions: 'Configure consumer rebalancing and partition assignment for the broker.',
      }),
      createTestSkill({
        id: 'unrelated',
        name: 'Image Cropper',
        description: 'Crops images',
        instructions: 'Resize and crop bitmap images.',
      }),
    ];
    // Query terms ("partition", "rebalancing", "broker") appear ONLY in the body.
    const scores = bm25Scores('partition rebalancing broker assignment', skills);
    if ((scores.get('kafka') ?? 0) <= 0) {
      throw new Error('Body-only match should score > 0 (body must be indexed)');
    }
    if ((scores.get('kafka') ?? 0) <= (scores.get('unrelated') ?? 0)) {
      throw new Error('Body-relevant skill should outscore the unrelated one');
    }
  });

  await test('a name match outranks a body-only match for the same term (field weighting)', () => {
    const skills = [
      createTestSkill({ id: 'name-hit', name: 'Webhook Validator', description: 'x', instructions: 'unrelated text' }),
      createTestSkill({ id: 'body-hit', name: 'Misc Tool', description: 'x', instructions: 'this validates a webhook signature' }),
    ];
    const scores = bm25Scores('webhook', skills);
    if ((scores.get('name-hit') ?? 0) <= (scores.get('body-hit') ?? 0)) {
      throw new Error('Name field (weight 10) should outweigh body field (weight 5)');
    }
  });

  // ===========================================================================
  // scoreSkillsHybrid — fusion + dense
  // ===========================================================================
  section('scoreSkillsHybrid - lexical-only fallback');

  await test('returns absolute [0,1] scores sorted descending, no embedder', async () => {
    const skills = [
      createTestSkill({ id: 'match', name: 'Database Migration', instructions: 'run schema migrations safely' }),
      createTestSkill({ id: 'nomatch', name: 'Color Picker', instructions: 'pick a color' }),
    ];
    const scored = await scoreSkillsHybrid('how do I run a database migration', skills);
    if (rank(scored)[0] !== 'match') throw new Error(`Expected 'match' first, got ${rank(scored)[0]}`);
    for (const s of scored) {
      if (s.relevanceScore < 0 || s.relevanceScore > 1) {
        throw new Error(`Score out of [0,1]: ${s.relevanceScore}`);
      }
    }
    if ((scored.find((s) => s.skill.id === 'nomatch')?.relevanceScore ?? 1) > 0.05) {
      throw new Error('Irrelevant skill should score near 0 (absolute calibration)');
    }
  });

  await test('empty pool → empty result', async () => {
    const scored = await scoreSkillsHybrid('anything', []);
    if (scored.length !== 0) throw new Error('Expected empty result');
  });

  section('scoreSkillsHybrid - dense signal changes ranking');

  // Mock embedder: query and the "Zebra" skill share a vector; everything
  // else is orthogonal. This models a semantic match that lexical scoring
  // would miss entirely.
  const mockEmbedder: EmbeddingProvider = {
    async embed(texts: string[]): Promise<number[][]> {
      return texts.map((t) => (/zebra|striped mammal/i.test(t) ? [1, 0] : [0, 1]));
    },
  };

  await test('dense match (no lexical overlap) wins when embedder present', async () => {
    const skills = [
      // Lexically strong for the query, but the embedder treats it as orthogonal.
      createTestSkill({ id: 'lex', name: 'Striped Pattern', instructions: 'draw striped patterns' }),
      // Zero lexical overlap with "striped mammal", but the embedder aligns it.
      createTestSkill({ id: 'zebra', name: 'Zebra', instructions: 'about the animal' }),
    ];
    const query = 'striped mammal';

    const withoutEmbedder = await scoreSkillsHybrid(query, skills);
    const withEmbedder = await scoreSkillsHybrid(query, skills, { embedder: mockEmbedder });

    // Without dense, the lexical-overlap skill ('lex' shares "striped") leads.
    if (rank(withoutEmbedder)[0] !== 'lex') {
      throw new Error(`Lexical-only should rank 'lex' first, got ${rank(withoutEmbedder)[0]}`);
    }
    // With dense, the semantically-aligned 'zebra' takes the top spot.
    if (rank(withEmbedder)[0] !== 'zebra') {
      throw new Error(`Dense fusion should rank 'zebra' first, got ${rank(withEmbedder)[0]}`);
    }
  });

  await test('falls back to lexical when embedder throws', async () => {
    const broken: EmbeddingProvider = {
      async embed(): Promise<number[][]> {
        throw new Error('embedding service down');
      },
    };
    const skills = [
      createTestSkill({ id: 'match', name: 'Database Migration', instructions: 'schema migrations' }),
      createTestSkill({ id: 'nomatch', name: 'Color Picker' }),
    ];
    const scored = await scoreSkillsHybrid('database migration', skills, { embedder: broken });
    if (rank(scored)[0] !== 'match') throw new Error('Should fall back to lexical ranking, not crash');
  });

  // ===========================================================================
  // Abstain floor (T1.3)
  // ===========================================================================
  section('partitionByConfidence - abstain floor (T1.3)');

  const compiler = new LoadoutCompiler(new MemoryStorageAdapter());

  await test('abstains (all excluded) when top score below minConfidence', () => {
    const scored: ScoredSkill[] = [
      { skill: createTestSkill({ id: 'a' }), relevanceScore: 0.12 },
      { skill: createTestSkill({ id: 'b' }), relevanceScore: 0.05 },
    ];
    const { expand, summarize, excluded } = compiler.partitionByConfidence(scored, {
      expandAbove: 0.3,
      includeAbove: 0.15,
      minConfidence: 0.2,
    });
    if (expand.length !== 0 || summarize.length !== 0) {
      throw new Error('Should inject nothing when below the abstain floor');
    }
    if (excluded.length !== 2) throw new Error('All skills should be excluded on abstain');
  });

  await test('does NOT abstain when a skill clears minConfidence', () => {
    const scored: ScoredSkill[] = [
      { skill: createTestSkill({ id: 'a' }), relevanceScore: 0.35 },
      { skill: createTestSkill({ id: 'b' }), relevanceScore: 0.05 },
    ];
    const { expand, summarize } = compiler.partitionByConfidence(scored, {
      expandAbove: 0.3,
      includeAbove: 0.15,
      minConfidence: 0.2,
    });
    if (expand.length !== 1) throw new Error("'a' should be expanded");
    if (summarize.length !== 0) throw new Error("'b' is below includeAbove → excluded");
  });

  await test('no minConfidence → preserves legacy tiering', () => {
    const scored: ScoredSkill[] = [
      { skill: createTestSkill({ id: 'a' }), relevanceScore: 0.4 },
      { skill: createTestSkill({ id: 'b' }), relevanceScore: 0.2 },
      { skill: createTestSkill({ id: 'c' }), relevanceScore: 0.1 },
    ];
    const { expand, summarize, excluded } = compiler.partitionByConfidence(scored, {
      expandAbove: 0.3,
      includeAbove: 0.15,
    });
    if (expand.length !== 1 || summarize.length !== 1 || excluded.length !== 1) {
      throw new Error('Expected 1 expand / 1 summarize / 1 excluded');
    }
  });

  // ===========================================================================
  // Integration via SkillGraphServer
  // ===========================================================================
  section('SkillGraphServer.setLoadoutForTask - body-driven selection');

  await test('selects a skill relevant only via its body', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(
      createTestSkill({
        id: 'oauth',
        name: 'Auth Helper',
        description: 'Helps with authentication',
        instructions:
          'To refresh an expired token, exchange the refresh_token at the token endpoint and rotate credentials.',
      }),
    );
    await storage.saveSkill(
      createTestSkill({ id: 'unrelated', name: 'CSV Parser', description: 'Parses CSV', instructions: 'split rows by comma' }),
    );

    const server = new SkillGraphServer(storage, { autoExpandRelated: false });
    await server.setLoadoutForTask('how do I exchange a refresh_token at the token endpoint');
    const state = server.getState();

    if (!state.available.has('oauth')) {
      throw new Error('Body-relevant skill should be in the loadout');
    }
    if (state.available.has('unrelated')) {
      throw new Error('Unrelated skill should be excluded');
    }
  });

  await test('abstains from injecting when configured floor is unmet', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(
      createTestSkill({ id: 'cooking', name: 'Recipe Book', description: 'Cooking recipes', instructions: 'how to bake bread' }),
    );

    const server = new SkillGraphServer(storage, {
      autoExpandRelated: false,
      confidenceThresholds: { expandAbove: 0.3, includeAbove: 0.15, minConfidence: 0.5 },
    });
    await server.setLoadoutForTask('configure a kubernetes ingress controller');
    const state = server.getState();

    if (state.available.size !== 0) {
      throw new Error(`Expected abstain (0 skills), got ${state.available.size}`);
    }
  });

  // ===========================================================================
  // Summary
  // ===========================================================================
  console.log('\n========================================');
  console.log(`${passed} passed, ${failed} failed`);
  console.log('========================================');
  return failed > 0 ? 1 : 0;
}

describe('Hybrid Retrieval', () => {
  it('passes all tests', { timeout: 60000 }, async () => {
    const result = await runTests();
    if (typeof result === 'number') {
      expect(result).toBe(0);
    }
  });
});
