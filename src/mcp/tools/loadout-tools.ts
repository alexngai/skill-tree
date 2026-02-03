/**
 * MCP Tool Definitions for Loadout Management
 *
 * These tools allow agents to view and modify their skill loadouts.
 *
 * @packageDocumentation
 */

import type { ToolDefinition } from '../../serving/types.js';

/**
 * List skills in the current loadout
 */
export const loadoutListTool: ToolDefinition = {
  name: 'loadout_list',
  description:
    'List skills in your current loadout. Shows available skills (summaries), expanded skills (full content visible), and pending skill requests. Use this to see what skills you have access to.',
  inputSchema: {
    type: 'object',
    properties: {
      filter: {
        type: 'string',
        enum: ['all', 'expanded', 'available', 'pending'],
        description:
          'Filter results: "all" (default) shows everything, "expanded" shows only skills with full content visible, "available" shows skills with summaries only, "pending" shows skills awaiting approval',
      },
    },
  },
};

/**
 * Search for skills to add to loadout
 */
export const loadoutSearchTool: ToolDefinition = {
  name: 'loadout_search',
  description:
    'Search for skills that can be added to your loadout. Searches across all available skills by name, description, and tags. Use this to find relevant skills for your current task.',
  inputSchema: {
    type: 'object',
    properties: {
      query: {
        type: 'string',
        description: 'Search query - matches skill names, descriptions, problems, and tags',
      },
      limit: {
        type: 'number',
        description: 'Maximum number of results to return (default: 5)',
      },
    },
    required: ['query'],
  },
};

/**
 * Request to add skills to loadout
 */
export const loadoutAddTool: ToolDefinition = {
  name: 'loadout_add',
  description:
    'Request to add skills to your loadout. If approval is required, skills will be added to pending. Otherwise, they will be added immediately. Use skill IDs from loadout_search results.',
  inputSchema: {
    type: 'object',
    properties: {
      skill_ids: {
        type: 'array',
        items: { type: 'string' },
        description: 'Array of skill IDs to add to your loadout',
      },
    },
    required: ['skill_ids'],
  },
};

/**
 * Remove skills from loadout
 */
export const loadoutRemoveTool: ToolDefinition = {
  name: 'loadout_remove',
  description:
    'Remove skills from your current loadout. Removes skills from both available and expanded states. Use this to declutter your loadout or remove irrelevant skills.',
  inputSchema: {
    type: 'object',
    properties: {
      skill_ids: {
        type: 'array',
        items: { type: 'string' },
        description: 'Array of skill IDs to remove from your loadout',
      },
    },
    required: ['skill_ids'],
  },
};

/**
 * Switch to a named profile
 */
export const loadoutProfileTool: ToolDefinition = {
  name: 'loadout_profile',
  description:
    'Switch your loadout to a pre-configured profile. Profiles are curated sets of skills for common tasks like code-review, debugging, security, testing, etc. This replaces your current loadout.',
  inputSchema: {
    type: 'object',
    properties: {
      name: {
        type: 'string',
        description:
          'Profile name. Common profiles: "code-review", "implementation", "debugging", "security", "testing", "refactoring", "documentation", "devops"',
      },
    },
    required: ['name'],
  },
};

/**
 * Set loadout from criteria
 */
export const loadoutSetTool: ToolDefinition = {
  name: 'loadout_set',
  description:
    'Set your loadout based on criteria. Allows filtering by tags, task description, or other criteria. This may be restricted - if denied, use loadout_profile or loadout_add instead.',
  inputSchema: {
    type: 'object',
    properties: {
      tags: {
        type: 'array',
        items: { type: 'string' },
        description: 'Include skills matching any of these tags',
      },
      tags_all: {
        type: 'array',
        items: { type: 'string' },
        description: 'Include only skills matching ALL of these tags',
      },
      task_description: {
        type: 'string',
        description: 'Semantic match to task description',
      },
      max_skills: {
        type: 'number',
        description: 'Maximum number of skills to include',
      },
    },
  },
};

/**
 * All loadout management tools
 */
export const loadoutTools: ToolDefinition[] = [
  loadoutListTool,
  loadoutSearchTool,
  loadoutAddTool,
  loadoutRemoveTool,
  loadoutProfileTool,
  loadoutSetTool,
];
