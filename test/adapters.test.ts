import { describe, it, expect } from 'vitest';
/**
 * Tests for session adapters
 */

import { suite, test, assertEqual, assertTrue, assertFalse, assertNotNull, assertArrayLength, printSummary } from './utils.js';
import {
  ClaudeCodeAdapter,
  AdapterRegistry,
  OpenAIAdapter,
  AnthropicAdapter,
  GenericAdapter,
  createGenericAdapter,
} from '../src/adapters/index.js';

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

// Sample OpenAI session data
const openAISession = JSON.stringify({
  id: 'chatcmpl-123',
  model: 'gpt-4',
  messages: [
    { role: 'system', content: 'You are a helpful assistant.' },
    { role: 'user', content: 'Fix the bug in my code' },
    { role: 'assistant', content: 'I can help with that. Let me look at the code.' },
    {
      role: 'assistant',
      content: null,
      tool_calls: [
        {
          id: 'call_1',
          type: 'function',
          function: { name: 'read_file', arguments: '{"path": "src/main.ts"}' },
        },
      ],
    },
    { role: 'tool', tool_call_id: 'call_1', content: 'export function main() {}' },
    { role: 'assistant', content: 'I found the issue and fixed it.' },
  ],
});

// Sample Anthropic session data
const anthropicSession = JSON.stringify({
  id: 'msg_123',
  model: 'claude-3-opus',
  system: 'You are a coding assistant.',
  messages: [
    { role: 'user', content: 'Help me debug this error' },
    {
      role: 'assistant',
      content: [
        { type: 'text', text: 'Let me analyze the error.' },
        { type: 'tool_use', id: 'tool_1', name: 'read_file', input: { path: 'error.log' } },
      ],
    },
    {
      role: 'user',
      content: [
        {
          type: 'tool_result',
          tool_use_id: 'tool_1',
          content: 'Error: Connection refused',
        },
      ],
    },
    { role: 'assistant', content: 'The error indicates a connection issue.' },
  ],
});

