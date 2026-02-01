/**
 * Tests for SKILL.md parser
 */

import { describe, it, expect } from 'vitest';
import { readFile } from 'fs/promises';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import {
  parseSkillMd,
  parseSkillJson,
  parseMetaJson,
  getSkillFileType,
  extractAuthorFromPath,
} from '../src/scraper/parser.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixturesDir = join(__dirname, 'fixtures');

describe('parseSkillMd', () => {
  const baseOptions = {
    sourceRepo: 'test/repo',
    sourcePath: 'skills/author/test-skill/SKILL.md',
    sourceUrl: 'https://github.com/test/repo/blob/main/skills/author/test-skill/SKILL.md',
    author: 'testauthor',
  };

  it('should parse valid SKILL.md with frontmatter', () => {
    const content = `---
name: test-skill
description: A test skill for testing purposes
homepage: https://example.com
---

# Test Skill

This is the skill content.

## Usage

Use this skill when testing.
`;

    const skill = parseSkillMd(content, baseOptions);

    expect(skill.name).toBe('test-skill');
    expect(skill.description).toBe('A test skill for testing purposes');
    expect(skill.homepage).toBe('https://example.com');
    expect(skill.content).toContain('# Test Skill');
    expect(skill.content).toContain('## Usage');
    expect(skill.author).toBe('testauthor');
    expect(skill.sourceRepo).toBe('test/repo');
    expect(skill.status).toBe('raw');
    expect(skill.version).toBe('1.0.0');
  });

  it('should parse SKILL.md with metadata field', () => {
    const content = `---
name: metadata-skill
description: Skill with metadata
metadata:
  clawdbot.emoji: "🔧"
  clawdbot.always: true
---

Content here.
`;

    const skill = parseSkillMd(content, baseOptions);

    expect(skill.name).toBe('metadata-skill');
    expect(skill.metadata).toEqual({
      'clawdbot.emoji': '🔧',
      'clawdbot.always': true,
    });
  });

  it('should use _meta.json version when provided', () => {
    const content = `---
name: versioned-skill
description: A versioned skill
---

Content.
`;

    const meta = {
      owner: 'testauthor',
      slug: 'versioned-skill-1',
      displayName: 'Versioned Skill',
      latest: {
        version: '2.1.0',
        publishedAt: 1700000000000,
        commit: 'abc123',
      },
    };

    const skill = parseSkillMd(content, { ...baseOptions, meta });

    expect(skill.version).toBe('2.1.0');
    expect(skill.displayName).toBe('Versioned Skill');
    expect(skill.publishedAt).toBeInstanceOf(Date);
  });

  it('should throw error for missing name', () => {
    const content = `---
description: Missing name
---

Content.
`;

    expect(() => parseSkillMd(content, baseOptions)).toThrow('Skill must have a name');
  });

  it('should throw error for missing description', () => {
    const content = `---
name: no-description
---

Content.
`;

    expect(() => parseSkillMd(content, baseOptions)).toThrow('Skill must have a description');
  });

  it('should generate correct slug from name', () => {
    const content = `---
name: My Complex Skill Name
description: Test description
---

Content.
`;

    const skill = parseSkillMd(content, baseOptions);
    expect(skill.slug).toMatch(/^testauthor-my-complex-skill-name$/);
  });

  it('should handle empty content after frontmatter', () => {
    const content = `---
name: empty-content
description: Skill with empty content
---
`;

    const skill = parseSkillMd(content, baseOptions);
    expect(skill.content).toBe('');
  });
});

describe('parseSkillJson', () => {
  const baseOptions = {
    sourceRepo: 'test/repo',
    sourcePath: 'skills/author/test-skill/SKILL.json',
    sourceUrl: 'https://github.com/test/repo/blob/main/skills/author/test-skill/SKILL.json',
    author: 'testauthor',
  };

  it('should parse valid SKILL.json', () => {
    const content = JSON.stringify({
      name: 'json-skill',
      description: 'A JSON-formatted skill',
      version: '1.2.3',
      instructions: 'Use this skill for JSON tasks.',
      examples: ['Example 1', 'Example 2'],
    });

    const skill = parseSkillJson(content, baseOptions);

    expect(skill.name).toBe('json-skill');
    expect(skill.description).toBe('A JSON-formatted skill');
    expect(skill.version).toBe('1.2.3');
    expect(skill.content).toContain('Use this skill for JSON tasks.');
    expect(skill.content).toContain('Example 1');
    expect(skill.content).toContain('Example 2');
  });

  it('should throw error for invalid JSON', () => {
    expect(() => parseSkillJson('not json', baseOptions)).toThrow();
  });

  it('should throw error for missing required fields', () => {
    const content = JSON.stringify({ name: 'only-name' });
    expect(() => parseSkillJson(content, baseOptions)).toThrow(
      'SKILL.json must have name and description'
    );
  });
});

