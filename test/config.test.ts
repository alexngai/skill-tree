import { describe, it, expect } from 'vitest';
/**
 * Config System Tests
 * Tests for the unified configuration system
 */

import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

import {
  ConfigLoader,
  loadConfig,
  resetConfig,
  getConfigDir,
  getConfigPath,
  expandPath,
  substituteEnvVars,
  parseSimpleYaml,
  loadConfigFromFile,
  loadConfigFromEnv,
  DEFAULT_CONFIG,
  type SkillTreeConfig,
} from '../src/config/index.js';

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

function assertContains(str: string, substr: string, message?: string) {
  if (!str.includes(substr)) {
    throw new Error(message || `Expected "${str}" to contain "${substr}"`);
  }
}

// Test directory for config files
const TEST_DIR = path.join(os.tmpdir(), `skill-tree-config-test-${Date.now()}`);
const TEST_CONFIG_PATH = path.join(TEST_DIR, 'config.yaml');

// Setup and teardown
function setup() {
  resetConfig();
  if (!fs.existsSync(TEST_DIR)) {
    fs.mkdirSync(TEST_DIR, { recursive: true });
  }
}

function cleanup() {
  resetConfig();
  if (fs.existsSync(TEST_DIR)) {
    fs.rmSync(TEST_DIR, { recursive: true, force: true });
  }
}

