import { describe, it, expect } from 'vitest';
/**
 * Tests for the learned execution-grounded utility scorer (Tier 2, T2.1):
 * LogisticUtilityScorer + FeedbackRecorder + integration with scoreSkillsHybrid.
 */

import {
  LogisticUtilityScorer,
  FeedbackRecorder,
  scoreSkillsHybrid,
  type UtilityExample,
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
  passed++; console.log(`  ✓ ${name}`);
}
function section(n: string) { console.log(`\n${n}`); }
function skill(id: string, name: string, instructions = ''): Skill {
  return { id, name, version: '1.0.0', description: name, instructions, author: 'test', tags: [], createdAt: new Date(), updatedAt: new Date(), status: 'active' };
}

// Deterministic synthetic data: 'good' helps when it looks relevant; 'distractor'
// is retrieved at the same lexical strength but NEVER helps (a generic skill).
function syntheticExamples(): UtilityExample[] {
  const ex: UtilityExample[] = [];
  for (let i = 0; i <= 10; i++) {
    const lexAbs = i / 10;
    ex.push({ features: { skillId: 'good', lexAbs, denseAbs: 0 }, helped: lexAbs >= 0.5 });
    ex.push({ features: { skillId: 'distractor', lexAbs, denseAbs: 0 }, helped: false });
  }
  return ex;
}