describe('parseMetaJson', () => {
  it('should parse valid _meta.json', () => {
    const content = JSON.stringify({
      owner: 'testowner',
      slug: 'test-skill-1',
      displayName: 'Test Skill',
      latest: {
        version: '1.0.0',
        publishedAt: 1700000000000,
        commit: 'https://github.com/test/repo/commit/abc123',
      },
      history: [
        { version: '0.9.0', publishedAt: 1699000000000 },
        { version: '0.8.0', publishedAt: 1698000000000 },
      ],
    });

    const meta = parseMetaJson(content);

    expect(meta.owner).toBe('testowner');
    expect(meta.slug).toBe('test-skill-1');
    expect(meta.displayName).toBe('Test Skill');
    expect(meta.latest?.version).toBe('1.0.0');
    expect(meta.latest?.publishedAt).toBe(1700000000000);
    expect(meta.history).toHaveLength(2);
  });

  it('should throw error for invalid JSON', () => {
    expect(() => parseMetaJson('invalid')).toThrow('Failed to parse _meta.json');
  });

  it('should handle minimal _meta.json', () => {
    const content = JSON.stringify({
      owner: 'minimal',
      slug: 'minimal-skill',
    });

    const meta = parseMetaJson(content);
    expect(meta.owner).toBe('minimal');
    expect(meta.slug).toBe('minimal-skill');
    expect(meta.latest).toBeUndefined();
  });
});

describe('getSkillFileType', () => {
  it('should detect SKILL.md files', () => {
    expect(getSkillFileType('path/to/SKILL.md')).toBe('md');
    expect(getSkillFileType('skill.md')).toBe('md');
    expect(getSkillFileType('SKILL.MD')).toBe('md');
  });

  it('should detect SKILL.json files', () => {
    expect(getSkillFileType('path/to/SKILL.json')).toBe('json');
    expect(getSkillFileType('skill.json')).toBe('json');
    expect(getSkillFileType('SKILL.JSON')).toBe('json');
  });

  it('should return null for non-skill files', () => {
    expect(getSkillFileType('README.md')).toBeNull();
    expect(getSkillFileType('package.json')).toBeNull();
    expect(getSkillFileType('src/index.ts')).toBeNull();
  });
});

describe('extractAuthorFromPath', () => {
  it('should extract author from skills directory structure', () => {
    expect(extractAuthorFromPath('skills/johndoe/my-skill/SKILL.md')).toBe('johndoe');
    expect(extractAuthorFromPath('skills/company/tool/SKILL.md')).toBe('company');
  });

  it('should handle nested skills directories', () => {
    expect(extractAuthorFromPath('src/skills/author/skill/SKILL.md')).toBe('author');
  });

  it('should fall back to first directory', () => {
    expect(extractAuthorFromPath('author/skill/SKILL.md')).toBe('author');
  });

  it('should return unknown for flat paths', () => {
    expect(extractAuthorFromPath('SKILL.md')).toBe('unknown');
  });
});

/**
 * Tests using fixture files
 */
