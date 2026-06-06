import { describe, it, expect } from 'vitest';
/**
 * SkillNet Importer Tests
 * Exercises search parsing, URL resolution, SKILL.md conversion, and bank import
 * using an injected mock fetch (no network).
 */

import {
  SkillNetClient,
  parseGitHubUrl,
  type FetchLike,
} from '../src/services/skillnet.js';
import { parseSkillMd } from '../src/import/skillmd.js';
import { SkillBank } from '../src/skill-bank.js';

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
  if (!condition) throw new Error(message);
}

const SAMPLE_SKILL_MD = `---
name: pdf-extractor
description: |
  Extracts text and tables from PDF documents.
version: 2.1.0
author: openkg-team
status: active
tags:
  - pdf
  - extraction
---

# PDF Extractor

Use pdfplumber to extract text and tables.

1. Open the PDF
2. Iterate pages
`;

/**
 * Build a mock fetch that serves canned search + raw SKILL.md responses.
 */
function makeMockFetch(overrides?: {
  searchData?: unknown[];
  skillMd?: string;
  failRaw?: boolean;
}): { fetchImpl: FetchLike; calls: string[] } {
  const calls: string[] = [];
  const fetchImpl: FetchLike = async (url) => {
    calls.push(url);
    if (url.includes('/search')) {
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        text: async () => '',
        json: async () => ({
          data: overrides?.searchData ?? [
            {
              skill_name: 'pdf-extractor-v1',
              skill_description: 'Extracts text and tables from PDF documents.',
              author: 'openkg-team',
              stars: 128,
              skill_url:
                'https://github.com/openkg-team/skills/tree/main/skills/pdf-extractor',
              category: 'Productivity',
            },
          ],
          meta: { query: 'pdf', mode: 'keyword', total: 1 },
          success: true,
        }),
      };
    }
    // raw.githubusercontent.com SKILL.md
    if (overrides?.failRaw) {
      return {
        ok: false,
        status: 404,
        statusText: 'Not Found',
        text: async () => '',
        json: async () => ({}),
      };
    }
    return {
      ok: true,
      status: 200,
      statusText: 'OK',
      text: async () => overrides?.skillMd ?? SAMPLE_SKILL_MD,
      json: async () => ({}),
    };
  };
  return { fetchImpl, calls };
}

