/**
 * Tests for skill-tree compatibility layer
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { rm, readFile, mkdir } from 'fs/promises';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import {
  convertToSkillTree,
  convertManyToSkillTree,
  parseMarkdownSections,
  extractTriggerConditions,
  exportSkillsToJson,
  exportSkillsToDirectory,
} from '../src/compat/index.js';
import type { RawSkill, IndexedSkill } from '../src/types/skill.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const tempDir = join(__dirname, '.temp-compat');

// Sample RawSkill for testing
const createRawSkill = (overrides: Partial<RawSkill> = {}): RawSkill => ({
  id: 'test-uuid-123',
  slug: 'testauthor-test-skill',
  name: 'Test Skill',
  displayName: 'Test Skill Display Name',
  sourceRepo: 'test/repo',
  sourcePath: 'skills/testauthor/test-skill/SKILL.md',
  sourceUrl: 'https://github.com/test/repo/blob/main/skills/testauthor/test-skill/SKILL.md',
  author: 'testauthor',
  description: 'A test skill for unit testing with React and TypeScript',
  content: `# Test Skill

This is the main content of the skill.

## Problem

The problem this skill solves is testing React components effectively.

## Solution

1. Use React Testing Library
2. Write meaningful test cases
3. Mock external dependencies

## Verification

Run the test suite and verify all tests pass:
\`\`\`bash
npm test
\`\`\`

## Examples

### Basic Component Test

Before:
\`\`\`tsx
// Untested component
export function Button() { return <button>Click me</button>; }
\`\`\`

After:
\`\`\`tsx
import { render, screen } from '@testing-library/react';
test('renders button', () => {
  render(<Button />);
  expect(screen.getByText('Click me')).toBeInTheDocument();
});
\`\`\`

## Notes

- Always test user interactions, not implementation details
- Use waitFor for async operations
`,
  version: '1.0.0',
  homepage: 'https://testing-library.com',
  metadata: { 'clawdbot.emoji': '🧪' },
  status: 'raw',
  scrapedAt: new Date('2024-01-01'),
  updatedAt: new Date('2024-01-02'),
  ...overrides,
});

// Sample IndexedSkill
const createIndexedSkill = (overrides: Partial<IndexedSkill> = {}): IndexedSkill => ({
  ...createRawSkill(),
  status: 'indexed',
  indexedAt: new Date('2024-01-03'),
  primaryPath: ['Development', 'Testing', 'Frontend'],
  secondaryPaths: [['Development', 'JavaScript', 'React']],
  confidence: 0.92,
  classificationReasoning: 'Strong signals for React testing pattern.',
  tags: ['react', 'testing', 'typescript', 'frontend'],
  ...overrides,
});

describe('parseMarkdownSections', () => {
  it('should parse sections from structured markdown', () => {
    const content = `# Skill Title

Introduction text.

## Problem

This is the problem section.

## Solution

This is the solution section with steps:
1. Step one
2. Step two

## Verification

Run tests to verify.

## Examples

### Example 1

Before:
Code before

After:
Code after

## Notes

Some important notes.
`;

    const sections = parseMarkdownSections(content);

    expect(sections.problem).toContain('This is the problem section');
    expect(sections.solution).toContain('Step one');
    expect(sections.verification).toContain('Run tests');
    expect(sections.examples).toHaveLength(1);
    expect(sections.examples?.[0]?.scenario).toBe('Example 1');
    expect(sections.notes).toContain('important notes');
    expect(sections.remainingContent).toContain('Skill Title');
    expect(sections.remainingContent).toContain('Introduction text');
  });

  it('should handle markdown without structured sections', () => {
    const content = `# Simple Skill

Just some content without structured sections.

Here's more content.
`;

    const sections = parseMarkdownSections(content);

    expect(sections.problem).toBeUndefined();
    expect(sections.solution).toBeUndefined();
    expect(sections.remainingContent).toContain('Simple Skill');
    expect(sections.remainingContent).toContain('without structured sections');
  });

  it('should parse alternative section headers', () => {
    const content = `# Skill

## Motivation

Why this exists.

## How to Use

Instructions here.

## Testing

How to verify.
`;

    const sections = parseMarkdownSections(content);

    // "Motivation" should match problem patterns
    expect(sections.problem).toContain('Why this exists');
    // "How to Use" should match solution patterns
    expect(sections.solution).toContain('Instructions here');
  });

  it('should extract trigger list from content', () => {
    const content = `# Skill

## When to Use

- When you see error X
- When working with React
- When testing components
`;

    const sections = parseMarkdownSections(content);

    expect(sections.triggers).toHaveLength(3);
    expect(sections.triggers).toContain('When you see error X');
    expect(sections.triggers).toContain('When working with React');
  });
});

describe('extractTriggerConditions', () => {
  it('should extract keywords from description', () => {
    const skill = createRawSkill({
      description: 'A skill for testing React components with TypeScript',
    });

    const triggers = extractTriggerConditions(skill);

    const values = triggers.map(t => t.value.toLowerCase());
    expect(values).toContain('react');
    expect(values).toContain('typescript');
  });

  it('should include tags for indexed skills', () => {
    const skill = createIndexedSkill({
      tags: ['docker', 'kubernetes', 'devops'],
    });

    const triggers = extractTriggerConditions(skill);

    const values = triggers.map(t => t.value.toLowerCase());
    expect(values).toContain('docker');
    expect(values).toContain('kubernetes');
  });

  it('should detect error-type triggers', () => {
    const skill = createRawSkill();
    const sections = {
      remainingContent: '',
      triggers: ['When you see a "Cannot read property" error'],
    };

    const triggers = extractTriggerConditions(skill, sections);

    const errorTrigger = triggers.find(t => t.type === 'error');
    expect(errorTrigger).toBeDefined();
    expect(errorTrigger?.value).toContain('Cannot read property');
  });

  it('should create fallback trigger from description', () => {
    const skill = createRawSkill({
      description: 'A generic skill with no tech keywords',
    });

    const triggers = extractTriggerConditions(skill);

    // Should have at least one trigger
    expect(triggers.length).toBeGreaterThan(0);
    // Last resort should be a context trigger
    const contextTrigger = triggers.find(t => t.type === 'context');
    expect(contextTrigger).toBeDefined();
  });
});

describe('convertToSkillTree', () => {
  it('should convert RawSkill to SkillTreeSkill', () => {
    const skill = createRawSkill();
    const result = convertToSkillTree(skill);

    expect(result.skill.id).toBe('testauthor-test-skill');
    expect(result.skill.name).toBe('Test Skill Display Name');
    expect(result.skill.version).toBe('1.0.0');
    expect(result.skill.description).toContain('test skill for unit testing');
    expect(result.skill.author).toBe('testauthor');
    expect(result.skill.status).toBe('draft'); // raw -> draft
    expect(result.skill.source?.type).toBe('imported');
    expect(result.skill.source?.location).toBe(skill.sourceUrl);
  });

  it('should convert IndexedSkill with active status', () => {
    const skill = createIndexedSkill();
    const result = convertToSkillTree(skill);

    expect(result.skill.status).toBe('active'); // indexed -> active
    expect(result.skill.tags).toContain('react');
    expect(result.skill.tags).toContain('testing');
    // Should include classification info in notes
    expect(result.skill.notes).toContain('Classification');
  });

  it('should parse structured content', () => {
    const skill = createRawSkill();
    const result = convertToSkillTree(skill);

    expect(result.hasStructuredContent).toBe(true);
    expect(result.skill.problem).toContain('testing React components');
    expect(result.skill.solution).toContain('React Testing Library');
    expect(result.skill.verification).toContain('test suite');
    expect(result.skill.examples.length).toBeGreaterThan(0);
    expect(result.skill.notes).toContain('implementation details');
  });

  it('should generate trigger conditions', () => {
    const skill = createRawSkill();
    const result = convertToSkillTree(skill);

    expect(result.skill.triggerConditions.length).toBeGreaterThan(0);
    // Should have react/typescript keywords
    const values = result.skill.triggerConditions.map(t => t.value.toLowerCase());
    expect(values.some(v => v.includes('react') || v.includes('typescript'))).toBe(true);
  });

  it('should initialize metrics to zero', () => {
    const skill = createRawSkill();
    const result = convertToSkillTree(skill);

    expect(result.skill.metrics.usageCount).toBe(0);
    expect(result.skill.metrics.successRate).toBe(0);
    expect(result.skill.metrics.feedbackScores).toEqual([]);
  });

  it('should add warnings for missing sections', () => {
    const skill = createRawSkill({
      content: 'Simple content without any sections.',
    });
    const result = convertToSkillTree(skill);

    expect(result.hasStructuredContent).toBe(false);
    expect(result.warnings.length).toBeGreaterThan(0);
    expect(result.warnings.some(w => w.includes('problem'))).toBe(true);
  });

  it('should respect conversion options', () => {
    const skill = createRawSkill({ status: 'failed' });
    const result = convertToSkillTree(skill, {
      defaultStatus: 'experimental',
      parseStructuredContent: false,
      extractTriggers: false,
    });

    expect(result.skill.status).toBe('experimental');
    expect(result.hasStructuredContent).toBe(false);
    // Should still have a fallback trigger
    expect(result.skill.triggerConditions.length).toBe(0);
  });
});

describe('convertManyToSkillTree', () => {
  it('should convert multiple skills', () => {
    const skills = [
      createRawSkill({ slug: 'skill-1', name: 'Skill 1' }),
      createIndexedSkill({ slug: 'skill-2', name: 'Skill 2' }),
      createRawSkill({ slug: 'skill-3', name: 'Skill 3', content: 'No structure' }),
    ];

    const result = convertManyToSkillTree(skills);

    expect(result.skills).toHaveLength(3);
    expect(result.results).toHaveLength(3);
    expect(result.stats.total).toBe(3);
    expect(result.stats.withStructuredContent).toBeGreaterThanOrEqual(2);
    expect(result.stats.withWarnings).toBeGreaterThan(0);
  });
});

describe('exportSkillsToJson', () => {
  beforeEach(async () => {
    await mkdir(tempDir, { recursive: true });
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it('should export skills to JSON file', async () => {
    const skills = [
      createRawSkill({ slug: 'skill-1' }),
      createIndexedSkill({ slug: 'skill-2' }),
    ];

    const outputPath = join(tempDir, 'export.json');
    const result = await exportSkillsToJson(skills, {
      outputPath,
      includeMetadata: true,
    });

    expect(result.success).toBe(true);
    expect(result.skillCount).toBe(2);

    const content = await readFile(outputPath, 'utf-8');
    const data = JSON.parse(content);

    expect(data.format).toBe('skill-tree');
    expect(data.count).toBe(2);
    expect(data.skills).toHaveLength(2);
    expect(data.skills[0].id).toBe('skill-1');
  });

  it('should filter indexed-only skills', async () => {
    const skills = [
      createRawSkill({ slug: 'raw-skill' }),
      createIndexedSkill({ slug: 'indexed-skill' }),
    ];

    const outputPath = join(tempDir, 'indexed.json');
    const result = await exportSkillsToJson(skills, {
      outputPath,
      indexedOnly: true,
    });

    expect(result.success).toBe(true);
    expect(result.skillCount).toBe(1);

    const content = await readFile(outputPath, 'utf-8');
    const data = JSON.parse(content);
    expect(data.skills[0].id).toBe('indexed-skill');
  });

  it('should filter by confidence threshold', async () => {
    const skills = [
      createIndexedSkill({ slug: 'high-confidence', confidence: 0.95 }),
      createIndexedSkill({ slug: 'low-confidence', confidence: 0.5 }),
    ];

    const outputPath = join(tempDir, 'filtered.json');
    const result = await exportSkillsToJson(skills, {
      outputPath,
      minConfidence: 0.8,
    });

    expect(result.success).toBe(true);
    expect(result.skillCount).toBe(1);

    const content = await readFile(outputPath, 'utf-8');
    const data = JSON.parse(content);
    expect(data.skills[0].id).toBe('high-confidence');
  });

  it('should export without metadata', async () => {
    const skills = [createRawSkill({ slug: 'skill-1' })];

    const outputPath = join(tempDir, 'no-meta.json');
    const result = await exportSkillsToJson(skills, {
      outputPath,
      includeMetadata: false,
    });

    expect(result.success).toBe(true);

    const content = await readFile(outputPath, 'utf-8');
    const data = JSON.parse(content);

    // Should be an array directly
    expect(Array.isArray(data)).toBe(true);
    expect(data[0].id).toBe('skill-1');
  });
});

describe('exportSkillsToDirectory', () => {
  beforeEach(async () => {
    await mkdir(tempDir, { recursive: true });
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it('should export each skill to a separate file', async () => {
    const skills = [
      createRawSkill({ slug: 'skill-1' }),
      createIndexedSkill({ slug: 'skill-2' }),
    ];

    const outputDir = join(tempDir, 'skills-dir');
    const result = await exportSkillsToDirectory(skills, {
      outputPath: outputDir,
      format: 'json',
    });

    expect(result.success).toBe(true);
    expect(result.skillCount).toBe(2);

    // Check individual files
    const skill1Content = await readFile(join(outputDir, 'skill-1.json'), 'utf-8');
    const skill1 = JSON.parse(skill1Content);
    expect(skill1.id).toBe('skill-1');

    const skill2Content = await readFile(join(outputDir, 'skill-2.json'), 'utf-8');
    const skill2 = JSON.parse(skill2Content);
    expect(skill2.id).toBe('skill-2');

    // Check index file
    const indexContent = await readFile(join(outputDir, 'index.json'), 'utf-8');
    const index = JSON.parse(indexContent);
    expect(index.count).toBe(2);
    expect(index.skills).toHaveLength(2);
  });
});