describe('Fixture-based parsing', () => {
  const baseOptions = {
    sourceRepo: 'test/repo',
    sourcePath: 'skills/community/test-skill/SKILL.md',
    sourceUrl: 'https://github.com/test/repo/blob/main/skills/community/test-skill/SKILL.md',
    author: 'community',
  };

  describe('valid-skill fixture', () => {
    it('should parse SKILL.md with full metadata', async () => {
      const content = await readFile(
        join(fixturesDir, 'valid-skill/SKILL.md'),
        'utf-8'
      );

      const skill = parseSkillMd(content, baseOptions);

      expect(skill.name).toBe('react-testing-helper');
      expect(skill.description).toContain('React Testing Library');
      expect(skill.homepage).toBe('https://testing-library.com/react');
      expect(skill.metadata).toBeDefined();
      expect(skill.metadata?.['clawdbot.emoji']).toBe('🧪');
      expect(skill.content).toContain('# React Testing Helper');
      expect(skill.content).toContain('## When to Use');
      expect(skill.content).toContain('## Quick Reference');
    });

    it('should parse _meta.json with version history', async () => {
      const content = await readFile(
        join(fixturesDir, 'valid-skill/_meta.json'),
        'utf-8'
      );

      const meta = parseMetaJson(content);

      expect(meta.owner).toBe('community');
      expect(meta.slug).toBe('react-testing-helper-1');
      expect(meta.displayName).toBe('React Testing Helper');
      expect(meta.latest?.version).toBe('2.1.0');
      expect(meta.history).toHaveLength(2);
      expect(meta.history?.[0]?.version).toBe('2.0.0');
    });

    it('should combine SKILL.md with _meta.json', async () => {
      const skillContent = await readFile(
        join(fixturesDir, 'valid-skill/SKILL.md'),
        'utf-8'
      );
      const metaContent = await readFile(
        join(fixturesDir, 'valid-skill/_meta.json'),
        'utf-8'
      );

      const meta = parseMetaJson(metaContent);
      const skill = parseSkillMd(skillContent, { ...baseOptions, meta });

      expect(skill.version).toBe('2.1.0');
      expect(skill.displayName).toBe('React Testing Helper');
      expect(skill.publishedAt).toBeInstanceOf(Date);
    });
  });

  describe('minimal-skill fixture', () => {
    it('should parse minimal SKILL.md', async () => {
      const content = await readFile(
        join(fixturesDir, 'minimal-skill/SKILL.md'),
        'utf-8'
      );

      const skill = parseSkillMd(content, baseOptions);

      expect(skill.name).toBe('git-commit-helper');
      expect(skill.description).toContain('conventional git commit');
      expect(skill.version).toBe('1.0.0'); // Default
      expect(skill.homepage).toBeUndefined();
      expect(skill.metadata).toBeUndefined();
    });
  });

  describe('skill-with-meta fixture', () => {
    it('should parse Docker Compose skill', async () => {
      const content = await readFile(
        join(fixturesDir, 'skill-with-meta/SKILL.md'),
        'utf-8'
      );

      const skill = parseSkillMd(content, baseOptions);

      expect(skill.name).toBe('docker-compose-helper');
      expect(skill.homepage).toBe('https://docs.docker.com/compose/');
      expect(skill.content).toContain('docker-compose up -d');
      expect(skill.content).toContain('version: \'3.8\'');
    });

    it('should parse extensive version history', async () => {
      const content = await readFile(
        join(fixturesDir, 'skill-with-meta/_meta.json'),
        'utf-8'
      );

      const meta = parseMetaJson(content);

      expect(meta.owner).toBe('devops-team');
      expect(meta.latest?.version).toBe('3.2.1');
      expect(meta.history).toHaveLength(3);
    });
  });

  describe('skill-json fixture', () => {
    it('should parse SKILL.json format', async () => {
      const content = await readFile(
        join(fixturesDir, 'skill-json/SKILL.json'),
        'utf-8'
      );

      const skill = parseSkillJson(content, {
        ...baseOptions,
        sourcePath: 'skills/api/generator/SKILL.json',
      });

      expect(skill.name).toBe('api-client-generator');
      expect(skill.description).toContain('TypeScript API clients');
      expect(skill.version).toBe('1.5.0');
      expect(skill.content).toContain('openapi-generator');
    });
  });

  describe('invalid-skill fixtures', () => {
    it('should reject skill missing name', async () => {
      const content = await readFile(
        join(fixturesDir, 'invalid-skill/missing-name.md'),
        'utf-8'
      );

      expect(() => parseSkillMd(content, baseOptions)).toThrow(
        'Skill must have a name'
      );
    });

    it('should reject skill missing description', async () => {
      const content = await readFile(
        join(fixturesDir, 'invalid-skill/missing-description.md'),
        'utf-8'
      );

      expect(() => parseSkillMd(content, baseOptions)).toThrow(
        'Skill must have a description'
      );
    });
  });
});
