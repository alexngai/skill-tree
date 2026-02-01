/**
 * Anthropic Messages API adapter
 * Parses Anthropic API format sessions into Trajectories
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
 * Anthropic content block types
 */
type AnthropicContentBlock =
  | AnthropicTextBlock
  | AnthropicToolUseBlock
  | AnthropicToolResultBlock;

interface AnthropicTextBlock {
  type: 'text';
  text: string;
}

interface AnthropicToolUseBlock {
  type: 'tool_use';
  id: string;
  name: string;
  input: Record<string, unknown>;
}

interface AnthropicToolResultBlock {
  type: 'tool_result';
  tool_use_id: string;
  content: string | AnthropicContentBlock[];
  is_error?: boolean;
}

/**
 * Anthropic message format
 */
interface AnthropicMessage {
  role: 'user' | 'assistant';
  content: string | AnthropicContentBlock[];
}

/**
 * Anthropic conversation format
 */
interface AnthropicConversation {
  id?: string;
  model?: string;
  system?: string | AnthropicContentBlock[];
  messages: AnthropicMessage[];
  metadata?: Record<string, unknown>;
}

/**
 * Adapter for Anthropic Messages API format
 */
export class AnthropicAdapter extends BaseSessionAdapter {
  name = 'anthropic';
  supportedExtensions = ['.json', '.jsonl'];

  canHandle(input: string | Buffer): boolean {
    const str = typeof input === 'string' ? input : input.toString('utf-8');

    try {
      const parsed = JSON.parse(str);

      // Check for Anthropic conversation format
      if (parsed.messages && Array.isArray(parsed.messages)) {
        return this.looksLikeAnthropicMessages(parsed.messages);
      }

      // Check for array of messages
      if (Array.isArray(parsed)) {
        return this.looksLikeAnthropicMessages(parsed);
      }

      return false;
    } catch {
      // Try as JSONL
      const firstLine = str.split('\n')[0]?.trim();
      if (!firstLine) return false;

      try {
        const parsed = JSON.parse(firstLine);
        // Anthropic only uses 'user' and 'assistant' roles in messages
        return (
          parsed.role !== undefined &&
          ['user', 'assistant'].includes(parsed.role) &&
          (typeof parsed.content === 'string' || Array.isArray(parsed.content))
        );
      } catch {
        return false;
      }
    }
  }

  async parse(input: string | Buffer): Promise<Trajectory> {
    const str = typeof input === 'string' ? input : input.toString('utf-8');

    let conversation: AnthropicConversation;

    try {
      const parsed = JSON.parse(str);

      if (parsed.messages && Array.isArray(parsed.messages)) {
        conversation = parsed as AnthropicConversation;
      } else if (Array.isArray(parsed)) {
        conversation = { messages: parsed };
      } else {
        throw new Error('Invalid Anthropic format');
      }
    } catch {
      // Try as JSONL
      const lines = str.split('\n').filter((l) => l.trim());
      const messages: AnthropicMessage[] = [];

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

  private looksLikeAnthropicMessages(messages: unknown[]): boolean {
    if (messages.length === 0) return false;

    const first = messages[0] as Record<string, unknown>;

    // Anthropic messages only have 'user' or 'assistant' role
    // and content can be string or array of content blocks
    return (
      first.role !== undefined &&
      ['user', 'assistant'].includes(first.role as string) &&
      first.content !== undefined &&
      (typeof first.content === 'string' || Array.isArray(first.content))
    );
  }

  private convertToTrajectory(conversation: AnthropicConversation): Trajectory {
    const turns: Turn[] = [];
    const pendingToolCalls = new Map<string, ToolCall>();

    const metadata: TrajectoryMetadata = {
      agentType: 'anthropic',
      model: conversation.model,
      custom: conversation.metadata,
    };

    // Add system message as first turn if present
    if (conversation.system) {
      const systemContent =
        typeof conversation.system === 'string'
          ? conversation.system
          : this.extractTextContent(conversation.system);

      turns.push({
        index: 0,
        role: 'system',
        content: systemContent,
      });
    }

    for (const msg of conversation.messages) {
      const turn: Turn = {
        index: turns.length,
        role: msg.role,
        content: '',
      };

      if (typeof msg.content === 'string') {
        turn.content = msg.content;
      } else if (Array.isArray(msg.content)) {
        // Process content blocks
        const textParts: string[] = [];
        const toolCalls: ToolCall[] = [];
        const toolResults: ToolResult[] = [];

        for (const block of msg.content) {
          switch (block.type) {
            case 'text':
              textParts.push(block.text);
              break;

            case 'tool_use': {
              const toolCall: ToolCall = {
                callId: block.id,
                name: block.name,
                input: block.input,
              };
              toolCalls.push(toolCall);
              pendingToolCalls.set(block.id, toolCall);
              break;
            }

            case 'tool_result': {
              const pendingCall = pendingToolCalls.get(block.tool_use_id);
              const resultContent =
                typeof block.content === 'string'
                  ? block.content
                  : this.extractTextContent(block.content);

              toolResults.push({
                callId: block.tool_use_id,
                name: pendingCall?.name || 'unknown',
                output: resultContent,
                success: !block.is_error,
                error: block.is_error ? resultContent : undefined,
              });
              break;
            }
          }
        }

        turn.content = textParts.join('\n');
        if (toolCalls.length > 0) {
          turn.toolCalls = toolCalls;
        }
        if (toolResults.length > 0) {
          turn.toolResults = toolResults;
        }
      }

      turns.push(turn);
    }

    return {
      sessionId: conversation.id || this.generateSessionId(),
      startedAt: new Date(),
      turns,
      metadata,
    };
  }

  private extractTextContent(blocks: AnthropicContentBlock[]): string {
    return blocks
      .filter((b): b is AnthropicTextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('\n');
  }
}

export const anthropicAdapter = new AnthropicAdapter();
