/**
 * Tests for session adapters
 */

import { suite, test, assertEqual, assertTrue, assertFalse, assertNotNull, assertArrayLength, printSummary } from './utils.js';
import { ClaudeCodeAdapter, AdapterRegistry } from '../src/adapters/index.js';

// Sample Claude Code session data
const sampleSession = `{"type":"user","message":{"role":"user","content":"Fix the TypeScript error in my code"},"timestamp":"2024-01-15T10:00:00Z","cwd":"/home/user/project","model":"claude-3-opus"}
{"type":"assistant","message":{"role":"assistant","content":"I'll help you fix that TypeScript error. Let me first look at the file."},"timestamp":"2024-01-15T10:00:01Z"}
{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"Looking at the code..."},{"type":"tool_use","id":"call_1","name":"Read","input":{"file_path":"src/index.ts"}}]},"timestamp":"2024-01-15T10:00:02Z"}
{"type":"result","toolUseId":"call_1","toolName":"Read","result":"export function hello() { return 'world' }"}
{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"I found the issue. Let me fix it."},{"type":"tool_use","id":"call_2","name":"Edit","input":{"file_path":"src/index.ts","old_string":"return 'world'","new_string":"return 'world';"}}]},"timestamp":"2024-01-15T10:00:03Z"}
{"type":"result","toolUseId":"call_2","toolName":"Edit","result":"File edited successfully"}
{"type":"assistant","message":{"role":"assistant","content":"I've fixed the TypeScript error by adding the missing semicolon."},"timestamp":"2024-01-15T10:00:04Z"}`;

const minimalSession = `{"type":"user","message":{"role":"user","content":"Hello"}}
{"type":"assistant","message":{"role":"assistant","content":"Hi there!"}}`;

const sessionWithErrors = `{"type":"user","message":{"role":"user","content":"Run the tests"}}
{"type":"assistant","message":{"role":"assistant","content":[{"type":"tool_use","id":"call_1","name":"Bash","input":{"command":"npm test"}}]}}
{"type":"result","toolUseId":"call_1","toolName":"Bash","result":"Error: Test failed\n  at test.js:10","is_error":true}
{"type":"assistant","message":{"role":"assistant","content":"The tests failed. Let me investigate."}}`;

