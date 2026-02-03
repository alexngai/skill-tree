/**
 * MCP Tool Definitions
 *
 * Exports all tool definitions for the skill-tree MCP server.
 *
 * @packageDocumentation
 */

import type { ToolDefinition } from '../../serving/types.js';

// Loadout management tools
export {
  loadoutListTool,
  loadoutSearchTool,
  loadoutAddTool,
  loadoutRemoveTool,
  loadoutProfileTool,
  loadoutSetTool,
  loadoutTools,
} from './loadout-tools.js';

// Skill operation tools
export {
  skillExpandTool,
  skillCollapseTool,
  skillUseTool,
  skillGetTool,
  skillTools,
} from './skill-tools.js';

// Re-export ToolDefinition type
export type { ToolDefinition };

/**
 * All available MCP tools
 */
import { loadoutTools } from './loadout-tools.js';
import { skillTools } from './skill-tools.js';

export const allTools: ToolDefinition[] = [...loadoutTools, ...skillTools];

/**
 * Get a tool definition by name
 */
export function getToolDefinition(name: string): ToolDefinition | undefined {
  return allTools.find((tool) => tool.name === name);
}

/**
 * Get all tool names
 */
export function getToolNames(): string[] {
  return allTools.map((tool) => tool.name);
}
