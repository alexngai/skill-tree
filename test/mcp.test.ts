import { describe, it, expect } from 'vitest';
/**
 * Tests for MCP (Model Context Protocol) integration
 */

import {
  MemoryStorageAdapter,
  SkillGraphServer,
  // MCP tools
  allTools,
  getToolDefinition,
  getToolNames,
  loadoutTools,
  skillTools,
  loadoutListTool,
  loadoutSearchTool,
  loadoutAddTool,
  loadoutRemoveTool,
  loadoutProfileTool,
  loadoutSetTool,
  skillExpandTool,
  skillCollapseTool,
  skillUseTool,
  skillGetTool,
  // MCP handlers and server
  createToolHandlers,
  executeToolCall,
  createMcpServer,
  SkillTreeMcpServer,
  type Skill,
} from '../src/index.js';

// Simple test runner
let passed = 0;
let failed = 0;

function test(name: string, fn: () => void | Promise<void>) {
  const result = fn();
  if (result instanceof Promise) {
    return result
      .then(() => {
        passed++;
        console.log(`  \u2713 ${name}`);
      })
      .catch((error: Error) => {
        failed++;
        console.log(`  \u2717 ${name}`);
        console.log(`    ${error.message}`);
      });
  } else {
    passed++;
    console.log(`  \u2713 ${name}`);
  }
}

function section(name: string) {
  console.log(`\n${name}:`);
}

// Helper to create test skills
function createTestSkill(overrides: Partial<Skill> = {}): Skill {
  const id = overrides.id ?? `skill-${Math.random().toString(36).slice(2, 8)}`;
  return {
    id,
    name: overrides.name ?? `Test Skill ${id}`,
    version: '1.0.0',
    description: overrides.description ?? 'A test skill for MCP testing',
    problem: overrides.problem ?? 'Test problem',
    triggerConditions: overrides.triggerConditions ?? [],
    solution: overrides.solution ?? 'Test solution steps',
    verification: overrides.verification ?? 'Test verification',
    examples: overrides.examples ?? [],
    author: overrides.author ?? 'test',
    tags: overrides.tags ?? ['test'],
    createdAt: new Date(),
    updatedAt: new Date(),
    status: overrides.status ?? 'active',
    metrics: overrides.metrics ?? {
      usageCount: 0,
      successRate: 0.8,
      feedbackScores: [],
    },
    serving: overrides.serving,
  };
}

// Helper: create a SkillGraphServer with preloaded skills
async function createServerWithSkills(skills: Skill[]): Promise<SkillGraphServer> {
  const storage = new MemoryStorageAdapter();
  await storage.initialize();
  for (const skill of skills) {
    await storage.saveSkill(skill);
  }
  const server = new SkillGraphServer(storage);
  await server.initialize();
  return server;
}

