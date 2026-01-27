/**
 * Claude Code session adapter
 * Parses Claude Code JSONL session files into Trajectories
 */

import { BaseSessionAdapter } from './base.js';
import type {
  Trajectory,
  Turn,
  ToolCall,
  ToolResult,
  TrajectoryMetadata,
  TrajectoryOutcome,
} from '../types.js';

/**
 * Raw Claude Code message format (JSONL)
 */
interface ClaudeCodeMessage {
  type: 'user' | 'assistant' | 'system' | 'result';
  message?: {
    role: 'user' | 'assistant' | 'system';
    content: string | ClaudeCodeContent[];
  };
  // Tool use fields
  toolUseId?: string;
  toolName?: string;
  // Result fields (for tool results)
  result?: string;
  // Session metadata
  sessionId?: string;
  timestamp?: string;
  // Additional metadata
  cwd?: string;
  model?: string;
  costUSD?: number;
  durationMs?: number;
  // Summary/stats messages
  summary?: {
    totalCost?: number;
    totalDuration?: number;
    turnCount?: number;
  };
}

interface ClaudeCodeContent {
  type: 'text' | 'tool_use' | 'tool_result';
  text?: string;
  // Tool use
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  // Tool result
  tool_use_id?: string;
  content?: string | ClaudeCodeToolResultContent[];
  is_error?: boolean;
}

interface ClaudeCodeToolResultContent {
  type: 'text';
  text: string;
}

export class ClaudeCodeAdapter extends BaseSessionAdapter {
  name = 'claude-code';
  supportedExtensions = ['.jsonl', '.json'];

  canHandle(input: string | Buffer): boolean {
    const str = typeof input === 'string' ? input : input.toString('utf-8');

    // Check if it looks like JSONL with Claude Code structure
    const firstLine = str.split('\n')[0]?.trim();
    if (!firstLine) return false;

    const parsed = this.safeJsonParse<ClaudeCodeMessage>(firstLine);
    if (!parsed) return false;

    // Check for Claude Code specific fields
    return (
      parsed.type !== undefined ||
      parsed.message?.role !== undefined ||
      parsed.sessionId !== undefined
    );
  }

  async parse(input: string | Buffer): Promise<Trajectory> {
    const str = typeof input === 'string' ? input : input.toString('utf-8');
    const lines = str.split('\n').filter((line) => line.trim());

    const messages: ClaudeCodeMessage[] = [];
    for (const line of lines) {
      const parsed = this.safeJsonParse<ClaudeCodeMessage>(line);
      if (parsed) {
        messages.push(parsed);
      }
    }

    return this.convertToTrajectory(messages);
  }

  async parseMany(input: string): Promise<Trajectory[]> {
    // If input is a directory path, we'd scan for .jsonl files
    // For now, assume input is file content and parse as single trajectory
    const trajectory = await this.parse(input);
    return [trajectory];
  }

  private convertToTrajectory(messages: ClaudeCodeMessage[]): Trajectory {
    const turns: Turn[] = [];
    let sessionId = this.generateSessionId();
    let startedAt = new Date();
    let endedAt: Date | undefined;
    const metadata: TrajectoryMetadata = {
      agentType: 'claude-code',
      custom: {},
    };

    // Track tool calls to match with results
    const pendingToolCalls = new Map<string, ToolCall>();

    for (let i = 0; i < messages.length; i++) {
      const msg = messages[i];

      // Extract session metadata
      if (msg.sessionId) sessionId = msg.sessionId;
      if (msg.timestamp) {
        const ts = new Date(msg.timestamp);
        if (i === 0) startedAt = ts;
        endedAt = ts;
      }
      if (msg.cwd) metadata.workingDirectory = msg.cwd;
      if (msg.model) metadata.model = msg.model;

      // Skip summary/stats messages
      if (msg.summary) continue;

      // Handle result type (tool results)
      if (msg.type === 'result' && msg.toolUseId) {
        // Find the last assistant turn and add tool result
        const lastAssistantTurn = [...turns].reverse().find((t) => t.role === 'assistant');
        if (lastAssistantTurn) {
          if (!lastAssistantTurn.toolResults) {
            lastAssistantTurn.toolResults = [];
          }
          lastAssistantTurn.toolResults.push({
            callId: msg.toolUseId,
            name: msg.toolName || 'unknown',
            output: msg.result || '',
            success: true, // Claude Code doesn't always indicate errors explicitly
          });
        }
        continue;
      }

      // Handle message type
      if (msg.message) {
        const turn = this.convertMessageToTurn(msg, turns.length, pendingToolCalls);
        if (turn) {
          turns.push(turn);
        }
      }
    }

    // Determine outcome from the session
    const outcome = this.inferOutcome(turns);

    return {
      sessionId,
      startedAt,
      endedAt,
      turns,
      metadata,
      outcome,
    };
  }

