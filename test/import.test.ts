import { describe, it, expect } from 'vitest';
/**
 * Import Converter Tests
 * Tests for converting skill indexer format to skill-tree format
 */

import {
  convertIndexerSkill,
  convertIndexerSkills,
  parseIndexerExport,
  type IndexerSkill,
  type IndexerExport,
} from '../src/import/converter.js';
import {
  detectFormat,
  detectFormatFromString,
  isLikelyIndexerFormat,
} from '../src/import/detect.js';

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

// Test data
function createIndexerSkill(id: string, status: 'raw' | 'indexed' = 'indexed'): IndexerSkill {
  return {
    id: `uuid-${id}`,
    slug: id,
    name: `test-${id}`,
    displayName: `Test Skill ${id}`,
    sourceRepo: 'test-org/test-repo',
    sourcePath: `skills/${id}/SKILL.md`,
    sourceUrl: `https://github.com/test-org/test-repo/blob/main/skills/${id}/SKILL.md`,
    author: 'test-author',
    description: 'A test skill for unit testing',
    content: `# Test Skill

## Problem
This is the problem section.

## Solution
This is the solution section.

## Verification
This is the verification section.

## Examples
### Example 1
Before: old state
After: new state
`,
    version: '1.0.0',
    status,
    scrapedAt: '2025-01-01T00:00:00Z',
    updatedAt: '2025-01-01T00:00:00Z',
    ...(status === 'indexed' ? {
      indexedAt: '2025-01-01T00:00:00Z',
      primaryPath: ['Development', 'Testing'],
      secondaryPaths: [['Tools', 'Testing']],
      confidence: 0.85,
      classificationReasoning: 'Classified based on content analysis',
      tags: ['testing', 'development'],
    } : {}),
  };
}