async function runTests() {
  console.log('========================================');
  console.log('Utility Scorer Tests (Tier 2 / T2.1)');
  console.log('========================================');

  section('LogisticUtilityScorer');

  await test('untrained scorer reports trained=false', () => {
    if (new LogisticUtilityScorer().trained) throw new Error('Should not be trained yet');
  });

  await test('train throws on empty examples', () => {
    let threw = false;
    try { new LogisticUtilityScorer().train([]); } catch { threw = true; }
    if (!threw) throw new Error('Should throw on empty training set');
  });

  await test('learns per-skill helpfulness prior', () => {
    const s = new LogisticUtilityScorer();
    s.train(syntheticExamples());
    if (s.priorFor('good') <= s.priorFor('distractor')) {
      throw new Error(`good prior (${s.priorFor('good')}) should exceed distractor (${s.priorFor('distractor')})`);
    }
    // unseen skill falls back to the global prior, between the two
    const g = s.priorFor('never-seen');
    if (g < s.priorFor('distractor') || g > s.priorFor('good')) {
      throw new Error('unseen skill should get the neutral global prior');
    }
  });

  await test('down-ranks a frequent-but-unhelpful skill at equal retrieval signal', () => {
    const s = new LogisticUtilityScorer();
    const report = s.train(syntheticExamples());
    if (report.skillsWithPrior !== 2) throw new Error('Expected 2 skills with priors');
    // At identical lexAbs, the learned utility for 'good' must beat 'distractor'.
    const good = s.score({ skillId: 'good', lexAbs: 0.6, denseAbs: 0 });
    const distractor = s.score({ skillId: 'distractor', lexAbs: 0.6, denseAbs: 0 });
    if (good <= distractor) {
      throw new Error(`utility(good)=${good.toFixed(3)} should beat utility(distractor)=${distractor.toFixed(3)} at equal lex`);
    }
    if (distractor > 0.5) throw new Error(`distractor utility should be low, got ${distractor.toFixed(3)}`);
  });

  await test('utility rises with lexical evidence for a helpful skill', () => {
    const s = new LogisticUtilityScorer();
    s.train(syntheticExamples());
    const lo = s.score({ skillId: 'good', lexAbs: 0.2, denseAbs: 0 });
    const hi = s.score({ skillId: 'good', lexAbs: 0.9, denseAbs: 0 });
    if (hi <= lo) throw new Error(`utility should increase with lexAbs (${lo.toFixed(3)} -> ${hi.toFixed(3)})`);
  });

  await test('serialize / deserialize round-trips scores', () => {
    const s = new LogisticUtilityScorer();
    s.train(syntheticExamples());
    const restored = LogisticUtilityScorer.fromJSON(JSON.parse(JSON.stringify(s.toJSON())));
    if (!restored.trained) throw new Error('Restored scorer should be trained');
    for (const f of [{ skillId: 'good', lexAbs: 0.6, denseAbs: 0 }, { skillId: 'distractor', lexAbs: 0.6, denseAbs: 0 }]) {
      if (Math.abs(restored.score(f) - s.score(f)) > 1e-9) throw new Error('Scores diverged after round-trip');
    }
  });

  section('FeedbackRecorder');

  await test('recordOutcome labels selected candidates by task success', () => {
    const r = new FeedbackRecorder();
    r.recordOutcome({
      success: true,
      candidates: [
        { features: { skillId: 'a', lexAbs: 0.7, denseAbs: 0 }, selected: true },
        { features: { skillId: 'b', lexAbs: 0.2, denseAbs: 0 }, selected: false },
      ],
    });
    const ex = r.getExamples();
    if (ex.length !== 1) throw new Error('Only selected candidates should be labeled');
    if (ex[0].features.skillId !== 'a' || ex[0].helped !== true) throw new Error('Wrong label');
  });

  await test('recordCurated labels by ground-truth set', () => {
    const r = new FeedbackRecorder();
    r.recordCurated('task', [
      { skillId: 'x', lexAbs: 0.5, denseAbs: 0 },
      { skillId: 'y', lexAbs: 0.5, denseAbs: 0 },
    ], ['x']);
    const ex = r.getExamples();
    if (ex.find(e => e.features.skillId === 'x')!.helped !== true) throw new Error('x should be helped');
    if (ex.find(e => e.features.skillId === 'y')!.helped !== false) throw new Error('y should be not-helped');
  });

  await test('recorder JSON round-trips and feeds training', () => {
    const r = new FeedbackRecorder();
    for (const ex of syntheticExamples()) r.record(ex);
    const r2 = FeedbackRecorder.fromJSON(JSON.parse(JSON.stringify(r.toJSON())));
    const s = new LogisticUtilityScorer();
    const rep = s.train(r2.getExamples());
    if (rep.examples !== 22) throw new Error(`Expected 22 examples, got ${rep.examples}`);
  });

  section('Integration - utility scorer reranks scoreSkillsHybrid');

  await test('trained scorer overrides similarity ordering; untrained is a no-op', async () => {
    // Two skills the query matches lexically about equally...
    const skills = [
      skill('generic', 'data report helper', 'generic data and report utilities'),
      skill('specific', 'data report helper', 'generic data and report utilities'),
    ];
    const query = 'data report';

    // Train a scorer where 'specific' helps and 'generic' is a distractor.
    const examples: UtilityExample[] = [];
    for (let i = 0; i <= 10; i++) {
      const lexAbs = i / 10;
      examples.push({ features: { skillId: 'specific', lexAbs, denseAbs: 0 }, helped: lexAbs >= 0.4 });
      examples.push({ features: { skillId: 'generic', lexAbs, denseAbs: 0 }, helped: false });
    }
    const scorer = new LogisticUtilityScorer();
    scorer.train(examples);

    const withUtility = await scoreSkillsHybrid(query, skills, { utilityScorer: scorer });
    if (withUtility[0].skill.id !== 'specific') {
      throw new Error(`utility scorer should rank 'specific' first, got ${withUtility[0].skill.id}`);
    }

    // An untrained scorer must NOT change behavior (falls back to blend).
    const untrained = new LogisticUtilityScorer();
    const withUntrained = await scoreSkillsHybrid(query, skills, { utilityScorer: untrained });
    const plain = await scoreSkillsHybrid(query, skills);
    if (Math.abs(withUntrained[0].relevanceScore - plain[0].relevanceScore) > 1e-9) {
      throw new Error('Untrained scorer should be a no-op');
    }
  });

  console.log('\n========================================');
  console.log(`${passed} passed, ${failed} failed`);
  console.log('========================================');
  return failed > 0 ? 1 : 0;
}

describe('Utility Scorer', () => {
  it('passes all tests', { timeout: 60000 }, async () => {
    const result = await runTests();
    if (typeof result === 'number') expect(result).toBe(0);
  });
});