  private convertMessageToTurn(
    msg: ClaudeCodeMessage,
    index: number,
    pendingToolCalls: Map<string, ToolCall>
  ): Turn | null {
    if (!msg.message) return null;

    const { role, content } = msg.message;
    const turn: Turn = {
      index,
      role: role as Turn['role'],
      content: '',
      timestamp: msg.timestamp ? new Date(msg.timestamp) : undefined,
    };

    if (typeof content === 'string') {
      turn.content = content;
    } else if (Array.isArray(content)) {
      // Process content blocks
      const textParts: string[] = [];
      const toolCalls: ToolCall[] = [];
      const toolResults: ToolResult[] = [];

      for (const block of content) {
        if (block.type === 'text' && block.text) {
          textParts.push(block.text);
        } else if (block.type === 'tool_use' && block.name) {
          const toolCall: ToolCall = {
            name: block.name,
            input: block.input || {},
            callId: block.id,
          };
          toolCalls.push(toolCall);
          if (block.id) {
            pendingToolCalls.set(block.id, toolCall);
          }
        } else if (block.type === 'tool_result') {
          const resultContent = this.extractToolResultContent(block.content);
          toolResults.push({
            callId: block.tool_use_id,
            name: pendingToolCalls.get(block.tool_use_id || '')?.name || 'unknown',
            output: resultContent,
            success: !block.is_error,
            error: block.is_error ? resultContent : undefined,
          });
        }
      }

      turn.content = textParts.join('\n');
      if (toolCalls.length > 0) turn.toolCalls = toolCalls;
      if (toolResults.length > 0) turn.toolResults = toolResults;
    }

    return turn;
  }

  private extractToolResultContent(
    content: string | ClaudeCodeToolResultContent[] | undefined
  ): string {
    if (!content) return '';
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      return content
        .filter((c) => c.type === 'text')
        .map((c) => c.text)
        .join('\n');
    }
    return '';
  }

  private inferOutcome(turns: Turn[]): TrajectoryOutcome {
    const outcome: TrajectoryOutcome = {
      success: true, // Default to success, look for failure signals
      filesModified: [],
      errors: [],
    };

    // Look for patterns that indicate success/failure
    for (const turn of turns) {
      // Check for error patterns in content
      if (turn.content) {
        const lowerContent = turn.content.toLowerCase();
        if (
          lowerContent.includes('error') ||
          lowerContent.includes('failed') ||
          lowerContent.includes("couldn't") ||
          lowerContent.includes("can't complete")
        ) {
          outcome.errors?.push(turn.content.substring(0, 200));
        }
      }

      // Check tool results for errors
      if (turn.toolResults) {
        for (const result of turn.toolResults) {
          if (!result.success && result.error) {
            outcome.errors?.push(result.error.substring(0, 200));
            outcome.success = false;
          }
        }
      }

      // Track file modifications from tool calls
      if (turn.toolCalls) {
        for (const call of turn.toolCalls) {
          if (['Write', 'Edit', 'MultiEdit'].includes(call.name)) {
            const filePath = call.input.file_path || call.input.filePath;
            if (typeof filePath === 'string') {
              outcome.filesModified?.push(filePath);
            }
          }
        }
      }
    }

    // Deduplicate files modified
    outcome.filesModified = [...new Set(outcome.filesModified)];

    // If no explicit errors and session completed, assume success
    if (outcome.errors?.length === 0) {
      outcome.success = true;
    }

    return outcome;
  }
}

// Export singleton instance
export const claudeCodeAdapter = new ClaudeCodeAdapter();
