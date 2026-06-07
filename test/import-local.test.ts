import { describe, it, expect } from 'vitest';
/**
 * Local SKILL.md import tests.
 * Covers the generic skillFromSkillMd converter and the filesystem importers
 * (single file + directory tree) using a temp dir and an in-memory bank.
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import * as os from 'os';
import {
  skillFromSkillMd,
  slugify,
  importSkillMdFile,
  importLocalSkillDir,
  findSkillMdFiles,
} from '../src/import/index.js';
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

function skillMd(name: string, body = 'Do the thing.'): string {
  return `---
name: ${name}
description: A ${name} skill
version: 1.2.0
author: tester
tags:
  - alpha
  - beta
---

${body}
`;
}

async function makeTempTree(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'skilltree-local-'));
  // OpenSkills layout: skills/<id>/SKILL.md
  await fs.mkdir(path.join(root, 'skills', 'alpha-skill'), { recursive: true });
  await fs.mkdir(path.join(root, 'skills', 'beta-skill'), { recursive: true });
  // a nested directory to exercise recursion
  await fs.mkdir(path.join(root, 'skills', 'nested', 'gamma-skill'), { recursive: true });
  // a hidden directory that should be skipped
  await fs.mkdir(path.join(root, '.hidden', 'skip-skill'), { recursive: true });

  await fs.writeFile(path.join(root, 'skills', 'alpha-skill', 'SKILL.md'), skillMd('alpha'));
  await fs.writeFile(path.join(root, 'skills', 'beta-skill', 'SKILL.md'), skillMd('beta'));
  await fs.writeFile(path.join(root, 'skills', 'nested', 'gamma-skill', 'SKILL.md'), skillMd('gamma'));
  await fs.writeFile(path.join(root, '.hidden', 'skip-skill', 'SKILL.md'), skillMd('skip'));
  return root;
}

async function runTests() {
  console.log('========================================');
  console.log('Local SKILL.md Import Tests');
  console.log('========================================\n');

  console.log('slugify:');

  await test('slugifies free text', () => {
    assert(slugify('My Cool Skill!') === 'my-cool-skill', `got ${slugify('My Cool Skill!')}`);
    assert(slugify('  --Weird__Name--  ') === 'weird-name', `got ${slugify('  --Weird__Name--  ')}`);
    assert(slugify('') === 'skill', 'empty should fall back to "skill"');
  });

  console.log('\nskillFromSkillMd:');

  await test('converts frontmatter to skill', () => {
    const { skill, warnings } = skillFromSkillMd(skillMd('pdf-thing'), { id: 'pdf-thing' });
    assert(skill.id === 'pdf-thing', `id ${skill.id}`);
    assert(skill.version === '1.2.0', `version ${skill.version}`);
    assert(skill.author === 'tester', `author ${skill.author}`);
    assert(skill.tags.includes('alpha') && skill.tags.includes('beta'), 'tags preserved');
    assert(warnings.length === 0, 'no warnings');
  });

  await test('applies fallbacks and extra tags', () => {
    const { skill, warnings } = skillFromSkillMd('Just a body.', {
      id: 'no-fm',
      defaultName: 'Fallback Name',
      defaultDescription: 'fallback desc',
      defaultAuthor: 'fallback-author',
      extraTags: ['extra'],
      taxonomyPath: ['Dev', 'Tools'],
    });
    assert(skill.name === 'Fallback Name', `name ${skill.name}`);
    assert(skill.description === 'fallback desc', `desc ${skill.description}`);
    assert(skill.author === 'fallback-author', `author ${skill.author}`);
    assert(skill.tags.includes('extra'), 'extra tag added');
    assert(skill.taxonomy?.primaryPath[1] === 'Tools', 'taxonomy applied');
    assert(warnings.length > 0, 'warns about missing frontmatter');
  });

  await test('frontmatter overrides fallbacks', () => {
    const { skill } = skillFromSkillMd(skillMd('real'), {
      id: 'real',
      defaultName: 'should-not-win',
      defaultAuthor: 'should-not-win',
    });
    assert(skill.name === 'real', `name ${skill.name}`);
    assert(skill.author === 'tester', `author ${skill.author}`);
  });

  console.log('\nfindSkillMdFiles:');

  await test('finds skills recursively, skips hidden dirs', async () => {
    const root = await makeTempTree();
    const found = await findSkillMdFiles(root);
    const ids = found.map((f) => f.id).sort();
    assert(ids.includes('alpha-skill'), 'finds alpha-skill');
    assert(ids.includes('beta-skill'), 'finds beta-skill');
    assert(ids.includes('gamma-skill'), 'finds nested gamma-skill');
    assert(!ids.includes('skip-skill'), 'skips hidden .hidden dir');
    assert(found.length === 3, `expected 3, got ${found.length}`);
    await fs.rm(root, { recursive: true, force: true });
  });

  console.log('\nimportSkillMdFile:');

  await test('imports a single SKILL.md, id from dir name', async () => {
    const root = await makeTempTree();
    const bank = new SkillBank({ storage: { type: 'memory' } });
    await bank.initialize();

    const { skill } = await importSkillMdFile(
      path.join(root, 'skills', 'alpha-skill', 'SKILL.md'),
      bank,
    );
    assert(skill.id === 'alpha-skill', `id ${skill.id}`);
    assert(skill.source?.type === 'imported', 'marked imported');
    const stored = await bank.getSkill('alpha-skill');
    assert(stored !== null, 'stored in bank');

    await bank.shutdown();
    await fs.rm(root, { recursive: true, force: true });
  });

  console.log('\nimportLocalSkillDir:');

  await test('imports all skills under a directory', async () => {
    const root = await makeTempTree();
    const bank = new SkillBank({ storage: { type: 'memory' } });
    await bank.initialize();

    const result = await importLocalSkillDir(root, bank);
    assert(result.imported === 3, `imported ${result.imported}`);
    assert(result.failed === 0, `failed ${result.failed}`);
    assert((await bank.getSkill('alpha-skill')) !== null, 'alpha stored');
    assert((await bank.getSkill('gamma-skill')) !== null, 'gamma stored');

    await bank.shutdown();
    await fs.rm(root, { recursive: true, force: true });
  });

  await test('skips duplicate ids', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'skilltree-dup-'));
    await fs.mkdir(path.join(root, 'a', 'dup'), { recursive: true });
    await fs.mkdir(path.join(root, 'b', 'dup'), { recursive: true });
    await fs.writeFile(path.join(root, 'a', 'dup', 'SKILL.md'), skillMd('dup-a'));
    await fs.writeFile(path.join(root, 'b', 'dup', 'SKILL.md'), skillMd('dup-b'));

    const bank = new SkillBank({ storage: { type: 'memory' } });
    await bank.initialize();
    const result = await importLocalSkillDir(root, bank);
    assert(result.imported === 1, `imported ${result.imported}`);
    assert(result.errors.some((e) => e.includes('duplicate')), 'records duplicate error');

    await bank.shutdown();
    await fs.rm(root, { recursive: true, force: true });
  });

  await test('returns empty result for empty dir', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'skilltree-empty-'));
    const bank = new SkillBank({ storage: { type: 'memory' } });
    await bank.initialize();
    const result = await importLocalSkillDir(root, bank);
    assert(result.imported === 0, 'nothing imported');
    assert(result.failed === 0, 'nothing failed');
    await bank.shutdown();
    await fs.rm(root, { recursive: true, force: true });
  });

  console.log('\n========================================');
  console.log(`${passedCount} passed, ${testCount - passedCount} failed`);
  console.log('========================================');
  return testCount === passedCount ? 0 : 1;
}

describe('Local Import', () => {
  it('passes all tests', { timeout: 60000 }, async () => {
    const result = await runTests();
    expect(result).toBe(0);
  });
});