async function runTests() {
  console.log('========================================');
  console.log('SkillNet Importer Tests');
  console.log('========================================\n');

  console.log('SKILL.md Parsing:');

  await test('parses frontmatter and body', () => {
    const parsed = parseSkillMd(SAMPLE_SKILL_MD);
    assert(parsed.hasFrontmatter, 'Should detect frontmatter');
    assert(parsed.name === 'pdf-extractor', `name was ${parsed.name}`);
    assert(parsed.version === '2.1.0', `version was ${parsed.version}`);
    assert(parsed.author === 'openkg-team', `author was ${parsed.author}`);
    assert(
      parsed.description === 'Extracts text and tables from PDF documents.',
      `description was ${parsed.description}`,
    );
    assert(parsed.tags.length === 2, `tags length was ${parsed.tags.length}`);
    assert(parsed.body.includes('pdfplumber'), 'body should include instructions');
  });

  await test('handles content with no frontmatter', () => {
    const parsed = parseSkillMd('Just a plain body with no frontmatter.');
    assert(!parsed.hasFrontmatter, 'Should not detect frontmatter');
    assert(parsed.body.includes('plain body'), 'body should be the content');
  });

  await test('handles CRLF line endings', () => {
    const parsed = parseSkillMd(SAMPLE_SKILL_MD.replace(/\n/g, '\r\n'));
    assert(parsed.hasFrontmatter, 'Should detect frontmatter with CRLF');
    assert(parsed.name === 'pdf-extractor', 'Should parse name with CRLF');
  });

  console.log('\nGitHub URL Parsing:');

  await test('parses tree URLs', () => {
    const gh = parseGitHubUrl(
      'https://github.com/openkg-team/skills/tree/main/skills/pdf-extractor',
    );
    assert(gh !== null, 'Should parse');
    assert(gh!.owner === 'openkg-team', `owner was ${gh!.owner}`);
    assert(gh!.repo === 'skills', `repo was ${gh!.repo}`);
    assert(gh!.ref === 'main', `ref was ${gh!.ref}`);
    assert(gh!.path === 'skills/pdf-extractor', `path was ${gh!.path}`);
  });

  await test('parses bare repo URLs', () => {
    const gh = parseGitHubUrl('https://github.com/owner/repo');
    assert(gh !== null, 'Should parse');
    assert(gh!.owner === 'owner' && gh!.repo === 'repo', 'Should extract owner/repo');
    assert(gh!.ref === 'main', 'Should default ref to main');
  });

  await test('returns null for non-GitHub URLs', () => {
    assert(parseGitHubUrl('https://example.com/foo') === null, 'Should return null');
  });

  console.log('\nRaw URL Resolution:');

  await test('resolves tree URL to raw SKILL.md', () => {
    const client = new SkillNetClient({ fetchImpl: makeMockFetch().fetchImpl });
    const raw = client.toRawSkillMdUrl(
      'https://github.com/openkg-team/skills/tree/main/skills/pdf-extractor',
    );
    assert(
      raw ===
        'https://raw.githubusercontent.com/openkg-team/skills/main/skills/pdf-extractor/SKILL.md',
      `raw was ${raw}`,
    );
  });

  await test('does not double-append SKILL.md', () => {
    const client = new SkillNetClient({ fetchImpl: makeMockFetch().fetchImpl });
    const raw = client.toRawSkillMdUrl(
      'https://github.com/o/r/blob/main/skills/x/SKILL.md',
    );
    assert(raw.endsWith('/skills/x/SKILL.md'), `raw was ${raw}`);
    assert(!raw.includes('SKILL.md/SKILL.md'), 'Should not double-append');
  });

  await test('applies github mirror prefix', () => {
    const client = new SkillNetClient({
      fetchImpl: makeMockFetch().fetchImpl,
      githubMirror: 'https://ghfast.top/',
    });
    const raw = client.toRawSkillMdUrl(
      'https://github.com/o/r/tree/main/skills/x',
    );
    assert(raw.startsWith('https://ghfast.top/https://raw.'), `raw was ${raw}`);
  });

  console.log('\nSearch:');

  await test('parses search results', async () => {
    const { fetchImpl } = makeMockFetch();
    const client = new SkillNetClient({ fetchImpl });
    const results = await client.search('pdf');
    assert(results.length === 1, `got ${results.length} results`);
    assert(results[0].skillName === 'pdf-extractor-v1', 'Should map skill_name');
    assert(results[0].stars === 128, 'Should map stars');
    assert(results[0].category === 'Productivity', 'Should map category');
  });

  await test('builds query params for vector mode', async () => {
    const { fetchImpl, calls } = makeMockFetch();
    const client = new SkillNetClient({ fetchImpl });
    await client.search('reading charts', { mode: 'vector', threshold: 0.8, limit: 3 });
    const searchCall = calls.find((c) => c.includes('/search'))!;
    assert(searchCall.includes('mode=vector'), 'Should include mode');
    assert(searchCall.includes('threshold=0.8'), 'Should include threshold');
    assert(searchCall.includes('limit=3'), 'Should include limit');
    assert(searchCall.includes('q=reading+charts'), 'Should encode query');
  });

  await test('throws on non-ok search', async () => {
    const fetchImpl: FetchLike = async () => ({
      ok: false,
      status: 500,
      statusText: 'Server Error',
      text: async () => '',
      json: async () => ({}),
    });
    const client = new SkillNetClient({ fetchImpl });
    let threw = false;
    try {
      await client.search('pdf');
    } catch {
      threw = true;
    }
    assert(threw, 'Should throw on 500');
  });

  console.log('\nConversion:');

  await test('converts SkillNet result + SKILL.md to Skill', () => {
    const client = new SkillNetClient({ fetchImpl: makeMockFetch().fetchImpl });
    const { skill, warnings } = client.convertSkillNetSkill(
      {
        skillName: 'pdf-extractor-v1',
        skillDescription: 'fallback desc',
        author: 'searcher',
        stars: 128,
        skillUrl: 'https://github.com/openkg-team/skills/tree/main/skills/pdf-extractor',
        category: 'Productivity',
      },
      SAMPLE_SKILL_MD,
      'https://raw.example/SKILL.md',
    );
    assert(skill.id === 'pdf-extractor', `id was ${skill.id}`);
    assert(skill.version === '2.1.0', `version was ${skill.version}`);
    assert(skill.status === 'active', `status was ${skill.status}`);
    assert(skill.source?.type === 'imported', 'Should mark imported');
    assert(skill.externalSource?.repo === 'openkg-team/skills', `repo was ${skill.externalSource?.repo}`);
    assert(skill.taxonomy?.primaryPath[0] === 'Productivity', 'Should map category to taxonomy');
    assert(skill.tags.includes('pdf'), 'Should keep frontmatter tags');
    assert(skill.tags.includes('productivity'), 'Should add category tag');
    assert(skill.tags.includes('skills'), 'Should add repo tag');
    assert(warnings.length === 0, 'Should have no warnings for good SKILL.md');
  });

  await test('warns when SKILL.md lacks frontmatter', () => {
    const client = new SkillNetClient({ fetchImpl: makeMockFetch().fetchImpl });
    const { skill, warnings } = client.convertSkillNetSkill(
      {
        skillName: 'No Frontmatter Skill',
        skillDescription: 'from search',
        stars: 0,
        skillUrl: 'https://github.com/o/r/tree/main/skills/raw-one',
      },
      'Just a plain body.',
      'raw',
    );
    assert(warnings.length > 0, 'Should warn about missing frontmatter');
    assert(skill.description === 'from search', 'Should fall back to search description');
    assert(skill.id === 'raw-one', `id was ${skill.id}`);
  });

  console.log('\nImport into SkillBank:');

  await test('imports skills from search into a bank', async () => {
    const { fetchImpl } = makeMockFetch();
    const client = new SkillNetClient({ fetchImpl });
    const bank = new SkillBank({ storage: { type: 'memory' } });
    await bank.initialize();

    const result = await client.importFromSearch('pdf', bank, { limit: 5 });
    assert(result.imported === 1, `imported ${result.imported}`);
    assert(result.failed === 0, `failed ${result.failed}`);

    const stored = await bank.getSkill('pdf-extractor');
    assert(stored !== null, 'Skill should be in the bank');
    assert(stored!.instructions.includes('pdfplumber'), 'Should store instructions');

    await bank.shutdown();
  });

  await test('imports a single skill by url', async () => {
    const { fetchImpl } = makeMockFetch();
    const client = new SkillNetClient({ fetchImpl });
    const bank = new SkillBank({ storage: { type: 'memory' } });
    await bank.initialize();

    const converted = await client.importSkill(
      'https://github.com/openkg-team/skills/tree/main/skills/pdf-extractor',
      bank,
    );
    assert(converted.skill.id === 'pdf-extractor', 'Should import by url');
    const stored = await bank.getSkill('pdf-extractor');
    assert(stored !== null, 'Should be stored');

    await bank.shutdown();
  });

  await test('records failures without throwing', async () => {
    const { fetchImpl } = makeMockFetch({ failRaw: true });
    const client = new SkillNetClient({ fetchImpl });
    const bank = new SkillBank({ storage: { type: 'memory' } });
    await bank.initialize();

    const result = await client.importFromSearch('pdf', bank);
    assert(result.imported === 0, 'Nothing imported on raw fetch failure');
    assert(result.failed === 1, 'Should record failure');
    assert(result.errors.length === 1, 'Should record error message');

    await bank.shutdown();
  });

  console.log('\n========================================');
  console.log(`${passedCount} passed, ${testCount - passedCount} failed`);
  console.log('========================================');
  return testCount === passedCount ? 0 : 1;
}

describe('SkillNet', () => {
  it('passes all tests', { timeout: 60000 }, async () => {
    const result = await runTests();
    expect(result).toBe(0);
  });
});
