/**
 * Generic JSON/JSONL adapter with configurable field mapping
 * Allows adapting any JSON format to Trajectory
 */

import { BaseSessionAdapter } from './base.js';
import type {
  Trajectory,
  Turn,
  ToolCall,
  TrajectoryMetadata,
} from '../types.js';

/**
 * Configuration for field mapping
 */
export interface GenericAdapterConfig {
  /** Path to messages array (dot notation, e.g., "conversation.messages") */
  messagesPath?: string;
  /** Field name for role */
  roleField?: string;
  /** Field name for content */
  contentField?: string;
  /** Mapping of role values to standard roles */
  roleMapping?: Record<string, Turn['role']>;
  /** Field name for timestamp */
  timestampField?: string;
  /** Field name for session ID */
  sessionIdField?: string;
  /** Path to tool calls array within a message */
  toolCallsPath?: string;
  /** Field names within tool call objects */
  toolCallFields?: {
    name?: string;
    input?: string;
    id?: string;
  };
  /** Path to metadata */
  metadataPath?: string;
  /** Custom field extractors */
  customExtractors?: Record<string, (obj: unknown) => unknown>;
}

const DEFAULT_CONFIG: Required<Omit<GenericAdapterConfig, 'customExtractors'>> & {
  customExtractors?: GenericAdapterConfig['customExtractors'];
} = {
  messagesPath: 'messages',
  roleField: 'role',
  contentField: 'content',
  roleMapping: {
    user: 'user',
    assistant: 'assistant',
    system: 'system',
    tool: 'tool',
    human: 'user',
    ai: 'assistant',
    bot: 'assistant',
  },
  timestampField: 'timestamp',
  sessionIdField: 'id',
  toolCallsPath: 'tool_calls',
  toolCallFields: {
    name: 'name',
    input: 'arguments',
    id: 'id',
  },
  metadataPath: 'metadata',
};

/**
 * Generic adapter for arbitrary JSON/JSONL formats
 */
export class GenericAdapter extends BaseSessionAdapter {
  name = 'generic';
  supportedExtensions = ['.json', '.jsonl'];
  private config: typeof DEFAULT_CONFIG;

  constructor(config: GenericAdapterConfig = {}) {
    super();
    this.config = {
      ...DEFAULT_CONFIG,
      ...config,
      roleMapping: { ...DEFAULT_CONFIG.roleMapping, ...config.roleMapping },
      toolCallFields: { ...DEFAULT_CONFIG.toolCallFields, ...config.toolCallFields },
    };
  }

  /**
   * Update configuration
   */
  setConfig(config: GenericAdapterConfig): void {
    this.config = {
      ...this.config,
      ...config,
      roleMapping: { ...this.config.roleMapping, ...config.roleMapping },
      toolCallFields: { ...this.config.toolCallFields, ...config.toolCallFields },
    };
  }

  /**
   * Get current configuration
   */
  getConfig(): GenericAdapterConfig {
    return { ...this.config };
  }

  canHandle(input: string | Buffer): boolean {
    const str = typeof input === 'string' ? input : input.toString('utf-8');

    try {
      // Try as JSON
      const parsed = JSON.parse(str);
      return this.canExtractMessages(parsed);
    } catch {
      // Try as JSONL
      const firstLine = str.split('\n')[0]?.trim();
      if (!firstLine) return false;

      try {
        const parsed = JSON.parse(firstLine);
        // Check if it has role and content fields
        return this.looksLikeMessage(parsed);
      } catch {
        return false;
      }
    }
  }

  async parse(input: string | Buffer): Promise<Trajectory> {
    const str = typeof input === 'string' ? input : input.toString('utf-8');

    try {
      // Try as JSON
      const parsed = JSON.parse(str);
      return this.convertToTrajectory(parsed);
    } catch {
      // Try as JSONL
      const lines = str.split('\n').filter((l) => l.trim());
      const messages: unknown[] = [];

      for (const line of lines) {
        try {
          messages.push(JSON.parse(line));
        } catch {
          // Skip invalid lines
        }
      }

      return this.convertToTrajectory({ messages });
    }
  }

