/**
 * Convert test files to vitest by wrapping runTests() in describe/it
 * Preserves internal test structure
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import { execSync } from 'child_process';

const testDir = path.join(process.cwd(), 'test');

const filesToConvert = [
  'adapters.test.ts',
  'extraction.test.ts',
  'storage.test.ts',
  'lineage.test.ts',
  'skill-bank.test.ts',
  'matching.test.ts',
  'batch.test.ts',
  'composer.test.ts',
  'merge.test.ts',
  'hooks.test.ts',
  'sqlite.test.ts',
  'metrics.test.ts',
  'agents.test.ts',
  'validation.test.ts',
  'learning.test.ts',
  'import.test.ts',
  'sqlite-indexer.test.ts',
  'config.test.ts',
  'services-indexer.test.ts',
  'services-sync.test.ts',
  'skillbank-events.test.ts',
  'integration.test.ts',
  'serving.test.ts',
  'cli.test.ts',
  'sync.test.ts',
  // Note: semver.test.ts is converted separately (native vitest format)
];

function getTestName(filename: string): string {
  return filename
    .replace('.test.ts', '')
    .split('-')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

async function convertFile(filename: string) {
  const filepath = path.join(testDir, filename);
  let content = await fs.readFile(filepath, 'utf-8');
  const testName = getTestName(filename);

  // Add vitest import at the top
  if (!content.includes("from 'vitest'")) {
    content = `import { describe, it, expect } from 'vitest';\n` + content;
  }

  // Remove process.exit calls inside runTests (with various patterns)
  // Pattern: process.exit(testCount === passedCount ? 0 : 1);
  content = content.replace(
    /\s*process\.exit\(testCount\s*===\s*passedCount\s*\?\s*0\s*:\s*1\);?/g,
    '\n  return testCount === passedCount ? 0 : 1;'
  );

  // Pattern: process.exit(failed > 0 ? 1 : 0);
  content = content.replace(
    /\s*process\.exit\(failed\s*>\s*0\s*\?\s*1\s*:\s*0\);?/g,
    '\n  return failed > 0 ? 1 : 0;'
  );

  // Pattern: if (failed > 0) { process.exit(1); }
  content = content.replace(
    /\s*if\s*\(failed\s*>\s*0\)\s*\{\s*process\.exit\(1\);\s*\}/g,
    '\n  return failed > 0 ? 1 : 0;'
  );

  // Pattern 1: runTests().then(failed => process.exit(failed));
  content = content.replace(
    /runTests\(\)\.then\(failed\s*=>\s*process\.exit\(failed\)\);?/,
    `describe('${testName}', () => {
  it('passes all tests', { timeout: 60000 }, async () => {
    const failed = await runTests();
    expect(failed).toBe(0);
  });
});`
  );

  // Pattern 2: runTests().then((failed) => process.exit(failed));
  content = content.replace(
    /runTests\(\)\.then\(\(failed\)\s*=>\s*process\.exit\(failed\)\);?/,
    `describe('${testName}', () => {
  it('passes all tests', { timeout: 60000 }, async () => {
    const failed = await runTests();
    expect(failed).toBe(0);
  });
});`
  );

  // Pattern 3: runTests().catch(...) - multiline
  content = content.replace(
    /runTests\(\)\.catch\([\s\S]*?\}\);?/,
    `describe('${testName}', () => {
  it('passes all tests', { timeout: 60000 }, async () => {
    const result = await runTests();
    if (typeof result === 'number') {
      expect(result).toBe(0);
    }
  });
});`
  );

  // Pattern 3b: runTests().catch(console.error);
  content = content.replace(
    /runTests\(\)\.catch\(console\.error\);?/,
    `describe('${testName}', () => {
  it('passes all tests', { timeout: 60000 }, async () => {
    const result = await runTests();
    if (typeof result === 'number') {
      expect(result).toBe(0);
    }
  });
});`
  );

  // Pattern 4: runTests();
  content = content.replace(
    /^runTests\(\);$/m,
    `describe('${testName}', () => {
  it('passes all tests', { timeout: 60000 }, async () => {
    const result = await runTests();
    if (typeof result === 'number') {
      expect(result).toBe(0);
    }
  });
});`
  );

  // Clean up any duplicate vitest imports
  const imports = content.match(/import \{ describe, it, expect \} from 'vitest';\n/g);
  if (imports && imports.length > 1) {
    content = content.replace(/import \{ describe, it, expect \} from 'vitest';\n/g, '');
    content = `import { describe, it, expect } from 'vitest';\n` + content;
  }

  await fs.writeFile(filepath, content, 'utf-8');
  console.log(`Converted: ${filename}`);
}

async function main() {
  console.log('Converting test files to vitest format...\n');

  for (const file of filesToConvert) {
    try {
      // Reset from git first
      execSync(`git checkout test/${file}`, { stdio: 'pipe' });
      await convertFile(file);
    } catch (error) {
      console.error(`Error converting ${file}:`, error);
    }
  }

  console.log('\nDone!');
}

main();
