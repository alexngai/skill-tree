/**
 * Comprehensive tests for hierarchical/multi-tier skill sync
 *
 * Tests the ability for users to have personal skill trees while
 * syncing with larger team/organizational repositories.
 */

import { describe, it, expect } from 'vitest';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import {
  suite,
  test,
  assertEqual,
  assertTrue,
  assertFalse,
  assertNotNull,
  assertNull,
  assertArrayLength,
  printSummary,
} from './utils.js';
import {
  HierarchicalSyncAdapter,
  createHierarchicalSyncAdapter,
  createDefaultHierarchicalConfig,
  type HierarchicalSyncConfig,
  type SyncTierConfig,
} from '../src/sync/index.js';
import type { Skill, SkillScope, SkillNamespace, SkillVisibility } from '../src/types.js';
import { MemoryStorageAdapter } from '../src/storage/base.js';
import { SkillBank, createSkillBank } from '../src/skill-bank.js';

// Test data directories
const TEST_DIR = path.join(os.tmpdir(), `skill-tree-hierarchical-sync-test-${Date.now()}`);

// Helper to create a sample skill with namespace
function createSampleSkill(
  id: string,
  scope: SkillScope = 'personal',
  owner: string = 'test-agent',
  visibility: SkillVisibility = 'private'
): Skill {
  return {
    id,
    name: `Test Skill ${id}`,
    version: '1.0.0',
    description: `A ${scope} skill for testing`,
    problem: 'Test problem description',
    triggerConditions: [
      { type: 'pattern', value: 'test pattern', description: 'When this pattern occurs' },
    ],
    solution: '1. First step\n2. Second step',
    verification: 'Verify the skill works',
    examples: [
      { scenario: 'Basic usage', before: 'before', after: 'after' },
    ],
    author: owner,
    tags: ['testing', scope],
    createdAt: new Date('2024-01-15T10:00:00Z'),
    updatedAt: new Date('2024-01-15T10:00:00Z'),
    status: 'active',
    metrics: {
      usageCount: 0,
      successRate: 0,
      feedbackScores: [],
    },
    namespace: {
      scope,
      owner,
      visibility,
      team: scope === 'team' ? 'test-team' : undefined,
    },
  };
}

// Helper to setup test directory
async function setupTestDir(): Promise<void> {
  await fs.rm(TEST_DIR, { recursive: true, force: true });
  await fs.mkdir(TEST_DIR, { recursive: true });
}

// Helper to cleanup test directory
async function cleanupTestDir(): Promise<void> {
  await fs.rm(TEST_DIR, { recursive: true, force: true });
}