async function runTests() {
  // ==========================================================================
  // ClaudeCodeAdapter Tests
  // ==========================================================================

  suite('ClaudeCodeAdapter:');

  const adapter = new ClaudeCodeAdapter();

  await test('has correct name and extensions', () => {
    assertEqual(adapter.name, 'claude-code');
    assertTrue(adapter.supportedExtensions.includes('.jsonl'));
    assertTrue(adapter.supportedExtensions.includes('.json'));
  });

  await test('canHandle returns true for Claude Code format', () => {
    assertTrue(adapter.canHandle(sampleSession));
    assertTrue(adapter.canHandle(minimalSession));
  });

  await test('canHandle returns false for invalid format', () => {
    assertFalse(adapter.canHandle('not json'));
    assertFalse(adapter.canHandle('{"random": "json"}'));
    assertFalse(adapter.canHandle(''));
  });

  await test('parses basic session structure', async () => {
    const trajectory = await adapter.parse(sampleSession);

    assertNotNull(trajectory.sessionId);
    assertNotNull(trajectory.startedAt);
    assertEqual(trajectory.metadata.agentType, 'claude-code');
    assertEqual(trajectory.metadata.model, 'claude-3-opus');
    assertEqual(trajectory.metadata.workingDirectory, '/home/user/project');
  });

  await test('parses turns correctly', async () => {
    const trajectory = await adapter.parse(sampleSession);

    // Should have user and assistant turns
    const userTurns = trajectory.turns.filter(t => t.role === 'user');
    const assistantTurns = trajectory.turns.filter(t => t.role === 'assistant');

    assertArrayLength(userTurns, 1);
    assertTrue(assistantTurns.length >= 1);

    // First user turn content
    assertEqual(userTurns[0].content, 'Fix the TypeScript error in my code');
  });

  await test('extracts tool calls', async () => {
    const trajectory = await adapter.parse(sampleSession);

    // Find turns with tool calls
    const turnsWithToolCalls = trajectory.turns.filter(t => t.toolCalls && t.toolCalls.length > 0);
    assertTrue(turnsWithToolCalls.length >= 1);

    // Check for Read and Edit tool calls
    const allToolCalls = turnsWithToolCalls.flatMap(t => t.toolCalls || []);
    const toolNames = allToolCalls.map(tc => tc.name);
    assertTrue(toolNames.includes('Read'));
    assertTrue(toolNames.includes('Edit'));
  });

  await test('extracts tool results', async () => {
    const trajectory = await adapter.parse(sampleSession);

    // Find turns with tool results
    const turnsWithResults = trajectory.turns.filter(t => t.toolResults && t.toolResults.length > 0);
    assertTrue(turnsWithResults.length >= 1);
  });

  await test('tracks files modified in outcome', async () => {
    const trajectory = await adapter.parse(sampleSession);

    assertNotNull(trajectory.outcome);
    assertTrue(trajectory.outcome!.filesModified!.includes('src/index.ts'));
  });

  await test('parses minimal session', async () => {
    const trajectory = await adapter.parse(minimalSession);

    assertNotNull(trajectory.sessionId);
    assertArrayLength(trajectory.turns, 2);
    assertEqual(trajectory.turns[0].role, 'user');
    assertEqual(trajectory.turns[1].role, 'assistant');
  });

  await test('handles session with errors', async () => {
    const trajectory = await adapter.parse(sessionWithErrors);

    assertNotNull(trajectory.outcome);
    // Should detect the error
    assertTrue(trajectory.outcome!.errors!.length > 0 || !trajectory.outcome!.success);
  });

  await test('parseMany returns array of trajectories', async () => {
    const trajectories = await adapter.parseMany(sampleSession);

    assertArrayLength(trajectories, 1);
    assertNotNull(trajectories[0].sessionId);
  });

  // ==========================================================================
  // AdapterRegistry Tests
  // ==========================================================================

  suite('AdapterRegistry:');

  await test('registers and retrieves adapters', () => {
    const registry = new AdapterRegistry();
    const testAdapter = new ClaudeCodeAdapter();

    registry.register(testAdapter);

    const retrieved = registry.get('claude-code');
    assertNotNull(retrieved);
    assertEqual(retrieved!.name, 'claude-code');
  });

  await test('unregisters adapters', () => {
    const registry = new AdapterRegistry();
    const testAdapter = new ClaudeCodeAdapter();

    registry.register(testAdapter);
    assertTrue(registry.unregister('claude-code'));
    assertFalse(registry.unregister('claude-code')); // Already removed

    const retrieved = registry.get('claude-code');
    assertEqual(retrieved, undefined);
  });

  await test('finds adapter by content', () => {
    const registry = new AdapterRegistry();
    registry.register(new ClaudeCodeAdapter());

    const found = registry.findAdapter(sampleSession);
    assertNotNull(found);
    assertEqual(found!.name, 'claude-code');
  });

  await test('finds adapter by extension', () => {
    const registry = new AdapterRegistry();
    registry.register(new ClaudeCodeAdapter());

    const found = registry.findByExtension('.jsonl');
    assertNotNull(found);
    assertEqual(found!.name, 'claude-code');

    const foundWithDot = registry.findByExtension('jsonl');
    assertNotNull(foundWithDot);
  });

  await test('returns undefined for unknown extension', () => {
    const registry = new AdapterRegistry();
    registry.register(new ClaudeCodeAdapter());

    const found = registry.findByExtension('.xyz');
    assertEqual(found, undefined);
  });

  await test('lists all adapters', () => {
    const registry = new AdapterRegistry();
    registry.register(new ClaudeCodeAdapter());

    const adapters = registry.listAdapters();
    assertArrayLength(adapters, 1);
    assertEqual(adapters[0].name, 'claude-code');
  });

  return printSummary();
}

runTests().then(failed => process.exit(failed));
