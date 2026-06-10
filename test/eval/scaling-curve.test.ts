import { describe, it, expect } from 'vitest';

/**
 * Phase 1.3: Scaling Degradation Curve
 *
 * Measures how serving quality degrades as the skill library grows.
 * Fixes a set of 20 query–skill pairs and grows the library from 50
 * to 5,000 by adding distractor skills. Plots retrieval accuracy at
 * each size and detects "black-hole skills" that appear too frequently.
 *
 * Based on findings from "Scaling Laws of Skills in LLM Agent Systems"
 * (arxiv 2605.16508) which showed routing accuracy decays logarithmically
 * with library size.
 */

import {
  MemoryStorageAdapter,
  LoadoutCompiler,
  SkillGraphServer,
  type Skill,
} from '../../src/index.js';
import { generateTargetAndDistractors, generateSkillBank } from './fixtures/skill-generators.js';
import retrievalCases from './fixtures/retrieval-cases.json';

interface ScalingPoint {
  librarySize: number;
  tagRecallAt5: number;
  tagRecallAt15: number;
  searchRecallAt5: number;
  searchRecallAt15: number;
  combinedRecallAt15: number;
  blackHoles: BlackHoleSkill[];
}

interface BlackHoleSkill {
  id: string;
  appearanceRate: number;
  queriesMatched: number;
}

async function measureAtSize(size: number): Promise<ScalingPoint> {
  const { targets, distractors } = generateTargetAndDistractors(20, Math.max(size - 20, 0));

  const storage = new MemoryStorageAdapter();
  await storage.initialize();

  for (const skill of targets) {
    await storage.saveSkill(skill);
  }
  const distractorSlice = distractors.slice(0, Math.max(size - targets.length, 0));
  for (const skill of distractorSlice) {
    await storage.saveSkill(skill);
  }

  const compiler = new LoadoutCompiler(storage);
  const server = new SkillGraphServer(storage, { autoExpandRelated: false });
  const cases = (retrievalCases as { id: string; taskDescription: string; expectedSkillIds: string[]; tags?: string[] }[]);

  // Track how often each distractor appears in results
  const distractorAppearances = new Map<string, number>();

  let tagHitsAt5 = 0;
  let tagHitsAt15 = 0;
  let searchHitsAt5 = 0;
  let searchHitsAt15 = 0;
  let combinedHitsAt15 = 0;

  for (const tc of cases) {
    const expectedId = tc.expectedSkillIds[0];
    let foundByTag = false;
    let foundBySearch = false;

    // Tag-based retrieval
    if (tc.tags && tc.tags.length > 0) {
      const tagResults = await compiler.compile({ tags: tc.tags, maxSkills: 15 });
      const idx = tagResults.findIndex(s => s.id === expectedId);
      if (idx >= 0 && idx < 5) tagHitsAt5++;
      if (idx >= 0 && idx < 15) {
        tagHitsAt15++;
        foundByTag = true;
      }

      // Track distractors in tag results
      for (const s of tagResults) {
        if (!s.id.startsWith('target-')) {
          distractorAppearances.set(s.id, (distractorAppearances.get(s.id) ?? 0) + 1);
        }
      }
    }

    // Search-based retrieval
    const searchResults = await server.agentSearchSkills(tc.taskDescription, 15);
    const searchIdx = searchResults.findIndex(s => s.id === expectedId);
    if (searchIdx >= 0 && searchIdx < 5) searchHitsAt5++;
    if (searchIdx >= 0 && searchIdx < 15) {
      searchHitsAt15++;
      foundBySearch = true;
    }

    if (foundByTag || foundBySearch) combinedHitsAt15++;

    // Search results are ranked by relevance (BM25), so generic matches
    // appearing in many searches is expected and not a loadout concern.
    // Black-hole detection only tracks tag-based loadout pollution.
  }

  const totalCases = cases.length;

  // Detect black-hole skills: distractors that appear in >30% of queries
  const blackHoleThreshold = totalCases * 0.3;
  const blackHoles: BlackHoleSkill[] = [];
  for (const [id, count] of distractorAppearances) {
    if (count >= blackHoleThreshold) {
      blackHoles.push({
        id,
        appearanceRate: count / totalCases,
        queriesMatched: count,
      });
    }
  }
  blackHoles.sort((a, b) => b.appearanceRate - a.appearanceRate);

  return {
    librarySize: size,
    tagRecallAt5: tagHitsAt5 / totalCases,
    tagRecallAt15: tagHitsAt15 / totalCases,
    searchRecallAt5: searchHitsAt5 / totalCases,
    searchRecallAt15: searchHitsAt15 / totalCases,
    combinedRecallAt15: combinedHitsAt15 / totalCases,
    blackHoles,
  };
}