async function runTests() {
  console.log('========================================');
  console.log('Import Converter Tests');
  console.log('========================================\n');

  // ============================================
  // Single Skill Conversion Tests
  // ============================================
  console.log('Single Skill Conversion:');

  await test('converts basic indexer skill', () => {
    const indexerSkill = createIndexerSkill('basic');
    const result = convertIndexerSkill(indexerSkill);

    assertEqual(result.skill.id, 'basic');
    assertEqual(result.skill.name, 'Test Skill basic');
    assertEqual(result.skill.version, '1.0.0');
    assertEqual(result.skill.author, 'test-author');
    assert(result.skill.description.length > 0, 'Should have description');
  });

  await test('extracts structured content sections', () => {
    const indexerSkill = createIndexerSkill('structured');
    const result = convertIndexerSkill(indexerSkill);

    assert(result.hasStructuredContent, 'Should detect structured content');
    assert(result.skill.problem.includes('problem section'), 'Should extract problem');
    assert(result.skill.solution.includes('solution section'), 'Should extract solution');
    assert(result.skill.verification.includes('verification section'), 'Should extract verification');
  });

  await test('handles raw (unindexed) skills', () => {
    const rawSkill = createIndexerSkill('raw-skill', 'raw');
    const result = convertIndexerSkill(rawSkill);

    assertEqual(result.skill.status, 'draft');
    assertEqual(result.skill.taxonomy, undefined);
  });

  await test('preserves taxonomy for indexed skills', () => {
    const indexedSkill = createIndexerSkill('indexed-skill', 'indexed');
    const result = convertIndexerSkill(indexedSkill);

    assertEqual(result.skill.status, 'active');
    assert(result.skill.taxonomy !== undefined, 'Should have taxonomy');
    assertEqual(result.skill.taxonomy?.primaryPath, ['Development', 'Testing']);
    assertEqual(result.skill.taxonomy?.confidence, 0.85);
  });

  await test('creates trigger conditions from tags', () => {
    const skill = createIndexerSkill('with-tags', 'indexed');
    const result = convertIndexerSkill(skill);

    assert(result.skill.triggerConditions.length > 0, 'Should have trigger conditions');
    const tagTriggers = result.skill.triggerConditions.filter(
      t => t.type === 'keyword' && t.description?.includes('Tag')
    );
    assert(tagTriggers.length > 0, 'Should include tag-based triggers');
  });

  await test('sets external source for imported skills', () => {
    const skill = createIndexerSkill('external');
    const result = convertIndexerSkill(skill);

    assert(result.skill.externalSource !== undefined, 'Should have external source');
    assertEqual(result.skill.externalSource?.repo, 'test-org/test-repo');
    assert(result.skill.externalSource?.url.includes('github.com'), 'Should have GitHub URL');
  });

  await test('sets source type as imported', () => {
    const skill = createIndexerSkill('imported');
    const result = convertIndexerSkill(skill);

    assert(result.skill.source !== undefined, 'Should have source');
    assertEqual(result.skill.source?.type, 'imported');
  });

  await test('generates warnings for missing sections', () => {
    const skill: IndexerSkill = {
      ...createIndexerSkill('no-sections'),
      content: 'Just plain text without any sections.',
    };
    const result = convertIndexerSkill(skill);

    assert(result.warnings.length > 0, 'Should have warnings');
    assert(!result.hasStructuredContent, 'Should not have structured content');
  });

  await test('extracts examples from content', () => {
    const skill = createIndexerSkill('with-examples');
    const result = convertIndexerSkill(skill);

    assert(result.skill.examples.length > 0, 'Should have examples');
    const example = result.skill.examples[0];
    assert(example.scenario.length > 0, 'Example should have scenario');
  });

  await test('preserves classification reasoning in notes', () => {
    const skill = createIndexerSkill('with-reasoning', 'indexed');
    const result = convertIndexerSkill(skill);

    assert(result.skill.notes !== undefined, 'Should have notes');
    assert(result.skill.notes!.includes('Classification'), 'Notes should include classification');
    assert(result.skill.notes!.includes('Reasoning'), 'Notes should include reasoning');
  });

  // ============================================
  // Batch Conversion Tests
  // ============================================
  console.log('\nBatch Conversion:');

  await test('converts multiple skills', () => {
    const skills = [
      createIndexerSkill('batch-1'),
      createIndexerSkill('batch-2'),
      createIndexerSkill('batch-3'),
    ];
    const result = convertIndexerSkills(skills);

    assertEqual(result.skills.length, 3);
    assertEqual(result.results.length, 3);
    assertEqual(result.stats.total, 3);
  });

  await test('tracks conversion statistics', () => {
    const skills = [
      createIndexerSkill('stat-1'),  // structured
      { ...createIndexerSkill('stat-2'), content: 'No structure' },  // no structure
    ];
    const result = convertIndexerSkills(skills);

    assertEqual(result.stats.total, 2);
    assert(result.stats.withWarnings > 0, 'Should have some with warnings');
  });

  await test('handles empty skills array', () => {
    const result = convertIndexerSkills([]);

    assertEqual(result.skills.length, 0);
    assertEqual(result.stats.total, 0);
  });

  // ============================================
  // Export Parsing Tests
  // ============================================
  console.log('\nExport Parsing:');

  await test('parses full indexer export', () => {
    const exportData: IndexerExport = {
      exportedAt: '2025-01-15T00:00:00Z',
      stats: {
        totalSkills: 2,
        indexedSkills: 1,
        rawSkills: 1,
        failedSkills: 0,
      },
      skills: [
        createIndexerSkill('export-1', 'indexed'),
        createIndexerSkill('export-2', 'raw'),
      ],
    };

    const result = parseIndexerExport(JSON.stringify(exportData));

    assertEqual(result.skills.length, 2);
    assert(result.exportMetadata !== undefined, 'Should have export metadata');
    assertEqual(result.exportMetadata?.exportedAt, '2025-01-15T00:00:00Z');
  });

  await test('parses plain skills array', () => {
    const skills = [
      createIndexerSkill('array-1'),
      createIndexerSkill('array-2'),
    ];

    const result = parseIndexerExport(JSON.stringify(skills));

    assertEqual(result.skills.length, 2);
    assertEqual(result.exportMetadata, undefined);
  });

  await test('throws for invalid format', () => {
    let threw = false;
    try {
      parseIndexerExport(JSON.stringify({ invalid: 'format' }));
    } catch {
      threw = true;
    }
    assert(threw, 'Should throw for invalid format');
  });

  await test('throws for invalid JSON', () => {
    let threw = false;
    try {
      parseIndexerExport('not valid json');
    } catch {
      threw = true;
    }
    assert(threw, 'Should throw for invalid JSON');
  });

  // ============================================
  // Format Detection Tests
  // ============================================
  console.log('\nFormat Detection:');

  await test('detects indexer skill format', () => {
    const skill = createIndexerSkill('detect-1');
    const result = detectFormat([skill]);

    assertEqual(result.format, 'indexer');
    assert(result.confidence > 0.8, 'Should have high confidence');
  });

  await test('detects indexer export format', () => {
    const exportData: IndexerExport = {
      exportedAt: '2025-01-15T00:00:00Z',
      skills: [createIndexerSkill('detect-2')],
    };
    const result = detectFormat(exportData);

    assertEqual(result.format, 'indexer-export');
    assert(result.confidence > 0.9, 'Should have very high confidence');
  });

  await test('detects skill-tree format', () => {
    const skillTreeSkill = {
      id: 'st-1',
      name: 'Test',
      version: '1.0.0',
      problem: 'test',
      solution: 'test',
      triggerConditions: [],
      metrics: { usageCount: 0, successRate: 0, feedbackScores: [] },
    };
    const result = detectFormat([skillTreeSkill]);

    assertEqual(result.format, 'skill-tree');
    assert(result.confidence > 0.8, 'Should have high confidence');
  });

  await test('returns unknown for unrecognized format', () => {
    const result = detectFormat([{ random: 'object' }]);

    assertEqual(result.format, 'unknown');
  });

  await test('handles empty array', () => {
    const result = detectFormat([]);

    assertEqual(result.format, 'unknown');
    assertEqual(result.confidence, 0);
  });

  await test('detects format from string', () => {
    const skill = createIndexerSkill('string-detect');
    const result = detectFormatFromString(JSON.stringify([skill]));

    assertEqual(result.format, 'indexer');
  });

  await test('isLikelyIndexerFormat returns true for indexer format', () => {
    const skill = createIndexerSkill('likely-1');
    const isIndexer = isLikelyIndexerFormat(JSON.stringify([skill]));

    assert(isIndexer, 'Should detect as indexer format');
  });

  await test('isLikelyIndexerFormat returns false for skill-tree format', () => {
    const skillTreeSkill = {
      id: 'st-1',
      name: 'Test',
      version: '1.0.0',
      problem: 'test',
      solution: 'test',
      triggerConditions: [],
      metrics: { usageCount: 0, successRate: 0, feedbackScores: [] },
    };
    const isIndexer = isLikelyIndexerFormat(JSON.stringify([skillTreeSkill]));

    assert(!isIndexer, 'Should not detect as indexer format');
  });

  // ============================================
  // Edge Cases
  // ============================================
  console.log('\nEdge Cases:');

  await test('handles skill with minimal fields', () => {
    const minimal: IndexerSkill = {
      id: 'min-id',
      slug: 'minimal',
      name: 'Minimal',
      sourceRepo: 'repo',
      sourcePath: 'path',
      sourceUrl: 'https://example.com',
      author: 'author',
      description: 'desc',
      content: 'content',
      version: '1.0.0',
      status: 'raw',
      scrapedAt: '2025-01-01T00:00:00Z',
      updatedAt: '2025-01-01T00:00:00Z',
    };
    const result = convertIndexerSkill(minimal);

    assertEqual(result.skill.id, 'minimal');
    assert(result.skill.triggerConditions.length > 0, 'Should have default triggers');
  });

  await test('handles skill with special characters', () => {
    const special: IndexerSkill = {
      ...createIndexerSkill('special'),
      displayName: "Skill with 'quotes' and \"double quotes\"",
      description: 'Contains <html> and & symbols',
      content: '```python\nprint("Hello")\n```',
    };
    const result = convertIndexerSkill(special);

    assert(result.skill.name.includes("'quotes'"), 'Should preserve quotes');
    assert(result.skill.description.includes('<html>'), 'Should preserve HTML-like text');
  });

  await test('handles skill with very long content', () => {
    const longContent = 'A'.repeat(10000);
    const skill: IndexerSkill = {
      ...createIndexerSkill('long'),
      content: longContent,
    };
    const result = convertIndexerSkill(skill);

    assert(result.skill.solution.length > 0, 'Should handle long content');
  });

  await test('handles skill with empty tags array', () => {
    const skill = createIndexerSkill('empty-tags', 'indexed');
    (skill as any).tags = [];
    const result = convertIndexerSkill(skill);

    assert(result.skill.triggerConditions.length > 0, 'Should still have some triggers');
  });

  await test('handles skill with unicode content', () => {
    const skill: IndexerSkill = {
      ...createIndexerSkill('unicode'),
      displayName: '日本語スキル',
      description: 'Contains emoji 🎉 and accents éàü',
      content: '中文内容 한국어 العربية',
    };
    const result = convertIndexerSkill(skill);

    assert(result.skill.name.includes('日本語'), 'Should preserve Japanese');
    assert(result.skill.description.includes('🎉'), 'Should preserve emoji');
  });

  // Print summary
  console.log('\n========================================');
  console.log(`${passedCount} passed, ${testCount - passedCount} failed`);
  console.log('========================================');
  return testCount === passedCount ? 0 : 1;
}

describe('Import', () => {
  it('passes all tests', { timeout: 60000 }, async () => {
    const result = await runTests();
    if (typeof result === 'number') {
      expect(result).toBe(0);
    }
  });
});
