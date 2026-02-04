/**
 * MCP Tool Definitions for Skill Operations
 *
 * These tools allow agents to expand, collapse, and use individual skills.
 *
 * @packageDocumentation
 */

import type { ToolDefinition } from '../../serving/types.js';

/**
 * Expand a skill to see full content
 */
export const skillExpandTool: ToolDefinition = {
  name: 'skill_expand',
  description:
    'Expand a skill to see its full content including problem description, solution steps, verification criteria, and examples. The skill must be in your current loadout. Returns the complete skill object.',
  inputSchema: {
    type: 'object',
    properties: {
      skill_id: {
        type: 'string',
        description: 'ID of the skill to expand (must be in your loadout)',
      },
    },
    required: ['skill_id'],
  },
};

/**
 * Collapse a skill back to summary
 */
export const skillCollapseTool: ToolDefinition = {
  name: 'skill_collapse',
  description:
    'Collapse an expanded skill back to summary view. This frees up space in your expanded skill limit. Use this when you no longer need the full content of a skill.',
  inputSchema: {
    type: 'object',
    properties: {
      skill_id: {
        type: 'string',
        description: 'ID of the skill to collapse',
      },
    },
    required: ['skill_id'],
  },
};

/**
 * Use/invoke a skill
 */
export const skillUseTool: ToolDefinition = {
  name: 'skill_use',
  description:
    'Mark a skill as being used for the current task. This auto-expands the skill if not already expanded, and may expand related skills that are often used together. Use this when you are actively applying a skill.',
  inputSchema: {
    type: 'object',
    properties: {
      skill_id: {
        type: 'string',
        description: 'ID of the skill being used',
      },
    },
    required: ['skill_id'],
  },
};

/**
 * Get details about a specific skill
 */
export const skillGetTool: ToolDefinition = {
  name: 'skill_get',
  description:
    'Get details about a specific skill by ID. Returns the skill if it is in your loadout, or null if not found. Use this to check skill details before expanding.',
  inputSchema: {
    type: 'object',
    properties: {
      skill_id: {
        type: 'string',
        description: 'ID of the skill to retrieve',
      },
    },
    required: ['skill_id'],
  },
};

/**
 * All skill operation tools
 */
export const skillTools: ToolDefinition[] = [
  skillExpandTool,
  skillCollapseTool,
  skillUseTool,
  skillGetTool,
];
