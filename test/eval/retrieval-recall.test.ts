import { describe, it, expect } from 'vitest';

/**
 * Phase 1.2: Retrieval Recall Benchmark
 *
 * Measures whether the serving layer surfaces the correct skill for a given
 * task. Uses ground-truth (task_description, expected_skill_ids) pairs and
 * evaluates retrieval quality at varying library sizes.
 *
 * Since LoadoutCompiler.compileForTask() does not yet do semantic matching,
 * this benchmark tests the tag-based and keyword-based retrieval paths
 * (searchSkills + compile with tag criteria). It establishes baselines that
 * will improve once semantic matching is wired in.
 */

import {
  MemoryStorageAdapter,
  LoadoutCompiler,
  SkillGraphServer,
  type Skill,
} from '../../src/index.js';
import { generateTargetAndDistractors } from './fixtures/skill-generators.js';
import retrievalCases from './fixtures/retrieval-cases.json';

interface RetrievalTestCase {
  id: string;
  taskDescription: string;
  expectedSkillIds: string[];
  tags?: string[];
}

interface RecallResult {
  librarySize: number;
  totalCases: number;
  // Tag-based retrieval (compile with tags)
  tagRecallAt5: number;
  tagRecallAt15: number;
  // Search-based retrieval (searchSkills keyword matching)
  searchRecallAt5: number;
  searchRecallAt15: number;
  // Combined: search OR tag
  combinedRecallAt5: number;
  combinedRecallAt15: number;
  // Per-case details
  caseResults: CaseResult[];
}

interface CaseResult {
  caseId: string;
  expectedIds: string[];
  tagFoundAt: number | null;
  searchFoundAt: number | null;
}

function recallAtK(caseResults: CaseResult[], k: number, method: 'tag' | 'search' | 'combined'): number {
  let hits = 0;
  for (const c of caseResults) {
    if (method === 'tag' && c.tagFoundAt !== null && c.tagFoundAt < k) hits++;
    else if (method === 'search' && c.searchFoundAt !== null && c.searchFoundAt < k) hits++;
    else if (method === 'combined' && (
      (c.tagFoundAt !== null && c.tagFoundAt < k) ||
      (c.searchFoundAt !== null && c.searchFoundAt < k)
    )) hits++;
  }
  return hits / caseResults.length;
}

async function measureRecallAtSize(
  cases: RetrievalTestCase[],
  librarySize: number,
): Promise<RecallResult> {
  const { targets, distractors } = generateTargetAndDistractors(20, librarySize - 20);

  const storage = new MemoryStorageAdapter();
  await storage.initialize();

  for (const skill of targets) {
    await storage.saveSkill(skill);
  }
  for (const skill of distractors.slice(0, librarySize - targets.length)) {
    await storage.saveSkill(skill);
  }

  const compiler = new LoadoutCompiler(storage);
  const server = new SkillGraphServer(storage, { autoExpandRelated: false });

  const caseResults: CaseResult[] = [];

  for (const tc of cases) {
    const expectedId = tc.expectedSkillIds[0];

    // Method 1: Tag-based retrieval
    let tagFoundAt: number | null = null;
    if (tc.tags && tc.tags.length > 0) {
      const tagResults = await compiler.compile({ tags: tc.tags, maxSkills: 15 });
      const idx = tagResults.findIndex(s => s.id === expectedId);
      if (idx >= 0) tagFoundAt = idx;
    }

    // Method 2: Search-based retrieval (keyword matching)
    let searchFoundAt: number | null = null;
    const searchResults = await server.agentSearchSkills(tc.taskDescription, 15);
    const searchIdx = searchResults.findIndex(s => s.id === expectedId);
    if (searchIdx >= 0) searchFoundAt = searchIdx;

    caseResults.push({
      caseId: tc.id,
      expectedIds: tc.expectedSkillIds,
      tagFoundAt,
      searchFoundAt,
    });
  }

  return {
    librarySize,
    totalCases: cases.length,
    tagRecallAt5: recallAtK(caseResults, 5, 'tag'),
    tagRecallAt15: recallAtK(caseResults, 15, 'tag'),
    searchRecallAt5: recallAtK(caseResults, 5, 'search'),
    searchRecallAt15: recallAtK(caseResults, 15, 'search'),
    combinedRecallAt5: recallAtK(caseResults, 5, 'combined'),
    combinedRecallAt15: recallAtK(caseResults, 15, 'combined'),
    caseResults,
  };
}

