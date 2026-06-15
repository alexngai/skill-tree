import { describe, it, expect } from 'vitest';
/** Tests for the listwise reranker (Tier 1.5): BedrockRerankProvider + scoreSkillsHybrid wiring. */

import {
  BedrockRerankProvider,
  scoreSkillsHybrid,
  type RerankProvider,
  type Skill,
} from '../src/index.js';

let passed = 0, failed = 0;
function test(name: string, fn: () => void | Promise<void>) {
  const r = fn();
  if (r instanceof Promise) return r.then(() => { passed++; console.log(`  ✓ ${name}`); }).catch(e => { failed++; console.log(`  ✗ ${name}\n    ${e?.message || e}`); });
  passed++; console.log(`  ✓ ${name}`);
}
function skill(id: string, name: string, instructions = ''): Skill {
  return { id, name, version: '1.0.0', description: name, instructions, author: 't', tags: [], createdAt: new Date(), updatedAt: new Date(), status: 'active' };
}

async function runTests() {
  console.log('========================================\nRerank Tests (Tier 1.5)\n========================================');

  await test('BedrockRerankProvider maps reranked indices→ids, sorted by score', async () => {
    const p = new BedrockRerankProvider({
      invoke: async (_q, docs) =>
        // pretend the LAST doc is most relevant
        docs.map((_, i) => ({ index: i, relevanceScore: i })).sort((a, b) => b.relevanceScore - a.relevanceScore),
    });
    const out = await p.rerank('q', [{ id: 'a', text: 'x' }, { id: 'b', text: 'y' }, { id: 'c', text: 'z' }]);
    if (out[0].id !== 'c') throw new Error(`expected 'c' first, got ${out[0].id}`);
    if (out.length !== 3) throw new Error('should return all candidates');
  });

  await test('BedrockRerankProvider truncates long docs to maxDocChars', async () => {
    let sentLen = 0;
    const p = new BedrockRerankProvider({ maxDocChars: 10, invoke: async (_q, docs) => { sentLen = docs[0].length; return [{ index: 0, relevanceScore: 1 }]; } });
    await p.rerank('q', [{ id: 'a', text: 'x'.repeat(500) }]);
    if (sentLen !== 10) throw new Error(`expected truncation to 10, got ${sentLen}`);
  });

  await test('empty candidates → empty result (no call)', async () => {
    let called = false;
    const p = new BedrockRerankProvider({ invoke: async () => { called = true; return []; } });
    const out = await p.rerank('q', []);
    if (out.length !== 0 || called) throw new Error('should short-circuit empty input');
  });

  await test('scoreSkillsHybrid: reranker drives ordering; head keeps calibrated scores', async () => {
    const skills = [
      skill('alpha', 'alpha report parser', 'parse the alpha report format'),
      skill('beta', 'beta helper', 'beta utilities'),
      skill('gamma', 'gamma tool', 'gamma stuff'),
    ];
    const query = 'alpha report'; // BM25 favors 'alpha'
    const plain = await scoreSkillsHybrid(query, skills);
    const fusedTop = plain[0].relevanceScore;
    if (plain[0].skill.id !== 'alpha') throw new Error('sanity: BM25 should rank alpha first');

    // Reranker insists 'gamma' is most relevant.
    const reranker: RerankProvider = {
      async rerank(_q, cands) {
        return cands.map(c => ({ id: c.id, score: c.id === 'gamma' ? 9 : 1 }))
          .sort((a, b) => b.score - a.score);
      },
    };
    const out = await scoreSkillsHybrid(query, skills, { reranker, rerankTopN: 20 });
    if (out[0].skill.id !== 'gamma') throw new Error(`reranker should put gamma first, got ${out[0].skill.id}`);
    // The new #1 should carry the head's max (calibrated) fused score, so the gate still works.
    if (Math.abs(out[0].relevanceScore - fusedTop) > 1e-9) throw new Error('reranked #1 should inherit the head max fused score');
    if (out.length !== 3) throw new Error('no candidates dropped');
  });

  await test('scoreSkillsHybrid: no reranker → unchanged ordering (no-op)', async () => {
    const skills = [skill('a', 'a parse data', 'parse data'), skill('b', 'b other', 'other')];
    const plain = await scoreSkillsHybrid('parse data', skills);
    const withNull = await scoreSkillsHybrid('parse data', skills, {});
    if (plain[0].skill.id !== withNull[0].skill.id) throw new Error('absent reranker must be a no-op');
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  return failed > 0 ? 1 : 0;
}

describe('Rerank', () => {
  it('passes all tests', { timeout: 60000 }, async () => {
    const r = await runTests();
    if (typeof r === 'number') expect(r).toBe(0);
  });
});
