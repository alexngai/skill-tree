/**
 * MCP (Model Context Protocol) Integration
 *
 * Provides tool definitions and handlers for exposing skill-tree
 * functionality as MCP tools.
 *
 * @packageDocumentation
 */

// Tool definitions
export {
  // Loadout tools
  loadoutListTool,
  loadoutSearchTool,
  loadoutAddTool,
  loadoutRemoveTool,
  loadoutProfileTool,
  loadoutSetTool,
  loadoutTools,

  // Skill tools
  skillExpandTool,
  skillCollapseTool,
  skillUseTool,
  skillGetTool,
  skillTools,

  // All tools
  allTools,
  getToolDefinition,
  getToolNames,

  // Types
  type ToolDefinition,
} from './tools/index.js';

// Handlers
export {
  createToolHandlers,
  executeToolCall,
  type ToolHandler,
  type ToolResult,
} from './handlers.js';

// Server
export {
  SkillTreeMcpServer,
  createMcpServer,
  type McpServerConfig,
} from './server.js';