describe('Phase 1.3: Scaling Degradation Curve', () => {
  const SIZES = [50, 100, 250, 500, 1_000, 2_500, 5_000];
  const results: ScalingPoint[] = [];

  it('measures retrieval quality across library sizes', async () => {
    for (const size of SIZES) {
      const point = await measureAtSize(size);
      results.push(point);

      console.log(`\n--- Library size: ${size} ---`);
      console.log(`  Tag R@5:       ${(point.tagRecallAt5 * 100).toFixed(1)}%`);
      console.log(`  Tag R@15:      ${(point.tagRecallAt15 * 100).toFixed(1)}%`);
      console.log(`  Search R@5:    ${(point.searchRecallAt5 * 100).toFixed(1)}%`);
      console.log(`  Search R@15:   ${(point.searchRecallAt15 * 100).toFixed(1)}%`);
      console.log(`  Combined R@15: ${(point.combinedRecallAt15 * 100).toFixed(1)}%`);
      if (point.blackHoles.length > 0) {
        console.log(`  Black-hole skills (>30% appearance):`);
        for (const bh of point.blackHoles.slice(0, 5)) {
          console.log(`    - ${bh.id}: ${(bh.appearanceRate * 100).toFixed(1)}% (${bh.queriesMatched}/${retrievalCases.length} queries)`);
        }
      }
    }

    // Print summary table
    console.log('\n=== Scaling Curve Summary ===');
    console.log('Size\tTag R@5\tTag R@15\tSearch R@5\tSearch R@15\tCombined R@15\tBlack Holes');
    for (const r of results) {
      console.log(
        `${r.librarySize}\t` +
        `${(r.tagRecallAt5 * 100).toFixed(1)}%\t` +
        `${(r.tagRecallAt15 * 100).toFixed(1)}%\t\t` +
        `${(r.searchRecallAt5 * 100).toFixed(1)}%\t\t` +
        `${(r.searchRecallAt15 * 100).toFixed(1)}%\t\t` +
        `${(r.combinedRecallAt15 * 100).toFixed(1)}%\t\t` +
        `${r.blackHoles.length}`
      );
    }
  }, 300_000);

  it('combined recall@15 remains >= 0.6 at 1000 skills', async () => {
    const m = results.find(r => r.librarySize === 1_000);
    if (!m) return;
    expect(m.combinedRecallAt15).toBeGreaterThanOrEqual(0.6);
  });

  it('no single distractor appears in >50% of loadouts', async () => {
    for (const point of results) {
      for (const bh of point.blackHoles) {
        expect(bh.appearanceRate).toBeLessThan(0.5);
      }
    }
  });

  it('tag recall@15 degradation is sub-linear', async () => {
    if (results.length < 3) return;

    // Check that recall doesn't drop proportionally to library growth.
    // If library grows 10x (50 → 500), recall should not drop by more than 50%.
    const small = results.find(r => r.librarySize === 50);
    const large = results.find(r => r.librarySize === 500);
    if (!small || !large) return;

    const sizeGrowth = large.librarySize / small.librarySize;
    const recallDrop = small.tagRecallAt15 - large.tagRecallAt15;
    const maxAllowedDrop = small.tagRecallAt15 * 0.5;

    expect(recallDrop).toBeLessThanOrEqual(maxAllowedDrop);
  });

  it('detects and reports black-hole skills for investigation', async () => {
    const largestResult = results[results.length - 1];
    if (!largestResult) return;

    if (largestResult.blackHoles.length > 0) {
      console.log(`\n=== Black-Hole Analysis (size ${largestResult.librarySize}) ===`);
      for (const bh of largestResult.blackHoles) {
        console.log(`  ${bh.id}: appears in ${(bh.appearanceRate * 100).toFixed(1)}% of queries`);
      }
      console.log('  These skills are overly general and may need narrower tags or descriptions.');
    } else {
      console.log(`\n  No black-hole skills detected at size ${largestResult.librarySize}`);
    }

    // Warn but don't fail if there are a few black holes
    expect(largestResult.blackHoles.length).toBeLessThan(10);
  });
});