  async parseMany(input: string): Promise<Trajectory[]> {
    // Try to split by empty lines for multiple conversations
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

  private canExtractMessages(obj: unknown): boolean {
    if (!obj || typeof obj !== 'object') return false;

    // Try to get messages using the configured path
    const messages = this.getNestedValue(obj, this.config.messagesPath);
    if (Array.isArray(messages) && messages.length > 0) {
      return this.looksLikeMessage(messages[0]);
    }

    // Check if it's directly an array of messages
    if (Array.isArray(obj) && obj.length > 0) {
      return this.looksLikeMessage(obj[0]);
    }

    return false;
  }

  private looksLikeMessage(obj: unknown): boolean {
    if (!obj || typeof obj !== 'object') return false;

    const record = obj as Record<string, unknown>;

    // Check for role field
    const role = record[this.config.roleField];
    if (role === undefined) return false;

    // Check for content field (can be null for tool calls)
    const content = record[this.config.contentField];
    if (content === undefined) return false;

    return true;
  }

  private convertToTrajectory(data: unknown): Trajectory {
    const obj = data as Record<string, unknown>;

    // Extract messages
    let messages: unknown[];
    const messagesFromPath = this.getNestedValue(obj, this.config.messagesPath);

    if (Array.isArray(messagesFromPath)) {
      messages = messagesFromPath;
    } else if (Array.isArray(data)) {
      messages = data;
    } else {
      throw new Error('Could not find messages array');
    }

    // Extract session ID
    const sessionId =
      (this.getNestedValue(obj, this.config.sessionIdField) as string) ||
      this.generateSessionId();

    // Extract metadata
    const customMetadata = this.getNestedValue(obj, this.config.metadataPath) as
      | Record<string, unknown>
      | undefined;

    const metadata: TrajectoryMetadata = {
      agentType: 'generic',
      custom: customMetadata,
    };

    // Convert messages to turns
    const turns: Turn[] = [];

    for (const msg of messages) {
      const turn = this.convertMessageToTurn(msg as Record<string, unknown>, turns.length);
      if (turn) {
        turns.push(turn);
      }
    }

    return {
      sessionId,
      startedAt: this.extractTimestamp(messages[0]) || new Date(),
      endedAt: this.extractTimestamp(messages[messages.length - 1]),
      turns,
      metadata,
    };
  }

  private convertMessageToTurn(
    msg: Record<string, unknown>,
    index: number
  ): Turn | null {
    // Extract role
    const rawRole = msg[this.config.roleField];
    if (rawRole === undefined) return null;

    const role = this.mapRole(String(rawRole));

    // Extract content
    let content = '';
    const rawContent = msg[this.config.contentField];
    if (typeof rawContent === 'string') {
      content = rawContent;
    } else if (rawContent !== null && rawContent !== undefined) {
      content = JSON.stringify(rawContent);
    }

    const turn: Turn = {
      index,
      role,
      content,
      timestamp: this.extractTimestamp(msg),
    };

    // Extract tool calls
    const toolCallsData = this.getNestedValue(msg, this.config.toolCallsPath);
    if (Array.isArray(toolCallsData) && toolCallsData.length > 0) {
      turn.toolCalls = toolCallsData.map((tc) =>
        this.convertToolCall(tc as Record<string, unknown>)
      );
    }

    // Apply custom extractors
    if (this.config.customExtractors) {
      for (const [key, extractor] of Object.entries(this.config.customExtractors)) {
        try {
          const value = extractor(msg);
          if (value !== undefined) {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (turn as any)[key] = value;
          }
        } catch {
          // Skip failed extractors
        }
      }
    }

    return turn;
  }

  private convertToolCall(tc: Record<string, unknown>): ToolCall {
    const fields = this.config.toolCallFields;

    let input: Record<string, unknown> = {};
    const rawInput = tc[fields.input || 'arguments'];
    if (typeof rawInput === 'string') {
      try {
        input = JSON.parse(rawInput);
      } catch {
        input = { raw: rawInput };
      }
    } else if (rawInput && typeof rawInput === 'object') {
      input = rawInput as Record<string, unknown>;
    }

    return {
      callId: tc[fields.id || 'id'] as string | undefined,
      name: (tc[fields.name || 'name'] as string) || 'unknown',
      input,
    };
  }

  private mapRole(rawRole: string): Turn['role'] {
    const normalized = rawRole.toLowerCase();
    return this.config.roleMapping[normalized] || 'user';
  }

  private extractTimestamp(msg: unknown): Date | undefined {
    if (!msg || typeof msg !== 'object') return undefined;

    const record = msg as Record<string, unknown>;
    const tsValue = record[this.config.timestampField];

    if (!tsValue) return undefined;

    if (typeof tsValue === 'number') {
      // Unix timestamp (seconds or milliseconds)
      return new Date(tsValue > 1e12 ? tsValue : tsValue * 1000);
    }

    if (typeof tsValue === 'string') {
      const parsed = new Date(tsValue);
      return isNaN(parsed.getTime()) ? undefined : parsed;
    }

    return undefined;
  }

  private getNestedValue(obj: unknown, path: string): unknown {
    if (!obj || typeof obj !== 'object') return undefined;

    const parts = path.split('.');
    let current: unknown = obj;

    for (const part of parts) {
      if (current === null || current === undefined) return undefined;
      if (typeof current !== 'object') return undefined;
      current = (current as Record<string, unknown>)[part];
    }

    return current;
  }
}

/**
 * Create a generic adapter with custom configuration
 */
export function createGenericAdapter(config: GenericAdapterConfig): GenericAdapter {
  return new GenericAdapter(config);
}

export const genericAdapter = new GenericAdapter();
