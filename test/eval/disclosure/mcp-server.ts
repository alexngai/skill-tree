/**
 * MCP server for multi-turn disclosure evaluation.
 *
 * Wraps SkillGraphServer's agent API as MCP tools so the Claude CLI
 * can interact with skills dynamically (expand, collapse, browse).
 *
 * Invoked as a subprocess by the eval runner with task/strategy config
 * passed via environment variables:
 *   EVAL_MCP_SKILLS — JSON-encoded Skill[] array
 *   EVAL_MCP_STRATEGY — 'S4' | 'S5'
 *   EVAL_MCP_TAGS — JSON-encoded string[] for loadout tags
 *   EVAL_MCP_TRACE_FILE — path to write DisclosureTrace JSON on exit
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import {
  MemoryStorageAdapter,
  SkillGraphServer,
  TelemetryCollector,
} from '../../../src/index.js';
import type { Skill } from '../../../src/types.js';
import * as fs from 'fs';

const skills: Skill[] = JSON.parse(process.env.EVAL_MCP_SKILLS || '[]');
const strategyId = (process.env.EVAL_MCP_STRATEGY || 'S4') as 'S4' | 'S5';
const tags: string[] = JSON.parse(process.env.EVAL_MCP_TAGS || '[]');
const traceFile = process.env.EVAL_MCP_TRACE_FILE || '';

async function main() {
  const storage = new MemoryStorageAdapter();
  await storage.initialize();

  for (const skill of skills) {
    await storage.saveSkill(skill);
  }

  const enableCatalog = strategyId === 'S5';

  const server = new SkillGraphServer(storage, {
    maxExpanded: 5,
    autoExpandRelated: false,
    autoExpandOnUse: false,
    ...(enableCatalog ? { catalog: { enabled: true } } : {}),
  });

  await server.setLoadout({
    tags,
    maxSkills: 15,
  });

  const telemetry = new TelemetryCollector(
    server,
    `eval-${Date.now()}`,
    process.env.EVAL_MCP_TASK_ID || 'unknown',
    strategyId,
  );
  telemetry.start();

  const mcp = new McpServer(
    { name: 'skill-tree-eval', version: '0.1.0' },
    { capabilities: { tools: {} } },
  );

  mcp.tool(
    'list_skills',
    'List all skills in the current loadout with their summaries. Shows name, description, tags, and expansion state for each skill.',
    {},
    async () => {
      const loadout = server.agentListLoadout();
      const lines = loadout.available.map(s => {
        const state = s.expanded ? '[EXPANDED]' : '[available]';
        return `${state} ${s.id}: ${s.name} — ${s.description} (tags: ${s.tags.join(', ')})`;
      });
      return {
        content: [{ type: 'text' as const, text: lines.join('\n') || 'No skills in loadout.' }],
      };
    },
  );

  mcp.tool(
    'expand_skill',
    'Expand a skill to see its full instructions. Use the skill ID from list_skills.',
    { skill_id: z.string().describe('The ID of the skill to expand') },
    async ({ skill_id }) => {
      const skill = server.agentExpandSkill(skill_id);
      if (!skill) {
        return {
          content: [{ type: 'text' as const, text: `Skill '${skill_id}' not found in loadout.` }],
          isError: true,
        };
      }
      return {
        content: [{
          type: 'text' as const,
          text: [
            `# ${skill.name}`,
            `Tags: ${skill.tags.join(', ')}`,
            ``,
            skill.description,
            ``,
            `## Instructions`,
            skill.instructions,
          ].join('\n'),
        }],
      };
    },
  );

  mcp.tool(
    'collapse_skill',
    'Collapse a previously expanded skill to free up context space.',
    { skill_id: z.string().describe('The ID of the skill to collapse') },
    async ({ skill_id }) => {
      const ok = server.agentCollapseSkill(skill_id);
      return {
        content: [{
          type: 'text' as const,
          text: ok ? `Collapsed '${skill_id}'.` : `Skill '${skill_id}' was not expanded.`,
        }],
      };
    },
  );

  if (enableCatalog) {
    mcp.tool(
      'browse_catalog',
      'Browse the skill catalog. Provide a category path to drill down, or omit for the top-level overview.',
      { path: z.array(z.string()).optional().describe('Category path to browse, e.g. ["typescript", "patterns"]') },
      async ({ path: catPath }) => {
        const result = await server.agentBrowseCatalog(catPath);
        return {
          content: [{ type: 'text' as const, text: result }],
        };
      },
    );
  }

  const cleanup = () => {
    telemetry.stop();
    if (traceFile) {
      const trace = telemetry.getTrace();
      fs.writeFileSync(traceFile, JSON.stringify(trace, null, 2));
    }
  };

  process.on('SIGTERM', () => { cleanup(); process.exit(0); });
  process.on('SIGINT', () => { cleanup(); process.exit(0); });
  process.on('exit', cleanup);

  const transport = new StdioServerTransport();
  await mcp.connect(transport);
}

main().catch(err => {
  process.stderr.write(`MCP server error: ${err.message}\n`);
  process.exit(1);
});