async function runTests() {
  console.log('========================================');
  console.log('Config System Tests');
  console.log('========================================');

  // ==========================================================================
  // Path Utilities
  // ==========================================================================

  console.log('\nPath Utilities:');

  await test('expandPath expands ~ to home directory', () => {
    const expanded = expandPath('~/.skill-tree/config.yaml');
    const expected = path.join(os.homedir(), '.skill-tree/config.yaml');
    assertEqual(expanded, expected);
  });

  await test('expandPath handles ~ without slash', () => {
    const expanded = expandPath('~.skill-tree');
    const expected = path.join(os.homedir(), '.skill-tree');
    assertEqual(expanded, expected);
  });

  await test('expandPath leaves absolute paths unchanged', () => {
    const expanded = expandPath('/etc/skill-tree/config.yaml');
    assertEqual(expanded, '/etc/skill-tree/config.yaml');
  });

  await test('expandPath leaves relative paths unchanged', () => {
    const expanded = expandPath('./config.yaml');
    assertEqual(expanded, './config.yaml');
  });

  await test('getConfigDir returns home .skill-tree directory', () => {
    const configDir = getConfigDir();
    const expected = path.join(os.homedir(), '.skill-tree');
    assertEqual(configDir, expected);
  });

  await test('getConfigPath returns home config.yaml path', () => {
    const configPath = getConfigPath();
    const expected = path.join(os.homedir(), '.skill-tree', 'config.yaml');
    assertEqual(configPath, expected);
  });

  // ==========================================================================
  // Environment Variable Substitution
  // ==========================================================================

  console.log('\nEnvironment Variable Substitution:');

  await test('substituteEnvVars replaces ${VAR} syntax', () => {
    const original = process.env.TEST_VAR;
    process.env.TEST_VAR = 'test-value';

    const result = substituteEnvVars('path/${TEST_VAR}/file');
    assertEqual(result, 'path/test-value/file');

    if (original === undefined) {
      delete process.env.TEST_VAR;
    } else {
      process.env.TEST_VAR = original;
    }
  });

  await test('substituteEnvVars replaces $VAR syntax', () => {
    const original = process.env.MY_VAR;
    process.env.MY_VAR = 'hello';

    const result = substituteEnvVars('prefix-$MY_VAR-suffix');
    assertEqual(result, 'prefix-hello-suffix');

    if (original === undefined) {
      delete process.env.MY_VAR;
    } else {
      process.env.MY_VAR = original;
    }
  });

  await test('substituteEnvVars replaces undefined vars with empty string', () => {
    delete process.env.NONEXISTENT_VAR_12345;
    const result = substituteEnvVars('before-${NONEXISTENT_VAR_12345}-after');
    assertEqual(result, 'before--after');
  });

  await test('substituteEnvVars handles multiple variables', () => {
    const orig1 = process.env.VAR1;
    const orig2 = process.env.VAR2;
    process.env.VAR1 = 'one';
    process.env.VAR2 = 'two';

    const result = substituteEnvVars('${VAR1} and ${VAR2}');
    assertEqual(result, 'one and two');

    if (orig1 === undefined) delete process.env.VAR1;
    else process.env.VAR1 = orig1;
    if (orig2 === undefined) delete process.env.VAR2;
    else process.env.VAR2 = orig2;
  });

  // ==========================================================================
  // YAML Parsing
  // ==========================================================================

  console.log('\nSimple YAML Parsing:');

  await test('parseSimpleYaml parses basic key-value pairs', () => {
    const yaml = `
name: test
version: 1.0.0
`;
    const result = parseSimpleYaml(yaml);
    assertEqual(result.name, 'test');
    assertEqual(result.version, '1.0.0');
  });

  await test('parseSimpleYaml parses nested objects', () => {
    const yaml = `
storage:
  type: sqlite
  path: /data/skills.db
`;
    const result = parseSimpleYaml(yaml);
    assertEqual((result.storage as any).type, 'sqlite');
    assertEqual((result.storage as any).path, '/data/skills.db');
  });

  await test('parseSimpleYaml parses inline arrays', () => {
    const yaml = `
tags: [one, two, three]
`;
    const result = parseSimpleYaml(yaml);
    assertEqual((result.tags as string[]).length, 3);
    assertEqual((result.tags as string[])[0], 'one');
    assertEqual((result.tags as string[])[2], 'three');
  });

  await test('parseSimpleYaml parses booleans', () => {
    const yaml = `
enabled: true
disabled: false
`;
    const result = parseSimpleYaml(yaml);
    assertEqual(result.enabled, true);
    assertEqual(result.disabled, false);
  });

  await test('parseSimpleYaml parses numbers', () => {
    const yaml = `
count: 42
ratio: 0.75
`;
    const result = parseSimpleYaml(yaml);
    assertEqual(result.count, 42);
    assertEqual(result.ratio, 0.75);
  });

  await test('parseSimpleYaml handles quoted strings', () => {
    const yaml = `
single: 'hello world'
double: "goodbye world"
`;
    const result = parseSimpleYaml(yaml);
    assertEqual(result.single, 'hello world');
    assertEqual(result.double, 'goodbye world');
  });

  await test('parseSimpleYaml ignores comments', () => {
    const yaml = `
# This is a comment
name: value
# Another comment
`;
    const result = parseSimpleYaml(yaml);
    assertEqual(result.name, 'value');
    assertEqual(Object.keys(result).length, 1);
  });

  await test('parseSimpleYaml handles deeply nested objects', () => {
    const yaml = `
level1:
  level2:
    level3:
      value: deep
`;
    const result = parseSimpleYaml(yaml);
    assertEqual((result.level1 as any).level2.level3.value, 'deep');
  });

  // ==========================================================================
  // Config File Loading
  // ==========================================================================

  console.log('\nConfig File Loading:');

  await test('loadConfigFromFile returns null for non-existent file', () => {
    setup();
    const result = loadConfigFromFile('/nonexistent/path/config.yaml');
    assertEqual(result, null);
    cleanup();
  });

  await test('loadConfigFromFile loads valid config file', () => {
    setup();

    const configContent = `
storage:
  type: sqlite
  path: ~/.skill-tree/test.db
indexer:
  batch_size: 20
`;
    fs.writeFileSync(TEST_CONFIG_PATH, configContent);

    const result = loadConfigFromFile(TEST_CONFIG_PATH);
    assert(result !== null, 'Should return config');
    assertEqual((result!.storage as any).type, 'sqlite');
    assertEqual((result!.indexer as any).batch_size, 20);

    cleanup();
  });

  await test('loadConfigFromFile substitutes environment variables', () => {
    setup();

    const original = process.env.TEST_TOKEN;
    process.env.TEST_TOKEN = 'secret-token-123';

    const configContent = `
indexer:
  github_token: \${TEST_TOKEN}
`;
    fs.writeFileSync(TEST_CONFIG_PATH, configContent);

    const result = loadConfigFromFile(TEST_CONFIG_PATH);
    assert(result !== null, 'Should return config');
    assertEqual((result!.indexer as any).github_token, 'secret-token-123');

    if (original === undefined) delete process.env.TEST_TOKEN;
    else process.env.TEST_TOKEN = original;

    cleanup();
  });

  // ==========================================================================
  // Environment Config Loading
  // ==========================================================================

  console.log('\nEnvironment Config Loading:');

  await test('loadConfigFromEnv reads GITHUB_TOKEN', () => {
    const original = process.env.GITHUB_TOKEN;
    process.env.GITHUB_TOKEN = 'gh-token-abc';

    const result = loadConfigFromEnv();
    assertEqual((result.indexer as any)?.github_token, 'gh-token-abc');

    if (original === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = original;
  });

  await test('loadConfigFromEnv reads ANTHROPIC_API_KEY', () => {
    const original = process.env.ANTHROPIC_API_KEY;
    process.env.ANTHROPIC_API_KEY = 'sk-ant-123';

    const result = loadConfigFromEnv();
    assertEqual((result.indexer as any)?.anthropic_key, 'sk-ant-123');

    if (original === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = original;
  });

  await test('loadConfigFromEnv handles SKILL_TREE_QUIET', () => {
    const original = process.env.SKILL_TREE_QUIET;
    process.env.SKILL_TREE_QUIET = 'true';

    const result = loadConfigFromEnv();
    assertEqual((result.cli as any)?.quiet, true);

    if (original === undefined) delete process.env.SKILL_TREE_QUIET;
    else process.env.SKILL_TREE_QUIET = original;
  });

  // ==========================================================================
  // Default Configuration
  // ==========================================================================

  console.log('\nDefault Configuration:');

  await test('DEFAULT_CONFIG has correct storage defaults', () => {
    assertEqual(DEFAULT_CONFIG.storage.type, 'sqlite');
    assertEqual(DEFAULT_CONFIG.storage.path, '~/.skill-tree/skills.db');
  });

  await test('DEFAULT_CONFIG has correct indexer defaults', () => {
    assertEqual(DEFAULT_CONFIG.indexer.batch_size, 10);
    assertEqual(DEFAULT_CONFIG.indexer.min_confidence, 0.7);
    assert(Array.isArray(DEFAULT_CONFIG.indexer.sources), 'sources should be array');
  });

  await test('DEFAULT_CONFIG has correct matching defaults', () => {
    assertEqual(DEFAULT_CONFIG.matching.similarity_threshold, 0.8);
    assertEqual(DEFAULT_CONFIG.matching.embedding_model, 'text-embedding-3-small');
  });

  await test('DEFAULT_CONFIG has correct sync defaults', () => {
    assertEqual(DEFAULT_CONFIG.sync.auto_check, false);
    assertEqual(DEFAULT_CONFIG.sync.check_interval_hours, 24);
    assertEqual(DEFAULT_CONFIG.sync.conflict_resolution, 'prompt');
  });

  await test('DEFAULT_CONFIG has correct cli defaults', () => {
    assertEqual(DEFAULT_CONFIG.cli.output_format, 'table');
    assertEqual(DEFAULT_CONFIG.cli.color, true);
    assertEqual(DEFAULT_CONFIG.cli.quiet, false);
  });

  // ==========================================================================
  // ConfigLoader Class
  // ==========================================================================

  console.log('\nConfigLoader Class:');

  await test('ConfigLoader loads defaults when no file exists', () => {
    setup();

    const loader = new ConfigLoader('/nonexistent/config.yaml');
    const config = loader.load();

    assertEqual(config.storage.type, DEFAULT_CONFIG.storage.type);
    assertEqual(config.indexer.batch_size, DEFAULT_CONFIG.indexer.batch_size);

    cleanup();
  });

  await test('ConfigLoader merges file config with defaults', () => {
    setup();

    const configContent = `
storage:
  type: filesystem
indexer:
  batch_size: 50
`;
    fs.writeFileSync(TEST_CONFIG_PATH, configContent);

    const loader = new ConfigLoader(TEST_CONFIG_PATH);
    const config = loader.load();

    // File values override defaults
    assertEqual(config.storage.type, 'filesystem');
    assertEqual(config.indexer.batch_size, 50);

    // Defaults preserved for non-overridden values
    assertEqual(config.matching.similarity_threshold, DEFAULT_CONFIG.matching.similarity_threshold);

    cleanup();
  });

  await test('ConfigLoader.getConfig returns loaded config', () => {
    setup();

    const loader = new ConfigLoader(TEST_CONFIG_PATH);
    const config1 = loader.load();
    const config2 = loader.getConfig();

    assertEqual(config1.storage.type, config2.storage.type);

    cleanup();
  });

  await test('ConfigLoader.override applies partial overrides', () => {
    setup();

    const loader = new ConfigLoader(TEST_CONFIG_PATH);
    loader.load();

    const config = loader.override({
      storage: { type: 'memory' },
    });

    assertEqual(config.storage.type, 'memory');
    // Other values preserved
    assertEqual(config.indexer.batch_size, DEFAULT_CONFIG.indexer.batch_size);

    cleanup();
  });

  await test('ConfigLoader.get retrieves nested values', () => {
    setup();

    const loader = new ConfigLoader(TEST_CONFIG_PATH);
    loader.load();

    assertEqual(loader.get<string>('storage.type'), 'sqlite');
    assertEqual(loader.get<number>('indexer.batch_size'), 10);
    assertEqual(loader.get<unknown>('nonexistent.path'), undefined);

    cleanup();
  });

  await test('ConfigLoader.configFileExists checks file existence', () => {
    setup();

    const loaderNoFile = new ConfigLoader('/nonexistent/config.yaml');
    assert(!loaderNoFile.configFileExists(), 'Should return false for non-existent');

    fs.writeFileSync(TEST_CONFIG_PATH, 'key: value');
    const loaderWithFile = new ConfigLoader(TEST_CONFIG_PATH);
    assert(loaderWithFile.configFileExists(), 'Should return true for existing');

    cleanup();
  });

  await test('ConfigLoader.createDefaultConfigFile creates config', () => {
    setup();

    const configPath = path.join(TEST_DIR, 'new-config.yaml');
    const loader = new ConfigLoader(configPath);

    assert(!fs.existsSync(configPath), 'Should not exist yet');
    loader.createDefaultConfigFile();
    assert(fs.existsSync(configPath), 'Should exist after creation');

    // Verify content
    const content = fs.readFileSync(configPath, 'utf-8');
    assertContains(content, 'storage:');
    assertContains(content, 'indexer:');
    assertContains(content, 'matching:');

    cleanup();
  });

  // ==========================================================================
  // Global Config Functions
  // ==========================================================================

  console.log('\nGlobal Config Functions:');

  await test('loadConfig returns merged configuration', () => {
    setup();

    const config = loadConfig();

    assert(config !== null, 'Should return config');
    assert(config.storage !== undefined, 'Should have storage');
    assert(config.indexer !== undefined, 'Should have indexer');
    assert(config.matching !== undefined, 'Should have matching');
    assert(config.sync !== undefined, 'Should have sync');
    assert(config.cli !== undefined, 'Should have cli');

    cleanup();
  });

  await test('loadConfig expands storage path', () => {
    setup();

    const config = loadConfig();

    // Path should be expanded (not contain ~)
    assert(!config.storage.path.includes('~'), 'Path should not contain ~');
    assert(config.storage.path.startsWith('/'), 'Path should be absolute');

    cleanup();
  });

  await test('resetConfig clears cached config', () => {
    setup();

    // Load config
    const config1 = loadConfig();

    // Reset
    resetConfig();

    // Load again - should work (not throw)
    const config2 = loadConfig();
    assert(config2 !== null, 'Should return config after reset');

    cleanup();
  });

  // ==========================================================================
  // Edge Cases
  // ==========================================================================

  console.log('\nEdge Cases:');

  await test('handles empty config file', () => {
    setup();

    fs.writeFileSync(TEST_CONFIG_PATH, '');

    const loader = new ConfigLoader(TEST_CONFIG_PATH);
    const config = loader.load();

    // Should fall back to defaults
    assertEqual(config.storage.type, DEFAULT_CONFIG.storage.type);

    cleanup();
  });

  await test('handles config with only comments', () => {
    setup();

    const configContent = `
# This is a comment
# Another comment
`;
    fs.writeFileSync(TEST_CONFIG_PATH, configContent);

    const loader = new ConfigLoader(TEST_CONFIG_PATH);
    const config = loader.load();

    // Should fall back to defaults
    assertEqual(config.storage.type, DEFAULT_CONFIG.storage.type);

    cleanup();
  });

  await test('handles malformed yaml gracefully', () => {
    setup();

    const configContent = `
this is not valid yaml:
  - unclosed: [array
  bad: indentation
    worse: indentation
`;
    fs.writeFileSync(TEST_CONFIG_PATH, configContent);

    // Should not throw, just return null or partial
    const result = loadConfigFromFile(TEST_CONFIG_PATH);
    // loadConfigFromFile should handle parsing errors gracefully

    cleanup();
  });

  await test('environment variables override file config', () => {
    setup();

    const originalToken = process.env.GITHUB_TOKEN;
    process.env.GITHUB_TOKEN = 'env-token';

    const configContent = `
indexer:
  github_token: file-token
`;
    fs.writeFileSync(TEST_CONFIG_PATH, configContent);

    // Reset to pick up new file
    resetConfig();

    const loader = new ConfigLoader(TEST_CONFIG_PATH);
    const config = loader.load();

    // Environment should win
    assertEqual(config.indexer.github_token, 'env-token');

    if (originalToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = originalToken;

    cleanup();
  });

  // Cleanup after all tests
  cleanup();

  // Print summary
  console.log('\n========================================');
  console.log(`${passedCount} passed, ${testCount - passedCount} failed`);
  console.log('========================================');
  return testCount === passedCount ? 0 : 1;
}

describe('Config', () => {
  it('passes all tests', { timeout: 60000 }, async () => {
    const result = await runTests();
    if (typeof result === 'number') {
      expect(result).toBe(0);
    }
  });
});
