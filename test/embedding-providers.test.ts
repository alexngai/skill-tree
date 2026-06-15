import { describe, it, expect } from 'vitest';
/**
 * Tests for the embedding providers (Bedrock / SageMaker / caching wrapper).
 * All use injected `invoke` seams — no real AWS calls.
 */

import {
  BedrockEmbeddingProvider,
  SageMakerEmbeddingProvider,
  CachingEmbeddingProvider,
  scoreSkillsHybrid,
  type EmbeddingProvider,
  type Skill,
} from '../src/index.js';

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void | Promise<void>) {
  const result = fn();
  if (result instanceof Promise) {
    return result
      .then(() => { passed++; console.log(`  ✓ ${name}`); })
      .catch((e) => { failed++; console.log(`  ✗ ${name}\n    ${e instanceof Error ? e.message : e}`); });
  }
  passed++;
  console.log(`  ✓ ${name}`);
}
function section(name: string) { console.log(`\n${name}`); }

function skill(id: string, name: string, instructions = ''): Skill {
  return {
    id, name, version: '1.0.0', description: name, instructions,
    author: 'test', tags: [], createdAt: new Date(), updatedAt: new Date(), status: 'active',
  };
}

async function runTests() {
  console.log('========================================');
  console.log('Embedding Providers Tests');
  console.log('========================================');

  section('BedrockEmbeddingProvider - Titan (per-text)');

  await test('embeds each text via one InvokeModel call with Titan body', async () => {
    const calls: any[] = [];
    const provider = new BedrockEmbeddingProvider({
      dimensions: 4,
      invoke: async (modelId, body) => {
        calls.push({ modelId, body });
        // deterministic fake vector from the text length
        const n = (body as any).inputText.length;
        return { embedding: [n, n + 1, n + 2, n + 3] };
      },
    });
    const vecs = await provider.embed(['ab', 'cde']);
    if (calls.length !== 2) throw new Error(`Expected 2 invokes, got ${calls.length}`);
    if (calls[0].modelId !== 'amazon.titan-embed-text-v2:0') throw new Error('Wrong default modelId');
    if ((calls[0].body as any).dimensions !== 4 || (calls[0].body as any).normalize !== true) {
      throw new Error('Titan body should carry dimensions + normalize');
    }
    if (vecs[0][0] !== 2 || vecs[1][0] !== 3) throw new Error('Vectors not mapped in input order');
  });

  await test('preserves order under concurrency', async () => {
    const provider = new BedrockEmbeddingProvider({
      concurrency: 4,
      invoke: async (_m, body) => {
        const t = (body as any).inputText;
        return { embedding: [Number(t)] };
      },
    });
    const vecs = await provider.embed(['0', '1', '2', '3', '4', '5', '6']);
    for (let i = 0; i < 7; i++) {
      if (vecs[i][0] !== i) throw new Error(`Order broken at ${i}: got ${vecs[i][0]}`);
    }
  });

  await test('throws a clear error on malformed Titan response', async () => {
    const provider = new BedrockEmbeddingProvider({ invoke: async () => ({ nope: true }) });
    let threw = false;
    try { await provider.embed(['x']); } catch (e) { threw = /embedding/.test(String(e)); }
    if (!threw) throw new Error('Should throw on missing embedding array');
  });

  section('BedrockEmbeddingProvider - Cohere (batch)');

  await test('embeds the batch in a single call for cohere.* models', async () => {
    let nCalls = 0;
    const provider = new BedrockEmbeddingProvider({
      modelId: 'cohere.embed-english-v3',
      invoke: async (_m, body) => {
        nCalls++;
        return { embeddings: (body as any).texts.map((t: string) => [t.length]) };
      },
    });
    const vecs = await provider.embed(['a', 'bb', 'ccc']);
    if (nCalls !== 1) throw new Error(`Cohere should batch in 1 call, got ${nCalls}`);
    if (vecs[2][0] !== 3) throw new Error('Cohere batch vectors misordered');
  });

  section('SageMakerEmbeddingProvider');

  await test('default JSON serialize/deserialize round-trips (number[][])', async () => {
    let sent = '';
    const provider = new SageMakerEmbeddingProvider({
      endpointName: 'my-endpoint',
      invoke: async (_name, body) => {
        sent = body;
        const inputs = JSON.parse(body).inputs as string[];
        return JSON.stringify(inputs.map((t) => [t.length, 0]));
      },
    });
    const vecs = await provider.embed(['aa', 'bbb']);
    if (!sent.includes('"inputs"')) throw new Error('Default serialize should send {inputs}');
    if (vecs[0][0] !== 2 || vecs[1][0] !== 3) throw new Error('Deserialize mismatch');
  });

  await test('supports {embeddings} response shape', async () => {
    const provider = new SageMakerEmbeddingProvider({
      endpointName: 'e',
      invoke: async () => JSON.stringify({ embeddings: [[1, 2]] }),
    });
    const vecs = await provider.embed(['x']);
    if (vecs[0][1] !== 2) throw new Error('Should parse {embeddings}');
  });

  await test('custom serialize/deserialize is honored', async () => {
    const provider = new SageMakerEmbeddingProvider({
      endpointName: 'e',
      serialize: (texts) => texts.join('|'),
      deserialize: (raw) => raw.split(';').map((s) => s.split(',').map(Number)),
      invoke: async (_n, body) => body.split('|').map(() => '9,9').join(';'),
    });
    const vecs = await provider.embed(['p', 'q']);
    if (vecs.length !== 2 || vecs[0][0] !== 9) throw new Error('Custom (de)serialize not used');
  });

  await test('throws when vector count != input count', async () => {
    const provider = new SageMakerEmbeddingProvider({
      endpointName: 'e',
      invoke: async () => JSON.stringify([[1, 2]]),
    });
    let threw = false;
    try { await provider.embed(['a', 'b']); } catch { threw = true; }
    if (!threw) throw new Error('Should throw on count mismatch');
  });

  await test('requires endpointName', () => {
    let threw = false;
    try { new SageMakerEmbeddingProvider({ endpointName: '' }); } catch { threw = true; }
    if (!threw) throw new Error('Should require endpointName');
  });

  section('CachingEmbeddingProvider');

  await test('embeds each distinct text once across calls', async () => {
    const asked: string[][] = [];
    const inner: EmbeddingProvider = {
      async embed(texts) { asked.push(texts); return texts.map((t) => [t.length]); },
    };
    const cached = new CachingEmbeddingProvider(inner);

    const r1 = await cached.embed(['a', 'bb']);
    const r2 = await cached.embed(['bb', 'ccc']); // 'bb' cached → only 'ccc' is new

    if (asked[0].join() !== 'a,bb') throw new Error('First batch should embed both');
    if (asked[1].join() !== 'ccc') throw new Error(`Second batch should only embed 'ccc', got ${asked[1]}`);
    if (r1[1][0] !== 2 || r2[0][0] !== 2 || r2[1][0] !== 3) throw new Error('Cached vectors wrong');
    if (cached.size !== 3) throw new Error(`Expected 3 cached, got ${cached.size}`);
  });

  await test('de-duplicates within a single batch', async () => {
    let count = 0;
    const inner: EmbeddingProvider = {
      async embed(texts) { count += texts.length; return texts.map((t) => [t.length]); },
    };
    const cached = new CachingEmbeddingProvider(inner);
    const r = await cached.embed(['x', 'x', 'y', 'x']);
    if (count !== 2) throw new Error(`Should embed only 2 distinct texts, embedded ${count}`);
    if (r.length !== 4 || r[0][0] !== 1 || r[2][0] !== 1) throw new Error('Duplicate positions not filled');
  });

  await test('respects maxEntries bound', async () => {
    const inner: EmbeddingProvider = { async embed(texts) { return texts.map(() => [1]); } };
    const cached = new CachingEmbeddingProvider(inner, { maxEntries: 2 });
    await cached.embed(['a', 'b', 'c']);
    if (cached.size > 2) throw new Error(`maxEntries not enforced: ${cached.size}`);
  });

  section('Integration - provider drives hybrid dense ranking');

  await test('Bedrock provider (mock) makes a dense match win', async () => {
    // Embedder aligns the query with the 'zebra' skill, orthogonal to others.
    const provider = new BedrockEmbeddingProvider({
      invoke: async (_m, body) => {
        const t = (body as any).inputText as string;
        return { embedding: /zebra|striped mammal/i.test(t) ? [1, 0] : [0, 1] };
      },
    });
    const skills = [
      skill('lex', 'Striped Pattern', 'draw striped patterns'),
      skill('zebra', 'Zebra', 'about the animal'),
    ];
    const scored = await scoreSkillsHybrid('striped mammal', skills, { embedder: provider });
    if (scored[0].skill.id !== 'zebra') {
      throw new Error(`Dense fusion via Bedrock should rank 'zebra' first, got ${scored[0].skill.id}`);
    }
  });

  console.log('\n========================================');
  console.log(`${passed} passed, ${failed} failed`);
  console.log('========================================');
  return failed > 0 ? 1 : 0;
}

describe('Embedding Providers', () => {
  it('passes all tests', { timeout: 60000 }, async () => {
    const result = await runTests();
    if (typeof result === 'number') expect(result).toBe(0);
  });
});