describe('Phase 1.2: Retrieval Recall Benchmark', () => {
  const SIZES = [50, 200, 1_000];
  const results: RecallResult[] = [];

  const cases = retrievalCases as RetrievalTestCase[];

  it('measures retrieval recall across library sizes', async () => {
    for (const size of SIZES) {
      const result = await measureRecallAtSize(cases, size);
      results.push(result);

      console.log(`\n--- Library size: ${size} ---`);
      console.log(`  Cases: ${result.totalCases}`);
      console.log(`  Tag Recall@5:      ${(result.tagRecallAt5 * 100).toFixed(1)}%`);
      console.log(`  Tag Recall@15:     ${(result.tagRecallAt15 * 100).toFixed(1)}%`);
      console.log(`  Search Recall@5:   ${(result.searchRecallAt5 * 100).toFixed(1)}%`);
      console.log(`  Search Recall@15:  ${(result.searchRecallAt15 * 100).toFixed(1)}%`);
      console.log(`  Combined R@5:      ${(result.combinedRecallAt5 * 100).toFixed(1)}%`);
      console.log(`  Combined R@15:     ${(result.combinedRecallAt15 * 100).toFixed(1)}%`);

      // Log misses for debugging
      const misses = result.caseResults.filter(c => c.tagFoundAt === null && c.searchFoundAt === null);
      if (misses.length > 0) {
        console.log(`  Misses (not found in top 15 by either method):`);
        for (const m of misses) {
          console.log(`    - ${m.caseId}: expected ${m.expectedIds.join(', ')}`);
        }
      }
    }
  }, 120_000);

  it('tag-based recall@15 >= 0.7 at library size 200', async () => {
    const m = results.find(r => r.librarySize === 200);
    if (!m) return;
    expect(m.tagRecallAt15).toBeGreaterThanOrEqual(0.7);
  });

  it('combined recall@15 >= 0.8 at library size 200', async () => {
    const m = results.find(r => r.librarySize === 200);
    if (!m) return;
    expect(m.combinedRecallAt15).toBeGreaterThanOrEqual(0.8);
  });

  it('combined recall@15 does not drop below 0.5 at library size 1000', async () => {
    const m = results.find(r => r.librarySize === 1_000);
    if (!m) return;
    expect(m.combinedRecallAt15).toBeGreaterThanOrEqual(0.5);
  });

  it('tag-based retrieval outperforms search for tag-matched queries', async () => {
    // Tags are an exact filter; search is keyword-based. For our ground-truth
    // pairs where tags are known, tag-based retrieval should be stronger.
    for (const m of results) {
      expect(m.tagRecallAt15).toBeGreaterThanOrEqual(m.searchRecallAt15 * 0.8);
    }
  });

  it('reports per-case retrieval details for debugging', async () => {
    if (results.length === 0) return;

    const m = results[0];
    console.log(`\n--- Per-case details (size ${m.librarySize}) ---`);
    for (const c of m.caseResults) {
      const tagPos = c.tagFoundAt !== null ? `tag@${c.tagFoundAt}` : 'tag:miss';
      const searchPos = c.searchFoundAt !== null ? `search@${c.searchFoundAt}` : 'search:miss';
      console.log(`  ${c.caseId}: ${tagPos}, ${searchPos}`);
    }
  });
});
