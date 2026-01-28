/**
 * OpenAI Chat Completions adapter
 * Parses OpenAI API format sessions into Trajectories
 */

import { BaseSessionAdapter } from './base.js';
import type {
  Trajectory,
  Turn,
  ToolCall,
  ToolResult,
  TrajectoryMetadata,
} from '../types.js';

/**
 * OpenAI message format
 */
interface OpenAIMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  name?: string;
  tool_calls?: OpenAIToolCall[];
  tool_call_id?: string;
}

interface OpenAIToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

/**
 * OpenAI conversation/completion format
 */
interface OpenAIConversation {
  id?: string;
  model?: string;
  messages: OpenAIMessage[];
  created?: number;
  metadata?: Record<string, unknown>;
}

/**
 * Adapter for OpenAI Chat Completions format
 */
export class OpenAIAdapter extends BaseSessionAdapter {
  name = 'openai';
  supportedExtensions = ['.json', '.jsonl'];

  canHandle(input: string | Buffer): boolean {
    const str = typeof input === 'string' ? input : input.toString('utf-8');

    try {
      // Try parsing as single JSON object
      const parsed = JSON.parse(str);

      // Check for OpenAI conversation format
      if (parsed.messages && Array.isArray(parsed.messages)) {
        return this.looksLikeOpenAIMessages(parsed.messages);
      }

      // Check for array of messages
      if (Array.isArray(parsed)) {
        return this.looksLikeOpenAIMessages(parsed);
      }

      return false;
    } catch {
      // Try as JSONL
      const firstLine = str.split('\n')[0]?.trim();
      if (!firstLine) return false;

      try {
        const parsed = JSON.parse(firstLine);
        return (
          parsed.role !== undefined &&
          ['system', 'user', 'assistant', 'tool'].includes(parsed.role)
        );
      } catch {
        return false;
      }
    }
  }

  async parse(input: string | Buffer): Promise<Trajectory> {
    const str = typeof input === 'string' ? input : input.toString('utf-8');

    let conversation: OpenAIConversation;

    try {
      const parsed = JSON.parse(str);

      if (parsed.messages && Array.isArray(parsed.messages)) {
        // Full conversation object
        conversation = parsed as OpenAIConversation;
      } else if (Array.isArray(parsed)) {
        // Array of messages
        conversation = { messages: parsed };
      } else {
        throw new Error('Invalid OpenAI format');
      }
    } catch {
      // Try as JSONL
      const lines = str.split('\n').filter((l) => l.trim());
      const messages: OpenAIMessage[] = [];

      for (const line of lines) {
        try {
          messages.push(JSON.parse(line));
        } catch {
          // Skip invalid lines
        }
      }

      conversation = { messages };
    }

    return this.convertToTrajectory(conversation);
  }

  async parseMany(input: string): Promise<Trajectory[]> {
    // For JSONL with multiple conversations, split by empty lines
    const sections = input.split(/\n\n+/);
    const trajectories: Trajectory[] = [];

    for (const section of sections) {
      if (section.trim()) {
        try {
          trajectories.push(await this.parse(section));
        } catch {
          // Skip invalid sections
        }
      }
    }

    return trajectories.length > 0 ? trajectories : [await this.parse(input)];
  }

  private looksLikeOpenAIMessages(messages: unknown[]): boolean {
    if (messages.length === 0) return false;

    const first = messages[0] as Record<string, unknown>;
    return (
      first.role !== undefined &&
      ['system', 'user', 'assistant', 'tool'].includes(first.role as string)
    );
  }

  private convertToTrajectory(conversation: OpenAIConversation): Trajectory {
    const turns: Turn[] = [];
    const pendingToolCalls = new Map<string, ToolCall>();

    const metadata: TrajectoryMetadata = {
      agentType: 'openai',
      model: conversation.model,
      custom: conversation.metadata,
    };

    for (let i = 0; i < conversation.messages.length; i++) {
      const msg = conversation.messages[i];

      // Handle tool results separately
      if (msg.role === 'tool' && msg.tool_call_id) {
        // Find the last assistant turn and add tool result
        const lastAssistantTurn = [...turns]
          .reverse()
          .find((t) => t.role === 'assistant');
        if (lastAssistantTurn) {
          if (!lastAssistantTurn.toolResults) {
            lastAssistantTurn.toolResults = [];
          }
          const pendingCall = pendingToolCalls.get(msg.tool_call_id);
          lastAssistantTurn.toolResults.push({
            callId: msg.tool_call_id,
            name: pendingCall?.name || msg.name || 'unknown',
            output: msg.content || '',
            success: true,
          });
        }
        continue;
      }

      const turn: Turn = {
        index: turns.length,
        role: msg.role as Turn['role'],
        content: msg.content || '',
      };

      // Extract tool calls from assistant messages
      if (msg.role === 'assistant' && msg.tool_calls) {
        turn.toolCalls = msg.tool_calls.map((tc) => {
          let parsedArgs: Record<string, unknown> = {};
          try {
            parsedArgs = JSON.parse(tc.function.arguments);
          } catch {
            parsedArgs = { raw: tc.function.arguments };
          }

          const toolCall: ToolCall = {
            callId: tc.id,
            name: tc.function.name,
            input: parsedArgs,
          };

          pendingToolCalls.set(tc.id, toolCall);
          return toolCall;
        });
      }

      turns.push(turn);
    }

    return {
      sessionId: conversation.id || this.generateSessionId(),
      startedAt: conversation.created
        ? new Date(conversation.created * 1000)
        : new Date(),
      turns,
      metadata,
    };
  }
}

export const openAIAdapter = new OpenAIAdapter();
