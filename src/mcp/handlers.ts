/**
 * MCP Tool Handlers
 *
 * Maps MCP tool calls to SkillGraphServer methods.
 * Can be used with any MCP server implementation.
 *
 * @packageDocumentation
 */

import type { Skill } from '../types.js';
import type { SkillGraphServer } from '../serving/graph-server.js';
import type { LoadoutView, SkillSummary, LoadoutCriteria } from '../serving/types.js';

/**
 * Result of a tool execution
 */
export interface ToolResult {
  /** Whether the tool executed successfully */
  success: boolean;
  /** Result data (if success) */
  data?: unknown;
  /** Error message (if !success) */
  error?: string;
}

/**
 * Tool handler function type
 */
export type ToolHandler = (args: Record<string, unknown>) => Promise<ToolResult>;

/**
 * Creates tool handlers bound to a SkillGraphServer instance
 */
export function createToolHandlers(server: SkillGraphServer): Record<string, ToolHandler> {
  return {
    // =========================================================================
    // Loadout Tools
    // =========================================================================

    /**
     * List skills in current loadout
     */
    loadout_list: async (args): Promise<ToolResult> => {
      try {
        const filter = args.filter as string | undefined;
        const view = server.agentListLoadout();

        if (filter === 'expanded') {
          return {
            success: true,
            data: {
              ...view,
              available: view.available.filter((s) => s.expanded),
            },
          };
        } else if (filter === 'available') {
          return {
            success: true,
            data: {
              ...view,
              available: view.available.filter((s) => !s.expanded),
            },
          };
        } else if (filter === 'pending') {
          return {
            success: true,
            data: {
              available: [],
              pending: view.pending,
              profiles: view.profiles,
            },
          };
        }

        return { success: true, data: view };
      } catch (err) {
        return { success: false, error: String(err) };
      }
    },

    /**
     * Search for skills to add
     */
    loadout_search: async (args): Promise<ToolResult> => {
      try {
        const query = args.query as string;
        const limit = args.limit as number | undefined;

        if (!query) {
          return { success: false, error: 'query is required' };
        }

        const results = await server.agentSearchSkills(query, limit);
        return { success: true, data: results };
      } catch (err) {
        return { success: false, error: String(err) };
      }
    },

    /**
     * Request to add skills
     */
    loadout_add: async (args): Promise<ToolResult> => {
      try {
        const skillIds = args.skill_ids as string[];

        if (!skillIds || !Array.isArray(skillIds)) {
          return { success: false, error: 'skill_ids array is required' };
        }

        const result = await server.agentRequestSkills(skillIds);
        return { success: true, data: result };
      } catch (err) {
        return { success: false, error: String(err) };
      }
    },

    /**
     * Remove skills from loadout
     */
    loadout_remove: async (args): Promise<ToolResult> => {
      try {
        const skillIds = args.skill_ids as string[];

        if (!skillIds || !Array.isArray(skillIds)) {
          return { success: false, error: 'skill_ids array is required' };
        }

        const result = server.agentRemoveSkills(skillIds);
        return { success: true, data: result };
      } catch (err) {
        return { success: false, error: String(err) };
      }
    },

    /**
     * Switch to a profile
     */
    loadout_profile: async (args): Promise<ToolResult> => {
      try {
        const name = args.name as string;

        if (!name) {
          return { success: false, error: 'name is required' };
        }

        const state = await server.agentSwitchProfile(name);
        if (state === null) {
          return { success: false, error: 'Profile switching is not permitted' };
        }

        // Return the new loadout view
        const view = server.agentListLoadout();
        return { success: true, data: view };
      } catch (err) {
        return { success: false, error: String(err) };
      }
    },

    /**
     * Set loadout from criteria
     */
    loadout_set: async (args): Promise<ToolResult> => {
      try {
        const criteria: LoadoutCriteria = {};

        if (args.tags) criteria.tags = args.tags as string[];
        if (args.tags_all) criteria.tagsAll = args.tags_all as string[];
        if (args.task_description) criteria.taskDescription = args.task_description as string;
        if (args.max_skills) criteria.maxSkills = args.max_skills as number;

        const state = await server.agentSetLoadout(criteria);
        if (state === null) {
          return { success: false, error: 'Setting loadout is not permitted' };
        }

        const view = server.agentListLoadout();
        return { success: true, data: view };
      } catch (err) {
        return { success: false, error: String(err) };
      }
    },

    // =========================================================================
    // Skill Tools
    // =========================================================================

    /**
     * Expand a skill
     */
    skill_expand: async (args): Promise<ToolResult> => {
      try {
        const skillId = args.skill_id as string;

        if (!skillId) {
          return { success: false, error: 'skill_id is required' };
        }

        const skill = server.agentExpandSkill(skillId);
        if (skill === null) {
          return { success: false, error: `Skill not found in loadout: ${skillId}` };
        }

        return { success: true, data: formatSkillForOutput(skill) };
      } catch (err) {
        return { success: false, error: String(err) };
      }
    },

    /**
     * Collapse a skill
     */
    skill_collapse: async (args): Promise<ToolResult> => {
      try {
        const skillId = args.skill_id as string;

        if (!skillId) {
          return { success: false, error: 'skill_id is required' };
        }

        const success = server.agentCollapseSkill(skillId);
        return { success: true, data: { collapsed: success } };
      } catch (err) {
        return { success: false, error: String(err) };
      }
    },

    /**
     * Use/invoke a skill
     */
    skill_use: async (args): Promise<ToolResult> => {
      try {
        const skillId = args.skill_id as string;

        if (!skillId) {
          return { success: false, error: 'skill_id is required' };
        }

        // Record usage (this auto-expands if configured)
        server.recordUsage(skillId);

        // Get the skill content
        const state = server.getState();
        const skill = state.available.get(skillId);

        if (!skill) {
          return { success: false, error: `Skill not found in loadout: ${skillId}` };
        }

        return { success: true, data: formatSkillForOutput(skill) };
      } catch (err) {
        return { success: false, error: String(err) };
      }
    },

    /**
     * Get skill details
     */
    skill_get: async (args): Promise<ToolResult> => {
      try {
        const skillId = args.skill_id as string;

        if (!skillId) {
          return { success: false, error: 'skill_id is required' };
        }

        const state = server.getState();
        const skill = state.available.get(skillId);

        if (!skill) {
          return { success: true, data: null };
        }

        const isExpanded = state.expanded.has(skillId);
        if (isExpanded) {
          return { success: true, data: formatSkillForOutput(skill) };
        } else {
          // Return summary only
          return {
            success: true,
            data: {
              id: skill.id,
              name: skill.name,
              description: skill.description,
              tags: skill.tags,
              expanded: false,
            },
          };
        }
      } catch (err) {
        return { success: false, error: String(err) };
      }
    },
  };
}

/**
 * Execute a tool by name
 */
export async function executeToolCall(
  handlers: Record<string, ToolHandler>,
  toolName: string,
  args: Record<string, unknown>
): Promise<ToolResult> {
  const handler = handlers[toolName];
  if (!handler) {
    return { success: false, error: `Unknown tool: ${toolName}` };
  }
  return handler(args);
}

/**
 * Format skill for output (removes internal fields)
 */
function formatSkillForOutput(skill: Skill): Record<string, unknown> {
  return {
    id: skill.id,
    name: skill.name,
    version: skill.version,
    description: skill.description,
    problem: skill.problem,
    triggerConditions: skill.triggerConditions,
    solution: skill.solution,
    verification: skill.verification,
    examples: skill.examples,
    tags: skill.tags,
    notes: skill.notes,
  };
}