async function runTests() {
  console.log('========================================');
  console.log('MCP Module Tests');
  console.log('========================================');

  // ===========================================================================
  // Tool Definitions Tests
  // ===========================================================================

  section('Tool Definitions - allTools');

  await test('exports all 10 tools (6 loadout + 4 skill)', () => {
    if (allTools.length !== 10) {
      throw new Error(`Expected 10 tools, got ${allTools.length}`);
    }
  });

  await test('loadoutTools has 6 tools', () => {
    if (loadoutTools.length !== 6) {
      throw new Error(`Expected 6 loadout tools, got ${loadoutTools.length}`);
    }
  });

  await test('skillTools has 4 tools', () => {
    if (skillTools.length !== 4) {
      throw new Error(`Expected 4 skill tools, got ${skillTools.length}`);
    }
  });

  await test('every tool has name, description, and inputSchema', () => {
    for (const tool of allTools) {
      if (!tool.name) throw new Error(`Tool missing name`);
      if (!tool.description) throw new Error(`Tool ${tool.name} missing description`);
      if (!tool.inputSchema) throw new Error(`Tool ${tool.name} missing inputSchema`);
      if (tool.inputSchema.type !== 'object') {
        throw new Error(`Tool ${tool.name} inputSchema.type should be 'object'`);
      }
    }
  });

  await test('tool names are unique', () => {
    const names = allTools.map((t) => t.name);
    const unique = new Set(names);
    if (unique.size !== names.length) {
      throw new Error(`Duplicate tool names found`);
    }
  });

  section('Tool Definitions - getToolDefinition()');

  await test('returns tool by name', () => {
    const tool = getToolDefinition('loadout_list');
    if (!tool) throw new Error('loadout_list not found');
    if (tool.name !== 'loadout_list') throw new Error('Wrong tool returned');
  });

  await test('returns undefined for unknown tool', () => {
    const tool = getToolDefinition('nonexistent');
    if (tool !== undefined) throw new Error('Expected undefined');
  });

  section('Tool Definitions - getToolNames()');

  await test('returns all tool names', () => {
    const names = getToolNames();
    if (names.length !== 10) throw new Error(`Expected 10 names, got ${names.length}`);
    if (!names.includes('loadout_list')) throw new Error('Missing loadout_list');
    if (!names.includes('skill_expand')) throw new Error('Missing skill_expand');
  });

  section('Tool Definitions - Individual Tools');

  await test('loadoutListTool has filter parameter', () => {
    const props = loadoutListTool.inputSchema.properties as Record<string, unknown>;
    if (!props.filter) throw new Error('Missing filter property');
  });

  await test('loadoutSearchTool requires query', () => {
    if (!loadoutSearchTool.inputSchema.required?.includes('query')) {
      throw new Error('query should be required');
    }
  });

  await test('loadoutAddTool requires skill_ids', () => {
    if (!loadoutAddTool.inputSchema.required?.includes('skill_ids')) {
      throw new Error('skill_ids should be required');
    }
  });

  await test('loadoutRemoveTool requires skill_ids', () => {
    if (!loadoutRemoveTool.inputSchema.required?.includes('skill_ids')) {
      throw new Error('skill_ids should be required');
    }
  });

  await test('loadoutProfileTool requires name', () => {
    if (!loadoutProfileTool.inputSchema.required?.includes('name')) {
      throw new Error('name should be required');
    }
  });

  await test('loadoutSetTool has tags parameter', () => {
    const props = loadoutSetTool.inputSchema.properties as Record<string, unknown>;
    if (!props.tags) throw new Error('Missing tags property');
  });

  await test('skillExpandTool requires skill_id', () => {
    if (!skillExpandTool.inputSchema.required?.includes('skill_id')) {
      throw new Error('skill_id should be required');
    }
  });

  await test('skillCollapseTool requires skill_id', () => {
    if (!skillCollapseTool.inputSchema.required?.includes('skill_id')) {
      throw new Error('skill_id should be required');
    }
  });

  await test('skillUseTool requires skill_id', () => {
    if (!skillUseTool.inputSchema.required?.includes('skill_id')) {
      throw new Error('skill_id should be required');
    }
  });

  await test('skillGetTool requires skill_id', () => {
    if (!skillGetTool.inputSchema.required?.includes('skill_id')) {
      throw new Error('skill_id should be required');
    }
  });

  // ===========================================================================
  // Tool Handlers Tests
  // ===========================================================================

  section('Tool Handlers - createToolHandlers()');

  await test('creates handlers for all static tools', async () => {
    const server = await createServerWithSkills([]);
    const handlers = createToolHandlers(server);

    const expectedHandlers = [
      'loadout_list', 'loadout_search', 'loadout_add', 'loadout_remove',
      'loadout_profile', 'loadout_set', 'skill_expand', 'skill_collapse',
      'skill_use', 'skill_get',
    ];

    for (const name of expectedHandlers) {
      if (typeof handlers[name] !== 'function') {
        throw new Error(`Missing handler: ${name}`);
      }
    }
  });

  section('Tool Handlers - executeToolCall()');

  await test('returns error for unknown tool', async () => {
    const server = await createServerWithSkills([]);
    const handlers = createToolHandlers(server);
    const result = await executeToolCall(handlers, 'unknown_tool', {});

    if (result.success !== false) throw new Error('Expected failure');
    if (!result.error?.includes('Unknown tool')) throw new Error('Wrong error message');
  });

  section('Tool Handlers - loadout_list');

  await test('returns empty loadout when nothing loaded', async () => {
    const server = await createServerWithSkills([]);
    const handlers = createToolHandlers(server);
    const result = await executeToolCall(handlers, 'loadout_list', {});

    if (!result.success) throw new Error(`Failed: ${result.error}`);
    const data = result.data as { available: unknown[]; pending: string[] };
    if (!data) throw new Error('No data returned');
    if (data.available.length !== 0) throw new Error('Expected empty available');
  });

  await test('returns skills after adding to loadout', async () => {
    const skill = createTestSkill({ id: 'test-skill-1' });
    const server = await createServerWithSkills([skill]);
    await server.setLoadout({ include: ['test-skill-1'] });
    const handlers = createToolHandlers(server);

    const result = await executeToolCall(handlers, 'loadout_list', {});
    if (!result.success) throw new Error(`Failed: ${result.error}`);
    const data = result.data as { available: unknown[] };
    if (data.available.length !== 1) {
      throw new Error(`Expected 1 skill, got ${data.available.length}`);
    }
  });

  await test('filters by expanded', async () => {
    const skill = createTestSkill({ id: 'filter-skill' });
    const server = await createServerWithSkills([skill]);
    await server.setLoadout({ include: ['filter-skill'] });
    const handlers = createToolHandlers(server);

    // Not expanded yet
    let result = await executeToolCall(handlers, 'loadout_list', { filter: 'expanded' });
    if (!result.success) throw new Error(`Failed: ${result.error}`);
    let data = result.data as { available: unknown[] };
    if (data.available.length !== 0) {
      throw new Error('Expected 0 expanded skills');
    }

    // Expand it
    server.expandSkill('filter-skill');

    result = await executeToolCall(handlers, 'loadout_list', { filter: 'expanded' });
    if (!result.success) throw new Error(`Failed: ${result.error}`);
    data = result.data as { available: unknown[] };
    if (data.available.length !== 1) {
      throw new Error('Expected 1 expanded skill');
    }
  });

  section('Tool Handlers - loadout_search');

  await test('returns error when query missing', async () => {
    const server = await createServerWithSkills([]);
    const handlers = createToolHandlers(server);
    const result = await executeToolCall(handlers, 'loadout_search', {});

    if (result.success !== false) throw new Error('Expected failure');
    if (!result.error?.includes('query')) throw new Error('Wrong error message');
  });

  await test('finds skills by name', async () => {
    const skill = createTestSkill({ id: 'typescript-config', name: 'TypeScript Config' });
    const server = await createServerWithSkills([skill]);
    const handlers = createToolHandlers(server);

    const result = await executeToolCall(handlers, 'loadout_search', { query: 'typescript' });
    if (!result.success) throw new Error(`Failed: ${result.error}`);
    const data = result.data as unknown[];
    if (data.length !== 1) throw new Error(`Expected 1 result, got ${data.length}`);
  });

  await test('returns empty for no matches', async () => {
    const server = await createServerWithSkills([createTestSkill()]);
    const handlers = createToolHandlers(server);

    const result = await executeToolCall(handlers, 'loadout_search', { query: 'zzz-nonexistent' });
    if (!result.success) throw new Error(`Failed: ${result.error}`);
    const data = result.data as unknown[];
    if (data.length !== 0) throw new Error(`Expected 0 results, got ${data.length}`);
  });

  section('Tool Handlers - loadout_add');

  await test('returns error when skill_ids missing', async () => {
    const server = await createServerWithSkills([]);
    const handlers = createToolHandlers(server);
    const result = await executeToolCall(handlers, 'loadout_add', {});

    if (result.success !== false) throw new Error('Expected failure');
  });

  await test('adds skills to loadout', async () => {
    const skill = createTestSkill({ id: 'add-test' });
    const server = await createServerWithSkills([skill]);
    const handlers = createToolHandlers(server);

    const result = await executeToolCall(handlers, 'loadout_add', { skill_ids: ['add-test'] });
    if (!result.success) throw new Error(`Failed: ${result.error}`);
    const data = result.data as { added: string[] };
    if (data.added.length !== 1) throw new Error('Expected 1 added skill');
  });

  section('Tool Handlers - loadout_remove');

  await test('returns error when skill_ids missing', async () => {
    const server = await createServerWithSkills([]);
    const handlers = createToolHandlers(server);
    const result = await executeToolCall(handlers, 'loadout_remove', {});

    if (result.success !== false) throw new Error('Expected failure');
  });

  await test('removes skills from loadout', async () => {
    const skill = createTestSkill({ id: 'remove-test' });
    const server = await createServerWithSkills([skill]);
    await server.setLoadout({ include: ['remove-test'] });
    const handlers = createToolHandlers(server);

    const result = await executeToolCall(handlers, 'loadout_remove', { skill_ids: ['remove-test'] });
    if (!result.success) throw new Error(`Failed: ${result.error}`);
    const data = result.data as { removed: string[] };
    if (data.removed.length !== 1) throw new Error('Expected 1 removed skill');
  });

  section('Tool Handlers - loadout_profile');

  await test('returns error when name missing', async () => {
    const server = await createServerWithSkills([]);
    const handlers = createToolHandlers(server);
    const result = await executeToolCall(handlers, 'loadout_profile', {});

    if (result.success !== false) throw new Error('Expected failure');
  });

  section('Tool Handlers - skill_expand');

  await test('returns error when skill_id missing', async () => {
    const server = await createServerWithSkills([]);
    const handlers = createToolHandlers(server);
    const result = await executeToolCall(handlers, 'skill_expand', {});

    if (result.success !== false) throw new Error('Expected failure');
  });

  await test('expands a skill in the loadout', async () => {
    const skill = createTestSkill({ id: 'expand-test', name: 'Expand Test Skill' });
    const server = await createServerWithSkills([skill]);
    await server.setLoadout({ include: ['expand-test'] });
    const handlers = createToolHandlers(server);

    const result = await executeToolCall(handlers, 'skill_expand', { skill_id: 'expand-test' });
    if (!result.success) throw new Error(`Failed: ${result.error}`);
    const data = result.data as { id: string; name: string };
    if (data.id !== 'expand-test') throw new Error('Wrong skill returned');
    if (data.name !== 'Expand Test Skill') throw new Error('Wrong name');
  });

  await test('returns error for skill not in loadout', async () => {
    const server = await createServerWithSkills([]);
    const handlers = createToolHandlers(server);
    const result = await executeToolCall(handlers, 'skill_expand', { skill_id: 'nonexistent' });

    if (result.success !== false) throw new Error('Expected failure');
  });

  section('Tool Handlers - skill_collapse');

  await test('collapses an expanded skill', async () => {
    const skill = createTestSkill({ id: 'collapse-test' });
    const server = await createServerWithSkills([skill]);
    await server.setLoadout({ include: ['collapse-test'] });
    server.expandSkill('collapse-test');
    const handlers = createToolHandlers(server);

    const result = await executeToolCall(handlers, 'skill_collapse', { skill_id: 'collapse-test' });
    if (!result.success) throw new Error(`Failed: ${result.error}`);
    const data = result.data as { collapsed: boolean };
    if (!data.collapsed) throw new Error('Expected collapsed: true');
  });

  section('Tool Handlers - skill_use');

  await test('records usage and returns skill', async () => {
    const skill = createTestSkill({ id: 'use-test' });
    const server = await createServerWithSkills([skill]);
    await server.setLoadout({ include: ['use-test'] });
    const handlers = createToolHandlers(server);

    const result = await executeToolCall(handlers, 'skill_use', { skill_id: 'use-test' });
    if (!result.success) throw new Error(`Failed: ${result.error}`);
    const data = result.data as { id: string };
    if (data.id !== 'use-test') throw new Error('Wrong skill returned');
  });

  await test('returns error for missing skill_id', async () => {
    const server = await createServerWithSkills([]);
    const handlers = createToolHandlers(server);
    const result = await executeToolCall(handlers, 'skill_use', {});

    if (result.success !== false) throw new Error('Expected failure');
  });

  section('Tool Handlers - skill_get');

  await test('returns skill summary when not expanded', async () => {
    const skill = createTestSkill({ id: 'get-test', name: 'Get Test' });
    const server = await createServerWithSkills([skill]);
    await server.setLoadout({ include: ['get-test'] });
    const handlers = createToolHandlers(server);

    const result = await executeToolCall(handlers, 'skill_get', { skill_id: 'get-test' });
    if (!result.success) throw new Error(`Failed: ${result.error}`);
    const data = result.data as { id: string; expanded: boolean };
    if (data.expanded !== false) throw new Error('Expected not expanded');
  });

  await test('returns full skill when expanded', async () => {
    const skill = createTestSkill({ id: 'get-expanded', name: 'Get Expanded' });
    const server = await createServerWithSkills([skill]);
    await server.setLoadout({ include: ['get-expanded'] });
    server.expandSkill('get-expanded');
    const handlers = createToolHandlers(server);

    const result = await executeToolCall(handlers, 'skill_get', { skill_id: 'get-expanded' });
    if (!result.success) throw new Error(`Failed: ${result.error}`);
    const data = result.data as { id: string; solution: string };
    if (!data.solution) throw new Error('Expected full skill with solution');
  });

  await test('returns null for unknown skill', async () => {
    const server = await createServerWithSkills([]);
    const handlers = createToolHandlers(server);
    const result = await executeToolCall(handlers, 'skill_get', { skill_id: 'nonexistent' });

    if (!result.success) throw new Error('Expected success with null data');
    if (result.data !== null) throw new Error('Expected null');
  });

  section('Tool Handlers - loadout_set');

  await test('sets loadout from criteria when permitted', async () => {
    const skill = createTestSkill({ id: 'set-test', tags: ['python'] });
    const storage = new MemoryStorageAdapter();
    await storage.initialize();
    await storage.saveSkill(skill);
    const server = new SkillGraphServer(storage, { agentCanSetLoadout: true });
    await server.initialize();
    const handlers = createToolHandlers(server);

    const result = await executeToolCall(handlers, 'loadout_set', { tags: ['python'] });
    if (!result.success) throw new Error(`Failed: ${result.error}`);
  });

  await test('returns error when not permitted', async () => {
    const server = await createServerWithSkills([]);
    // agentCanSetLoadout defaults to false
    const handlers = createToolHandlers(server);
    const result = await executeToolCall(handlers, 'loadout_set', { tags: ['python'] });

    if (result.success !== false) throw new Error('Expected failure');
  });

  // ===========================================================================
  // MCP Server Tests
  // ===========================================================================

  section('SkillTreeMcpServer - constructor');

  await test('creates server with default config', async () => {
    const graphServer = await createServerWithSkills([]);
    const mcpServer = createMcpServer(graphServer);

    const info = mcpServer.getServerInfo();
    if (info.name !== 'skill-tree') throw new Error(`Expected name 'skill-tree', got '${info.name}'`);
    if (info.version !== '1.0.0') throw new Error(`Expected version '1.0.0', got '${info.version}'`);
  });

  await test('creates server with custom config', async () => {
    const graphServer = await createServerWithSkills([]);
    const mcpServer = createMcpServer(graphServer, {
      name: 'my-server',
      version: '2.0.0',
    });

    const info = mcpServer.getServerInfo();
    if (info.name !== 'my-server') throw new Error('Wrong name');
    if (info.version !== '2.0.0') throw new Error('Wrong version');
  });

  section('SkillTreeMcpServer - getTools()');

  await test('returns static tools', async () => {
    const graphServer = await createServerWithSkills([]);
    const mcpServer = createMcpServer(graphServer);

    const tools = mcpServer.getTools();
    if (tools.length !== 10) {
      throw new Error(`Expected 10 static tools, got ${tools.length}`);
    }
  });

  await test('includes dynamic tools for expanded skills', async () => {
    const skill = createTestSkill({ id: 'dynamic-test', name: 'Dynamic Test' });
    const graphServer = await createServerWithSkills([skill]);
    await graphServer.setLoadout({ include: ['dynamic-test'] });
    graphServer.expandSkill('dynamic-test');

    const mcpServer = createMcpServer(graphServer);

    const tools = mcpServer.getTools();
    // 10 static + 1 dynamic
    if (tools.length !== 11) {
      throw new Error(`Expected 11 tools (10 static + 1 dynamic), got ${tools.length}`);
    }
    const dynamicTool = tools.find((t) => t.name === 'skill_dynamic-test');
    if (!dynamicTool) throw new Error('Dynamic tool not found');
    if (!dynamicTool.description.includes('Dynamic Test')) {
      throw new Error('Dynamic tool description should include skill name');
    }
  });

  await test('does not include dynamic tools when disabled', async () => {
    const skill = createTestSkill({ id: 'no-dynamic' });
    const graphServer = await createServerWithSkills([skill]);
    await graphServer.setLoadout({ include: ['no-dynamic'] });
    graphServer.expandSkill('no-dynamic');

    const mcpServer = createMcpServer(graphServer, { dynamicTools: false });

    const tools = mcpServer.getTools();
    if (tools.length !== 10) {
      throw new Error(`Expected 10 tools (no dynamic), got ${tools.length}`);
    }
  });

  section('SkillTreeMcpServer - executeTool()');

  await test('executes a static tool', async () => {
    const graphServer = await createServerWithSkills([]);
    const mcpServer = createMcpServer(graphServer);

    const result = await mcpServer.executeTool('loadout_list', {});
    if (!result.success) throw new Error(`Failed: ${result.error}`);
  });

  await test('executes dynamic skill tool', async () => {
    const skill = createTestSkill({ id: 'exec-dynamic' });
    const graphServer = await createServerWithSkills([skill]);
    await graphServer.setLoadout({ include: ['exec-dynamic'] });
    graphServer.expandSkill('exec-dynamic');

    const mcpServer = createMcpServer(graphServer);

    const result = await mcpServer.executeTool('skill_exec-dynamic', {});
    if (!result.success) throw new Error(`Failed: ${result.error}`);
  });

  await test('returns error for unknown tool', async () => {
    const graphServer = await createServerWithSkills([]);
    const mcpServer = createMcpServer(graphServer);

    const result = await mcpServer.executeTool('nonexistent', {});
    if (result.success !== false) throw new Error('Expected failure');
  });

  section('SkillTreeMcpServer - onToolsChanged()');

  await test('notifies when tools change (expand/collapse)', async () => {
    const skill = createTestSkill({ id: 'notify-test' });
    const graphServer = await createServerWithSkills([skill]);
    await graphServer.setLoadout({ include: ['notify-test'] });

    const mcpServer = createMcpServer(graphServer);

    let notified = false;
    mcpServer.onToolsChanged(() => {
      notified = true;
    });

    graphServer.expandSkill('notify-test');

    // Event is sync, so should be notified immediately
    if (!notified) throw new Error('Expected tools changed notification');
  });

  await test('unsubscribe stops notifications', async () => {
    const skill = createTestSkill({ id: 'unsub-test' });
    const graphServer = await createServerWithSkills([skill]);
    await graphServer.setLoadout({ include: ['unsub-test'] });

    const mcpServer = createMcpServer(graphServer);

    let count = 0;
    const unsub = mcpServer.onToolsChanged(() => {
      count++;
    });

    graphServer.expandSkill('unsub-test');
    unsub();
    graphServer.collapseSkill('unsub-test');

    if (count !== 1) throw new Error(`Expected 1 notification, got ${count}`);
  });

  section('SkillTreeMcpServer - dispose()');

  await test('cleans up event subscriptions', async () => {
    const skill = createTestSkill({ id: 'dispose-test' });
    const graphServer = await createServerWithSkills([skill]);
    await graphServer.setLoadout({ include: ['dispose-test'] });

    const mcpServer = createMcpServer(graphServer);

    let notified = false;
    mcpServer.onToolsChanged(() => {
      notified = true;
    });

    mcpServer.dispose();
    graphServer.expandSkill('dispose-test');

    if (notified) throw new Error('Should not receive notifications after dispose');
  });

  // ===========================================================================
  // Summary
  // ===========================================================================

  console.log('\n========================================');
  console.log(`MCP Tests: ${passed} passed, ${failed} failed`);
  console.log('========================================');
  return failed > 0 ? 1 : 0;
}

describe('MCP', () => {
  it('passes all tests', { timeout: 60000 }, async () => {
    const result = await runTests();
    if (typeof result === 'number') {
      expect(result).toBe(0);
    }
  });
});