// Run all tests
async function runTests() {
  console.log('Running Hierarchical Sync Tests\n');

  await setupTestDir();

  // ============================================
  // Namespace Type Tests
  // ============================================
  suite('SkillNamespace Types');

  await test('creates skill with personal namespace', () => {
    const skill = createSampleSkill('personal-skill-1', 'personal', 'agent-1', 'private');
    assertNotNull(skill.namespace);
    assertEqual(skill.namespace!.scope, 'personal');
    assertEqual(skill.namespace!.owner, 'agent-1');
    assertEqual(skill.namespace!.visibility, 'private');
  });

  await test('creates skill with team namespace', () => {
    const skill = createSampleSkill('team-skill-1', 'team', 'engineering-team', 'team-only');
    assertNotNull(skill.namespace);
    assertEqual(skill.namespace!.scope, 'team');
    assertEqual(skill.namespace!.owner, 'engineering-team');
    assertEqual(skill.namespace!.visibility, 'team-only');
    assertEqual(skill.namespace!.team, 'test-team');
  });

  await test('creates skill with global namespace', () => {
    const skill = createSampleSkill('global-skill-1', 'global', 'community', 'public');
    assertNotNull(skill.namespace);
    assertEqual(skill.namespace!.scope, 'global');
    assertEqual(skill.namespace!.visibility, 'public');
  });

  // ============================================
  // Default Config Tests
  // ============================================
  suite('HierarchicalSyncConfig Creation');

  await test('creates default config with just agent ID', () => {
    const config = createDefaultHierarchicalConfig('test-agent-1');
    assertEqual(config.agent.id, 'test-agent-1');
    assertEqual(config.defaultScope, 'personal');
    assertEqual(config.defaultVisibility, 'private');
    assertTrue(config.tiers.length >= 1);
  });

  await test('creates config with team repository', () => {
    const config = createDefaultHierarchicalConfig('test-agent-1', {
      teamRepoUrl: 'git@github.com:org/team-skills.git',
      team: 'engineering',
    });
    assertEqual(config.agent.id, 'test-agent-1');
    assertEqual(config.agent.team, 'engineering');
    const teamTier = config.tiers.find(t => t.scope === 'team');
    assertNotNull(teamTier);
    assertEqual(teamTier!.remote?.url, 'git@github.com:org/team-skills.git');
  });

  await test('creates config with global repository', () => {
    const config = createDefaultHierarchicalConfig('test-agent-1', {
      globalRepoUrl: 'git@github.com:org/global-skills.git',
    });
    const globalTier = config.tiers.find(t => t.scope === 'global');
    assertNotNull(globalTier);
    assertTrue(globalTier!.readOnly === true);
  });

  await test('default scope strategies prefer higher scopes', () => {
    const config = createDefaultHierarchicalConfig('test-agent-1', {
      teamRepoUrl: 'git@github.com:org/team-skills.git',
    });
    assertEqual(config.conflicts.scopeStrategies?.['personal-vs-team'], 'higher-scope-wins');
    assertEqual(config.conflicts.scopeStrategies?.['personal-vs-global'], 'higher-scope-wins');
    assertEqual(config.conflicts.scopeStrategies?.['team-vs-global'], 'higher-scope-wins');
  });

  // ============================================
  // Storage Filtering Tests (Namespace-Aware)
  // ============================================
  suite('Namespace-Aware Storage Filtering');

  await test('filters skills by scope', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    // Add skills with different scopes
    await storage.saveSkill(createSampleSkill('personal-1', 'personal'));
    await storage.saveSkill(createSampleSkill('personal-2', 'personal'));
    await storage.saveSkill(createSampleSkill('team-1', 'team'));
    await storage.saveSkill(createSampleSkill('global-1', 'global'));

    const personalSkills = await storage.listSkills({ scope: 'personal' });
    assertEqual(personalSkills.length, 2);

    const teamSkills = await storage.listSkills({ scope: 'team' });
    assertEqual(teamSkills.length, 1);

    const globalSkills = await storage.listSkills({ scope: 'global' });
    assertEqual(globalSkills.length, 1);
  });

  await test('filters skills by owner', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    await storage.saveSkill(createSampleSkill('skill-1', 'personal', 'agent-1'));
    await storage.saveSkill(createSampleSkill('skill-2', 'personal', 'agent-1'));
    await storage.saveSkill(createSampleSkill('skill-3', 'personal', 'agent-2'));

    const agent1Skills = await storage.listSkills({ owner: 'agent-1' });
    assertEqual(agent1Skills.length, 2);

    const agent2Skills = await storage.listSkills({ owner: 'agent-2' });
    assertEqual(agent2Skills.length, 1);
  });

  await test('filters skills by visibility', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    await storage.saveSkill(createSampleSkill('private-1', 'personal', 'agent-1', 'private'));
    await storage.saveSkill(createSampleSkill('team-only-1', 'team', 'team', 'team-only'));
    await storage.saveSkill(createSampleSkill('public-1', 'global', 'global', 'public'));

    const privateSkills = await storage.listSkills({ visibility: 'private' });
    assertEqual(privateSkills.length, 1);

    const publicSkills = await storage.listSkills({ visibility: 'public' });
    assertEqual(publicSkills.length, 1);
  });

  await test('filters skills by multiple scopes', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    await storage.saveSkill(createSampleSkill('personal-1', 'personal'));
    await storage.saveSkill(createSampleSkill('team-1', 'team'));
    await storage.saveSkill(createSampleSkill('global-1', 'global'));

    const personalAndTeamSkills = await storage.listSkills({
      scope: ['personal', 'team'],
    });
    assertEqual(personalAndTeamSkills.length, 2);
  });

  await test('filters accessible skills for agent', async () => {
    const storage = new MemoryStorageAdapter();
    await storage.initialize();

    // Agent 1's private skill
    await storage.saveSkill(createSampleSkill('agent1-private', 'personal', 'agent-1', 'private'));
    // Agent 2's private skill
    await storage.saveSkill(createSampleSkill('agent2-private', 'personal', 'agent-2', 'private'));
    // Public skill
    await storage.saveSkill(createSampleSkill('public-skill', 'global', 'global', 'public'));
    // Team skill (agent 1 and 2 are in same team)
    const teamSkill = createSampleSkill('team-skill', 'team', 'test-team', 'team-only');
    teamSkill.namespace!.team = 'test-team';
    await storage.saveSkill(teamSkill);

    // Agent 1 should see: own private skill + public + team skills
    const agent1Skills = await storage.listSkills({
      accessibleBy: 'agent-1',
      accessibleByTeam: 'test-team',
    });
    assertEqual(agent1Skills.length, 3);

    // Agent 3 (different team) should only see public skills
    const agent3Skills = await storage.listSkills({
      accessibleBy: 'agent-3',
      accessibleByTeam: 'other-team',
    });
    assertEqual(agent3Skills.length, 1);
  });

  // ============================================
  // SkillBank Namespace Integration Tests
  // ============================================
  suite('SkillBank Namespace Integration');

  await test('SkillBank applies default namespace to new skills', async () => {
    const skillBank = createSkillBank({
      namespace: {
        agentId: 'test-agent',
        team: 'test-team',
        defaultScope: 'personal',
        defaultVisibility: 'private',
      },
    });
    await skillBank.initialize();

    // Create skill without namespace
    const skill: Skill = {
      id: 'new-skill',
      name: 'New Skill',
      version: '1.0.0',
      description: 'Test',
      problem: 'Problem',
      triggerConditions: [],
      solution: 'Solution',
      verification: 'Verify',
      examples: [],
      author: 'author',
      tags: [],
      createdAt: new Date(),
      updatedAt: new Date(),
      status: 'active',
      metrics: { usageCount: 0, successRate: 0, feedbackScores: [] },
    };

    await skillBank.saveSkill(skill);
    const savedSkill = await skillBank.getSkill('new-skill');
    assertNotNull(savedSkill);
    assertNotNull(savedSkill!.namespace);
    assertEqual(savedSkill!.namespace!.scope, 'personal');
    assertEqual(savedSkill!.namespace!.owner, 'test-agent');
    assertEqual(savedSkill!.namespace!.team, 'test-team');
    assertEqual(savedSkill!.namespace!.visibility, 'private');
  });

  await test('SkillBank preserves existing namespace', async () => {
    const skillBank = createSkillBank({
      namespace: {
        agentId: 'test-agent',
        defaultScope: 'personal',
        defaultVisibility: 'private',
      },
    });
    await skillBank.initialize();

    const skill = createSampleSkill('team-skill', 'team', 'other-owner', 'team-only');
    await skillBank.saveSkill(skill);

    const savedSkill = await skillBank.getSkill('team-skill');
    assertNotNull(savedSkill);
    assertEqual(savedSkill!.namespace!.scope, 'team');
    assertEqual(savedSkill!.namespace!.owner, 'other-owner');
  });

  await test('SkillBank lists personal skills', async () => {
    const skillBank = createSkillBank({
      namespace: {
        agentId: 'my-agent',
        team: 'my-team',
        defaultScope: 'personal',
        defaultVisibility: 'private',
      },
    });
    await skillBank.initialize();

    await skillBank.saveSkill(createSampleSkill('my-skill-1', 'personal', 'my-agent'));
    await skillBank.saveSkill(createSampleSkill('my-skill-2', 'personal', 'my-agent'));
    await skillBank.saveSkill(createSampleSkill('other-skill', 'personal', 'other-agent'));

    const personalSkills = await skillBank.listSkills({ scope: 'personal', owner: 'my-agent' });
    assertEqual(personalSkills.length, 2);
  });

  await test('SkillBank lists team skills', async () => {
    const skillBank = createSkillBank({
      namespace: {
        agentId: 'my-agent',
        team: 'my-team',
        defaultScope: 'personal',
        defaultVisibility: 'private',
      },
    });
    await skillBank.initialize();

    const teamSkill1 = createSampleSkill('team-skill-1', 'team', 'my-team', 'team-only');
    teamSkill1.namespace!.team = 'my-team';
    await skillBank.saveSkill(teamSkill1);

    const teamSkill2 = createSampleSkill('team-skill-2', 'team', 'other-team', 'team-only');
    teamSkill2.namespace!.team = 'other-team';
    await skillBank.saveSkill(teamSkill2);

    const teamSkills = await skillBank.listSkills({ scope: 'team', team: 'my-team' });
    assertEqual(teamSkills.length, 1);
    assertEqual(teamSkills[0].id, 'team-skill-1');
  });

  await test('SkillBank lists global skills', async () => {
    const skillBank = createSkillBank({
      namespace: {
        agentId: 'my-agent',
        defaultScope: 'personal',
        defaultVisibility: 'private',
      },
    });
    await skillBank.initialize();

    await skillBank.saveSkill(createSampleSkill('personal-skill', 'personal'));
    await skillBank.saveSkill(createSampleSkill('global-skill-1', 'global', 'global', 'public'));
    await skillBank.saveSkill(createSampleSkill('global-skill-2', 'global', 'global', 'public'));

    const globalSkills = await skillBank.listSkills({ scope: 'global', visibility: 'public' });
    assertEqual(globalSkills.length, 2);
  });

  await test('SkillBank lists accessible skills', async () => {
    const skillBank = createSkillBank({
      namespace: {
        agentId: 'my-agent',
        team: 'my-team',
        defaultScope: 'personal',
        defaultVisibility: 'private',
      },
    });
    await skillBank.initialize();

    // My private skill
    await skillBank.saveSkill(createSampleSkill('my-private', 'personal', 'my-agent', 'private'));
    // Other agent's private skill (should NOT be visible)
    await skillBank.saveSkill(createSampleSkill('other-private', 'personal', 'other-agent', 'private'));
    // Public skill
    await skillBank.saveSkill(createSampleSkill('public-skill', 'global', 'global', 'public'));
    // Team skill in my team
    const teamSkill = createSampleSkill('my-team-skill', 'team', 'my-team', 'team-only');
    teamSkill.namespace!.team = 'my-team';
    await skillBank.saveSkill(teamSkill);

    const accessibleSkills = await skillBank.listSkills({ accessibleBy: 'my-agent', accessibleByTeam: 'my-team' });
    // Should see: my-private, public-skill, my-team-skill (3 total)
    assertEqual(accessibleSkills.length, 3);
  });

  await test('SkillBank stats include namespace breakdown', async () => {
    const skillBank = createSkillBank({
      namespace: {
        agentId: 'my-agent',
        defaultScope: 'personal',
        defaultVisibility: 'private',
      },
    });
    await skillBank.initialize();

    await skillBank.saveSkill(createSampleSkill('personal-1', 'personal', 'owner', 'private'));
    await skillBank.saveSkill(createSampleSkill('personal-2', 'personal', 'owner', 'private'));
    await skillBank.saveSkill(createSampleSkill('team-1', 'team', 'owner', 'team-only'));
    await skillBank.saveSkill(createSampleSkill('global-1', 'global', 'owner', 'public'));

    const stats = await skillBank.getStats();
    assertNotNull(stats.byScope);
    assertEqual(stats.byScope!.personal, 2);
    assertEqual(stats.byScope!.team, 1);
    assertEqual(stats.byScope!.global, 1);

    assertNotNull(stats.byVisibility);
    assertEqual(stats.byVisibility!.private, 2);
    assertEqual(stats.byVisibility!['team-only'], 1);
    assertEqual(stats.byVisibility!.public, 1);
  });

  // ============================================
  // HierarchicalSyncAdapter Basic Tests
  // ============================================
  suite('HierarchicalSyncAdapter Basic Operations');

  await test('creates adapter with config', async () => {
    const config = createDefaultHierarchicalConfig('test-agent');
    const adapter = createHierarchicalSyncAdapter({
      basePath: path.join(TEST_DIR, 'adapter-test-1'),
      config,
    });
    assertNotNull(adapter);
  });

  await test('initializes adapter and creates tier directories', async () => {
    const config = createDefaultHierarchicalConfig('test-agent');
    const adapter = createHierarchicalSyncAdapter({
      basePath: path.join(TEST_DIR, 'adapter-test-2'),
      config,
    });
    await adapter.initialize();

    // Check personal tier directory was created
    const personalDir = path.join(TEST_DIR, 'adapter-test-2', 'personal');
    const exists = await fs.stat(personalDir).then(() => true).catch(() => false);
    assertTrue(exists);
  });

  await test('saves skill to correct tier based on namespace', async () => {
    const basePath = path.join(TEST_DIR, 'adapter-test-3');
    const config = createDefaultHierarchicalConfig('test-agent');
    const adapter = createHierarchicalSyncAdapter({ basePath, config });
    await adapter.initialize();

    const personalSkill = createSampleSkill('my-personal-skill', 'personal', 'test-agent');
    await adapter.saveSkill(personalSkill);

    const skillPath = path.join(basePath, 'personal', 'skills', 'my-personal-skill', 'SKILL.md');
    const exists = await fs.stat(skillPath).then(() => true).catch(() => false);
    assertTrue(exists);
  });

  await test('retrieves skill from correct tier', async () => {
    const basePath = path.join(TEST_DIR, 'adapter-test-4');
    const config = createDefaultHierarchicalConfig('test-agent');
    const adapter = createHierarchicalSyncAdapter({ basePath, config });
    await adapter.initialize();

    const skill = createSampleSkill('test-skill', 'personal', 'test-agent');
    await adapter.saveSkill(skill);

    const retrieved = await adapter.getSkill('test-skill');
    assertNotNull(retrieved);
    assertEqual(retrieved!.id, 'test-skill');
    assertEqual(retrieved!.namespace!.scope, 'personal');
  });

  await test('lists skills across tiers', async () => {
    const basePath = path.join(TEST_DIR, 'adapter-test-5');
    const config = createDefaultHierarchicalConfig('test-agent');
    const adapter = createHierarchicalSyncAdapter({ basePath, config });
    await adapter.initialize();

    await adapter.saveSkill(createSampleSkill('skill-1', 'personal', 'test-agent'));
    await adapter.saveSkill(createSampleSkill('skill-2', 'personal', 'test-agent'));

    const skills = await adapter.listSkills();
    assertEqual(skills.length, 2);
  });

  await test('lists skills filtered by scope', async () => {
    const basePath = path.join(TEST_DIR, 'adapter-test-6');
    const config = createDefaultHierarchicalConfig('test-agent');
    const adapter = createHierarchicalSyncAdapter({ basePath, config });
    await adapter.initialize();

    await adapter.saveSkill(createSampleSkill('personal-skill', 'personal', 'test-agent'));

    const personalSkills = await adapter.listSkills({ scopes: ['personal'] });
    assertEqual(personalSkills.length, 1);

    const teamSkills = await adapter.listSkills({ scopes: ['team'] });
    assertEqual(teamSkills.length, 0);
  });

  // ============================================
  // Skill Promotion Tests
  // ============================================
  suite('Skill Promotion Between Tiers');

  await test('promotes skill from personal to team tier', async () => {
    const basePath = path.join(TEST_DIR, 'promote-test-1');
    const config = createDefaultHierarchicalConfig('test-agent', {
      team: 'test-team',
    });
    // Add a team tier without remote (local only for testing)
    config.tiers.push({
      name: 'team',
      scope: 'team',
      enabled: true,
      localPath: path.join(basePath, 'team'),
      skillsPath: 'skills/',
    });

    const adapter = createHierarchicalSyncAdapter({ basePath, config });
    await adapter.initialize();

    // Create and save a personal skill
    const personalSkill = createSampleSkill('promotable-skill', 'personal', 'test-agent');
    await adapter.saveSkill(personalSkill);

    // Promote to team
    const promotion = await adapter.promoteSkill('promotable-skill', {
      targetTier: 'team',
      newVisibility: 'team-only',
    });

    assertEqual(promotion.fromTier, 'personal');
    assertEqual(promotion.toTier, 'team');

    // Skill should exist in team tier now
    const promotedSkill = await adapter.getSkill('promotable-skill', { scope: 'team' });
    assertNotNull(promotedSkill);
    assertEqual(promotedSkill!.namespace!.scope, 'team');
  });

  await test('promotes skill with custom ID to avoid collision', async () => {
    const basePath = path.join(TEST_DIR, 'promote-test-2');
    const config = createDefaultHierarchicalConfig('test-agent', {
      team: 'test-team',
    });
    config.tiers.push({
      name: 'team',
      scope: 'team',
      enabled: true,
      localPath: path.join(basePath, 'team'),
      skillsPath: 'skills/',
    });

    const adapter = createHierarchicalSyncAdapter({ basePath, config });
    await adapter.initialize();

    const personalSkill = createSampleSkill('my-skill', 'personal', 'test-agent');
    await adapter.saveSkill(personalSkill);

    const promotion = await adapter.promoteSkill('my-skill', {
      targetTier: 'team',
      newSkillId: 'team-my-skill',
    });

    assertEqual(promotion.newSkillId, 'team-my-skill');
  });

  await test('keeps original skill when promoting with keepOriginal option', async () => {
    const basePath = path.join(TEST_DIR, 'promote-test-3');
    const config = createDefaultHierarchicalConfig('test-agent', {
      team: 'test-team',
    });
    config.tiers.push({
      name: 'team',
      scope: 'team',
      enabled: true,
      localPath: path.join(basePath, 'team'),
      skillsPath: 'skills/',
    });

    const adapter = createHierarchicalSyncAdapter({ basePath, config });
    await adapter.initialize();

    await adapter.saveSkill(createSampleSkill('shared-skill', 'personal', 'test-agent'));

    await adapter.promoteSkill('shared-skill', {
      targetTier: 'team',
      keepOriginal: true,
    });

    // Both should exist
    const personalSkill = await adapter.getSkill('shared-skill', { scope: 'personal' });
    const teamSkill = await adapter.getSkill('shared-skill', { scope: 'team' });
    assertNotNull(personalSkill);
    assertNotNull(teamSkill);
  });

  // ============================================
  // Skill Demotion Tests
  // ============================================
  suite('Skill Demotion Between Tiers');

  await test('creates personal copy of team skill', async () => {
    const basePath = path.join(TEST_DIR, 'demote-test-1');
    const config = createDefaultHierarchicalConfig('test-agent', {
      team: 'test-team',
    });
    config.tiers.push({
      name: 'team',
      scope: 'team',
      enabled: true,
      localPath: path.join(basePath, 'team'),
      skillsPath: 'skills/',
    });

    const adapter = createHierarchicalSyncAdapter({ basePath, config });
    await adapter.initialize();

    // Create a team skill
    const teamSkill = createSampleSkill('team-pattern', 'team', 'test-team', 'team-only');
    teamSkill.namespace!.team = 'test-team';
    await adapter.saveSkill(teamSkill);

    // Demote to personal
    const demotedSkill = await adapter.demoteSkill('team-pattern', {
      targetTier: 'personal',
    });

    assertNotNull(demotedSkill);
    assertEqual(demotedSkill.namespace!.scope, 'personal');
    assertEqual(demotedSkill.namespace!.owner, 'test-agent');
    assertEqual(demotedSkill.namespace!.visibility, 'private');
  });

  await test('marks demoted skill as fork when requested', async () => {
    const basePath = path.join(TEST_DIR, 'demote-test-2');
    const config = createDefaultHierarchicalConfig('test-agent', {
      team: 'test-team',
    });
    config.tiers.push({
      name: 'team',
      scope: 'team',
      enabled: true,
      localPath: path.join(basePath, 'team'),
      skillsPath: 'skills/',
    });

    const adapter = createHierarchicalSyncAdapter({ basePath, config });
    await adapter.initialize();

    const teamSkill = createSampleSkill('shared-pattern', 'team', 'test-team', 'team-only');
    teamSkill.namespace!.team = 'test-team';
    await adapter.saveSkill(teamSkill);

    const demotedSkill = await adapter.demoteSkill('shared-pattern', {
      targetTier: 'personal',
      markAsFork: true,
    });

    assertNotNull(demotedSkill.derivedFrom);
    assertTrue(demotedSkill.derivedFrom!.includes('shared-pattern'));
  });

  // ============================================
  // Cross-Tier Conflict Detection Tests
  // ============================================
  suite('Cross-Tier Conflict Detection');

  await test('detects ID collision across tiers', async () => {
    const basePath = path.join(TEST_DIR, 'conflict-test-1');
    const config = createDefaultHierarchicalConfig('test-agent', {
      team: 'test-team',
    });
    config.tiers.push({
      name: 'team',
      scope: 'team',
      enabled: true,
      localPath: path.join(basePath, 'team'),
      skillsPath: 'skills/',
    });

    const adapter = createHierarchicalSyncAdapter({ basePath, config });
    await adapter.initialize();

    // Create skills with same ID in different tiers
    await adapter.saveSkill(createSampleSkill('conflicting-skill', 'personal', 'test-agent'));

    const teamSkill = createSampleSkill('conflicting-skill', 'team', 'test-team', 'team-only');
    teamSkill.namespace!.team = 'test-team';
    await adapter.saveSkill(teamSkill);

    const conflicts = await adapter.detectCrossTierConflicts();
    assertTrue(conflicts.length > 0);
    assertEqual(conflicts[0].lowerTierSkillId, 'conflicting-skill');
    assertEqual(conflicts[0].higherTierSkillId, 'conflicting-skill');
  });

  await test('suggests appropriate resolution based on similarity', async () => {
    const basePath = path.join(TEST_DIR, 'conflict-test-2');
    const config = createDefaultHierarchicalConfig('test-agent', {
      team: 'test-team',
    });
    config.tiers.push({
      name: 'team',
      scope: 'team',
      enabled: true,
      localPath: path.join(basePath, 'team'),
      skillsPath: 'skills/',
    });

    const adapter = createHierarchicalSyncAdapter({ basePath, config });
    await adapter.initialize();

    // Create nearly identical skills
    const personalSkill = createSampleSkill('similar-skill', 'personal', 'test-agent');
    await adapter.saveSkill(personalSkill);

    const teamSkill = createSampleSkill('similar-skill', 'team', 'test-team', 'team-only');
    teamSkill.namespace!.team = 'test-team';
    await adapter.saveSkill(teamSkill);

    const conflicts = await adapter.detectCrossTierConflicts();
    assertTrue(conflicts.length > 0);
    // High similarity should suggest delete-lower or merge
    assertTrue(['delete-lower', 'merge'].includes(conflicts[0].suggestion));
  });

  // ============================================
  // Status and Multi-Tier Info Tests
  // ============================================
  suite('Status and Multi-Tier Information');

  await test('returns status for all configured tiers', async () => {
    const basePath = path.join(TEST_DIR, 'status-test-1');
    const config = createDefaultHierarchicalConfig('test-agent');
    const adapter = createHierarchicalSyncAdapter({ basePath, config });
    await adapter.initialize();

    const statuses = await adapter.status();
    assertTrue(statuses.size >= 1);
    assertTrue(statuses.has('personal'));
  });

  // Cleanup
  await cleanupTestDir();

  // Print summary
  return printSummary();
}

// Vitest wrapper
describe('HierarchicalSync', () => {
  it('passes all tests', async () => {
    const failed = await runTests();
    expect(failed).toBe(0);
  });
});