// Sample generic session data
const genericSession = JSON.stringify({
  conversation_id: 'conv_123',
  messages: [
    { speaker: 'human', text: 'What is the weather?', ts: 1700000000 },
    { speaker: 'bot', text: 'I cannot check the weather directly.', ts: 1700000001 },
  ],
  metadata: { source: 'custom-bot' },
});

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

  // ==========================================================================
  // OpenAIAdapter Tests
  // ==========================================================================

  suite('OpenAIAdapter:');

  const openaiAdapter = new OpenAIAdapter();

  await test('has correct name and extensions', () => {
    assertEqual(openaiAdapter.name, 'openai');
    assertTrue(openaiAdapter.supportedExtensions.includes('.json'));
    assertTrue(openaiAdapter.supportedExtensions.includes('.jsonl'));
  });

  await test('canHandle returns true for OpenAI format', () => {
    assertTrue(openaiAdapter.canHandle(openAISession));
  });

  await test('canHandle returns false for non-OpenAI format', () => {
    assertFalse(openaiAdapter.canHandle('not json'));
    assertFalse(openaiAdapter.canHandle(sampleSession)); // Claude Code format
  });

  await test('parses OpenAI session structure', async () => {
    const trajectory = await openaiAdapter.parse(openAISession);

    assertNotNull(trajectory.sessionId);
    assertEqual(trajectory.metadata.agentType, 'openai');
    assertEqual(trajectory.metadata.model, 'gpt-4');
  });

  await test('parses OpenAI messages correctly', async () => {
    const trajectory = await openaiAdapter.parse(openAISession);

    // Should have system, user, and assistant turns
    const systemTurns = trajectory.turns.filter(t => t.role === 'system');
    const userTurns = trajectory.turns.filter(t => t.role === 'user');
    const assistantTurns = trajectory.turns.filter(t => t.role === 'assistant');

    assertTrue(systemTurns.length >= 1);
    assertTrue(userTurns.length >= 1);
    assertTrue(assistantTurns.length >= 1);
  });

  await test('extracts OpenAI tool calls', async () => {
    const trajectory = await openaiAdapter.parse(openAISession);

    const turnsWithToolCalls = trajectory.turns.filter(t => t.toolCalls && t.toolCalls.length > 0);
    assertTrue(turnsWithToolCalls.length >= 1);

    const allToolCalls = turnsWithToolCalls.flatMap(t => t.toolCalls || []);
    const toolNames = allToolCalls.map(tc => tc.name);
    assertTrue(toolNames.includes('read_file'));
  });

  await test('extracts OpenAI tool results', async () => {
    const trajectory = await openaiAdapter.parse(openAISession);

    const turnsWithResults = trajectory.turns.filter(t => t.toolResults && t.toolResults.length > 0);
    assertTrue(turnsWithResults.length >= 1);
  });

  // ==========================================================================
  // AnthropicAdapter Tests
  // ==========================================================================

  suite('AnthropicAdapter:');

  const anthropicAdapterInstance = new AnthropicAdapter();

  await test('has correct name and extensions', () => {
    assertEqual(anthropicAdapterInstance.name, 'anthropic');
    assertTrue(anthropicAdapterInstance.supportedExtensions.includes('.json'));
    assertTrue(anthropicAdapterInstance.supportedExtensions.includes('.jsonl'));
  });

  await test('canHandle returns true for Anthropic format', () => {
    assertTrue(anthropicAdapterInstance.canHandle(anthropicSession));
  });

  await test('canHandle returns false for non-Anthropic format', () => {
    assertFalse(anthropicAdapterInstance.canHandle('not json'));
  });

  await test('parses Anthropic session structure', async () => {
    const trajectory = await anthropicAdapterInstance.parse(anthropicSession);

    assertNotNull(trajectory.sessionId);
    assertEqual(trajectory.metadata.agentType, 'anthropic');
    assertEqual(trajectory.metadata.model, 'claude-3-opus');
  });

  await test('parses Anthropic system message', async () => {
    const trajectory = await anthropicAdapterInstance.parse(anthropicSession);

    const systemTurns = trajectory.turns.filter(t => t.role === 'system');
    assertTrue(systemTurns.length >= 1);
    assertEqual(systemTurns[0].content, 'You are a coding assistant.');
  });

  await test('extracts Anthropic tool_use blocks', async () => {
    const trajectory = await anthropicAdapterInstance.parse(anthropicSession);

    const turnsWithToolCalls = trajectory.turns.filter(t => t.toolCalls && t.toolCalls.length > 0);
    assertTrue(turnsWithToolCalls.length >= 1);

    const allToolCalls = turnsWithToolCalls.flatMap(t => t.toolCalls || []);
    const toolNames = allToolCalls.map(tc => tc.name);
    assertTrue(toolNames.includes('read_file'));
  });

  await test('extracts Anthropic tool_result blocks', async () => {
    const trajectory = await anthropicAdapterInstance.parse(anthropicSession);

    const turnsWithResults = trajectory.turns.filter(t => t.toolResults && t.toolResults.length > 0);
    assertTrue(turnsWithResults.length >= 1);
  });

  // ==========================================================================
  // GenericAdapter Tests
  // ==========================================================================

  suite('GenericAdapter:');

  await test('has correct name and extensions', () => {
    const adapter = new GenericAdapter();
    assertEqual(adapter.name, 'generic');
    assertTrue(adapter.supportedExtensions.includes('.json'));
    assertTrue(adapter.supportedExtensions.includes('.jsonl'));
  });

  await test('canHandle returns true for generic JSON with messages', () => {
    // GenericAdapter with default config expects role/content fields
    const defaultFormatSession = JSON.stringify({
      messages: [
        { role: 'user', content: 'Hello' },
        { role: 'assistant', content: 'Hi!' },
      ],
    });
    const adapter = new GenericAdapter();
    assertTrue(adapter.canHandle(defaultFormatSession));
  });

  await test('canHandle returns false for invalid format', () => {
    const adapter = new GenericAdapter();
    assertFalse(adapter.canHandle('not json'));
    assertFalse(adapter.canHandle('{}'));
  });

  await test('parses generic session with default config', async () => {
    // Create a session that matches default config
    const defaultFormatSession = JSON.stringify({
      id: 'session_123',
      messages: [
        { role: 'user', content: 'Hello' },
        { role: 'assistant', content: 'Hi there!' },
      ],
    });

    const adapter = new GenericAdapter();
    const trajectory = await adapter.parse(defaultFormatSession);

    assertNotNull(trajectory.sessionId);
    assertEqual(trajectory.metadata.agentType, 'generic');
    assertArrayLength(trajectory.turns, 2);
  });

  await test('parses with custom field mapping', async () => {
    const adapter = createGenericAdapter({
      messagesPath: 'messages',
      roleField: 'speaker',
      contentField: 'text',
      roleMapping: {
        human: 'user',
        bot: 'assistant',
      },
      sessionIdField: 'conversation_id',
      timestampField: 'ts',
    });

    const trajectory = await adapter.parse(genericSession);

    assertNotNull(trajectory.sessionId);
    assertEqual(trajectory.sessionId, 'conv_123');
    assertArrayLength(trajectory.turns, 2);
    assertEqual(trajectory.turns[0].role, 'user');
    assertEqual(trajectory.turns[0].content, 'What is the weather?');
    assertEqual(trajectory.turns[1].role, 'assistant');
  });

  await test('extracts metadata from custom path', async () => {
    const adapter = createGenericAdapter({
      messagesPath: 'messages',
      roleField: 'speaker',
      contentField: 'text',
      roleMapping: { human: 'user', bot: 'assistant' },
      metadataPath: 'metadata',
    });

    const trajectory = await adapter.parse(genericSession);

    assertNotNull(trajectory.metadata.custom);
    assertEqual((trajectory.metadata.custom as Record<string, unknown>).source, 'custom-bot');
  });

  await test('setConfig updates configuration', () => {
    const adapter = new GenericAdapter();

    adapter.setConfig({ roleField: 'speaker' });
    const config = adapter.getConfig();

    assertEqual(config.roleField, 'speaker');
  });

  await test('handles nested messages path', async () => {
    const nestedSession = JSON.stringify({
      conversation: {
        messages: [
          { role: 'user', content: 'Test' },
          { role: 'assistant', content: 'Response' },
        ],
      },
    });

    const adapter = createGenericAdapter({
      messagesPath: 'conversation.messages',
    });

    const trajectory = await adapter.parse(nestedSession);
    assertArrayLength(trajectory.turns, 2);
  });

  await test('parses JSONL format', async () => {
    const jsonlSession = `{"role":"user","content":"Hello"}
{"role":"assistant","content":"Hi!"}`;

    const adapter = new GenericAdapter();
    const trajectory = await adapter.parse(jsonlSession);

    assertArrayLength(trajectory.turns, 2);
  });

  // ==========================================================================
  // Additional OpenAI Tests
  // ==========================================================================

  suite('OpenAIAdapter - Edge Cases:');

  await test('handles OpenAI session with null content in tool call message', async () => {
    const sessionWithNullContent = JSON.stringify({
      id: 'test-123',
      model: 'gpt-4',
      messages: [
        { role: 'user', content: 'Run the tests' },
        {
          role: 'assistant',
          content: null,
          tool_calls: [
            {
              id: 'call_1',
              type: 'function',
              function: { name: 'run_tests', arguments: '{}' },
            },
          ],
        },
        { role: 'tool', tool_call_id: 'call_1', content: 'Tests passed' },
      ],
    });

    const adapter = new OpenAIAdapter();
    const trajectory = await adapter.parse(sessionWithNullContent);

    assertNotNull(trajectory);
    assertTrue(trajectory.turns.length >= 2);
  });

  await test('parses OpenAI JSONL format', async () => {
    const jsonlSession = `{"role":"system","content":"You are helpful"}
{"role":"user","content":"Hello"}
{"role":"assistant","content":"Hi there!"}`;

    const adapter = new OpenAIAdapter();
    // First check if it can handle JSONL
    assertTrue(adapter.canHandle(jsonlSession));
  });

  await test('parseMany returns multiple trajectories', async () => {
    const adapter = new OpenAIAdapter();
    const trajectories = await adapter.parseMany(openAISession);

    assertTrue(trajectories.length >= 1);
  });

  await test('extracts tool call input as JSON', async () => {
    const trajectory = await openaiAdapter.parse(openAISession);

    const turnsWithToolCalls = trajectory.turns.filter(t => t.toolCalls && t.toolCalls.length > 0);
    if (turnsWithToolCalls.length > 0) {
      const toolCall = turnsWithToolCalls[0].toolCalls![0];
      assertNotNull(toolCall.input);
      assertEqual(typeof toolCall.input, 'object');
    }
  });

  // ==========================================================================
  // Additional Anthropic Tests
  // ==========================================================================

  suite('AnthropicAdapter - Edge Cases:');

  await test('handles Anthropic error tool_result', async () => {
    const sessionWithError = JSON.stringify({
      messages: [
        { role: 'user', content: 'Run command' },
        {
          role: 'assistant',
          content: [
            { type: 'tool_use', id: 'tool_1', name: 'bash', input: { command: 'false' } },
          ],
        },
        {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'tool_1',
              content: 'Command failed',
              is_error: true,
            },
          ],
        },
      ],
    });

    const adapter = new AnthropicAdapter();
    const trajectory = await adapter.parse(sessionWithError);

    const turnsWithResults = trajectory.turns.filter(t => t.toolResults && t.toolResults.length > 0);
    assertTrue(turnsWithResults.length >= 1);

    const result = turnsWithResults[0].toolResults![0];
    assertFalse(result.success);
    assertNotNull(result.error);
  });

  await test('handles Anthropic text-only content', async () => {
    const simpleSession = JSON.stringify({
      messages: [
        { role: 'user', content: 'What is 2+2?' },
        { role: 'assistant', content: 'The answer is 4.' },
      ],
    });

    const adapter = new AnthropicAdapter();
    const trajectory = await adapter.parse(simpleSession);

    assertArrayLength(trajectory.turns, 2);
    assertEqual(trajectory.turns[1].content, 'The answer is 4.');
  });

  await test('parseMany handles multiple Anthropic sessions', async () => {
    const adapter = new AnthropicAdapter();
    const trajectories = await adapter.parseMany(anthropicSession);

    assertTrue(trajectories.length >= 1);
  });

  await test('handles array of messages directly', async () => {
    const messagesOnly = JSON.stringify([
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: 'Hello!' },
    ]);

    const adapter = new AnthropicAdapter();
    assertTrue(adapter.canHandle(messagesOnly));

    const trajectory = await adapter.parse(messagesOnly);
    assertArrayLength(trajectory.turns, 2);
  });

  // ==========================================================================
  // Additional Generic Adapter Tests
  // ==========================================================================

  suite('GenericAdapter - Edge Cases:');

  await test('handles unix timestamp (seconds)', async () => {
    const sessionWithUnixTs = JSON.stringify({
      messages: [
        { role: 'user', content: 'Hello', timestamp: 1700000000 },
        { role: 'assistant', content: 'Hi!', timestamp: 1700000001 },
      ],
    });

    const adapter = new GenericAdapter();
    const trajectory = await adapter.parse(sessionWithUnixTs);

    assertNotNull(trajectory.startedAt);
    assertTrue(trajectory.startedAt instanceof Date);
  });

  await test('handles unix timestamp (milliseconds)', async () => {
    const sessionWithMsTs = JSON.stringify({
      messages: [
        { role: 'user', content: 'Hello', timestamp: 1700000000000 },
        { role: 'assistant', content: 'Hi!', timestamp: 1700000001000 },
      ],
    });

    const adapter = new GenericAdapter();
    const trajectory = await adapter.parse(sessionWithMsTs);

    assertNotNull(trajectory.startedAt);
  });

  await test('handles ISO timestamp', async () => {
    const sessionWithIsoTs = JSON.stringify({
      messages: [
        { role: 'user', content: 'Hello', timestamp: '2024-01-15T10:00:00Z' },
        { role: 'assistant', content: 'Hi!', timestamp: '2024-01-15T10:00:01Z' },
      ],
    });

    const adapter = new GenericAdapter();
    const trajectory = await adapter.parse(sessionWithIsoTs);

    assertNotNull(trajectory.startedAt);
  });

  await test('extracts tool calls with custom field mapping', async () => {
    const sessionWithTools = JSON.stringify({
      messages: [
        { role: 'user', content: 'Read file' },
        {
          role: 'assistant',
          content: 'Reading...',
          actions: [
            { action_id: 'a1', action_name: 'read', params: { path: 'test.ts' } },
          ],
        },
      ],
    });

    const adapter = createGenericAdapter({
      toolCallsPath: 'actions',
      toolCallFields: {
        id: 'action_id',
        name: 'action_name',
        input: 'params',
      },
    });

    const trajectory = await adapter.parse(sessionWithTools);
    const turnsWithTools = trajectory.turns.filter(t => t.toolCalls && t.toolCalls.length > 0);

    assertTrue(turnsWithTools.length >= 1);
    assertEqual(turnsWithTools[0].toolCalls![0].name, 'read');
  });

  await test('uses custom extractors', async () => {
    const sessionWithCustom = JSON.stringify({
      messages: [
        { role: 'user', content: 'Hello', priority: 'high' },
        { role: 'assistant', content: 'Hi!' },
      ],
    });

    const adapter = createGenericAdapter({
      customExtractors: {
        customPriority: (msg: unknown) => (msg as Record<string, unknown>).priority,
      },
    });

    const trajectory = await adapter.parse(sessionWithCustom);
    // Custom extractor should add the field
    assertTrue(trajectory.turns.length >= 1);
  });

  await test('parseMany handles multiple sections', async () => {
    const multipleSessions = `{"messages":[{"role":"user","content":"Session 1"}]}

{"messages":[{"role":"user","content":"Session 2"}]}`;

    const adapter = new GenericAdapter();
    const trajectories = await adapter.parseMany(multipleSessions);

    assertTrue(trajectories.length >= 1);
  });

  await test('handles direct array of messages', async () => {
    const directArray = JSON.stringify([
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: 'Hello!' },
    ]);

    const adapter = new GenericAdapter();
    const trajectory = await adapter.parse(directArray);

    assertArrayLength(trajectory.turns, 2);
  });

  await test('maps custom role names', async () => {
    const customRoles = JSON.stringify({
      messages: [
        { role: 'human', content: 'Hi' },
        { role: 'ai', content: 'Hello!' },
        { role: 'system', content: 'You are helpful' },
      ],
    });

    const adapter = new GenericAdapter(); // Default config has human->user, ai->assistant
    const trajectory = await adapter.parse(customRoles);

    assertEqual(trajectory.turns[0].role, 'user');
    assertEqual(trajectory.turns[1].role, 'assistant');
    assertEqual(trajectory.turns[2].role, 'system');
  });

  return printSummary();
}

describe('Adapters', () => {
  it('passes all tests', { timeout: 60000 }, async () => {
    const failed = await runTests();
    expect(failed).toBe(0);
  });
});
