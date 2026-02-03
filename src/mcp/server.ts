/**
 * MCP Server Factory
 *
 * Creates an MCP server configuration for skill-tree.
 * Can be used with the @modelcontextprotocol/sdk package.
 *
 * @packageDocumentation
 */

import type { SkillGraphServer } from '../serving/graph-server.js';
import type { ToolDefinition, ServingEvent } from '../serving/types.js';
import { createToolHandlers, executeToolCall, type ToolHandler, type ToolResult } from './handlers.js';
import { allTools } from './tools/index.js';

/**
 * Configuration for the MCP server
 */
export interface McpServerConfig {
  /** Name of the server */
  name?: string;
  /** Version of the server */
  version?: string;
  /** Enable dynamic tool registration for expanded skills */
  dynamicTools?: boolean;
}

/**
 * Default server configuration
 */
const DEFAULT_CONFIG: Required<McpServerConfig> = {
  name: 'skill-tree',
  version: '1.0.0',
  dynamicTools: true,
};

/**
 * MCP Server wrapper for SkillGraphServer
 *
 * Provides:
 * - Tool definitions for MCP clients
 * - Tool execution handlers
 * - Dynamic tool registration based on loadout state
 * - Event hooks for tools/list_changed notifications
 */
export class SkillTreeMcpServer {
  private config: Required<McpServerConfig>;
  private handlers: Record<string, ToolHandler>;
  private toolsChangedCallbacks: Set<() => void> = new Set();
  private unsubscribeEvents?: () => void;

  constructor(
    private graphServer: SkillGraphServer,
    config?: McpServerConfig
  ) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.handlers = createToolHandlers(graphServer);

    // Subscribe to events for dynamic tool updates
    if (this.config.dynamicTools) {
      this.unsubscribeEvents = graphServer.on((event) => {
        this.handleGraphEvent(event);
      });
    }
  }

  /**
   * Get server info for MCP initialization
   */
  getServerInfo(): { name: string; version: string } {
    return {
      name: this.config.name,
      version: this.config.version,
    };
  }

  /**
   * Get all available tools (static + dynamic)
   */
  getTools(): ToolDefinition[] {
    const tools = [...allTools];

    // Add dynamic tools for expanded skills
    if (this.config.dynamicTools) {
      const state = this.graphServer.getState();
      for (const skillId of state.expanded) {
        const skill = state.available.get(skillId);
        if (skill) {
          tools.push(this.createDynamicSkillTool(skillId, skill.name, skill.description));
        }
      }
    }

    return tools;
  }

  /**
   * Execute a tool call
   */
  async executeTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
    // Check for dynamic skill tool
    if (name.startsWith('skill_') && !this.handlers[name]) {
      const skillId = name.replace('skill_', '');
      const state = this.graphServer.getState();

      if (state.expanded.has(skillId)) {
        // Treat as skill_use for the dynamic tool
        return executeToolCall(this.handlers, 'skill_use', { skill_id: skillId });
      }
    }

    return executeToolCall(this.handlers, name, args);
  }

  /**
   * Subscribe to tools/list_changed notifications
   */
  onToolsChanged(callback: () => void): () => void {
    this.toolsChangedCallbacks.add(callback);
    return () => this.toolsChangedCallbacks.delete(callback);
  }

  /**
   * Clean up resources
   */
  dispose(): void {
    if (this.unsubscribeEvents) {
      this.unsubscribeEvents();
    }
    this.toolsChangedCallbacks.clear();
  }

  // ===========================================================================
  // Private Methods
  // ===========================================================================

  /**
   * Handle graph server events
   */
  private handleGraphEvent(event: ServingEvent): void {
    // Notify tools changed when skills are expanded/collapsed
    if (event.type === 'skill:expanded' || event.type === 'skill:collapsed') {
      this.notifyToolsChanged();
    }
  }

  /**
   * Notify all tools changed callbacks
   */
  private notifyToolsChanged(): void {
    for (const callback of this.toolsChangedCallbacks) {
      callback();
    }
  }

  /**
   * Create a dynamic tool definition for an expanded skill
   */
  private createDynamicSkillTool(
    skillId: string,
    skillName: string,
    skillDescription: string
  ): ToolDefinition {
    return {
      name: `skill_${skillId}`,
      description: `Use the "${skillName}" skill: ${skillDescription}`,
      inputSchema: {
        type: 'object',
        properties: {},
      },
    };
  }
}

/**
 * Create an MCP server instance
 */
export function createMcpServer(
  graphServer: SkillGraphServer,
  config?: McpServerConfig
): SkillTreeMcpServer {
  return new SkillTreeMcpServer(graphServer, config);
}
