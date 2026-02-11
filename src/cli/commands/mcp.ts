/**
 * mcp command - Start MCP server over stdio
 *
 * Bridges the SkillTreeMcpServer to a JSON-RPC 2.0 stdio transport,
 * allowing Claude and other MCP clients to interact with skill-tree.
 */

import { Command } from 'commander';
import * as readline from 'node:readline';
import { FilesystemStorageAdapter } from '../../storage/filesystem.js';
import { SkillGraphServer } from '../../serving/graph-server.js';
import { SkillTreeMcpServer } from '../../mcp/server.js';
import type { GlobalOptions } from '../utils/skillbank.js';
import { resolveSkillPath, ensureDir } from '../utils/paths.js';

interface McpOptions extends GlobalOptions {
  agentCanSetLoadout?: boolean;
  maxExpanded?: string;
}

export const mcpCommand = new Command('mcp')
  .description('Start MCP server over stdio (JSON-RPC 2.0)')
  .option('--agent-can-set-loadout', 'Allow agent to set loadout via criteria', false)
  .option('--max-expanded <n>', 'Maximum number of expanded skills', '5')
  .action(async (options: McpOptions, command: Command) => {
    const globalOpts = command.optsWithGlobals() as McpOptions;
    const skillPath = resolveSkillPath(globalOpts.path);

    ensureDir(skillPath);

    // Initialize storage
    const storage = new FilesystemStorageAdapter({ basePath: skillPath });
    await storage.initialize();

    // Initialize graph server
    const graphServer = new SkillGraphServer(storage, {
      agentCanModify: true,
      agentCanSetLoadout: globalOpts.agentCanSetLoadout ?? false,
      agentCanSwitchProfile: true,
      requireApproval: false,
      autoExpandOnUse: true,
      autoExpandRelated: false,
      maxExpanded: parseInt(globalOpts.maxExpanded || '5', 10),
    });
    await graphServer.initialize();

    // Initialize MCP server
    const mcpServer = new SkillTreeMcpServer(graphServer, {
      dynamicTools: false,
    });

    // JSON-RPC 2.0 stdio transport
    const rl = readline.createInterface({ input: process.stdin, terminal: false });
    let buffer = '';

    rl.on('line', async (line: string) => {
      buffer += line;

      let msg: { id?: number; method: string; params?: Record<string, unknown> };
      try {
        msg = JSON.parse(buffer);
        buffer = '';
      } catch {
        return;
      }

      const { id, method, params } = msg;

      try {
        let result: unknown;

        switch (method) {
          case 'initialize':
            result = {
              protocolVersion: '2024-11-05',
              capabilities: { tools: {} },
              serverInfo: mcpServer.getServerInfo(),
            };
            break;

          case 'notifications/initialized':
            return;

          case 'tools/list':
            result = {
              tools: mcpServer.getTools().map((t) => ({
                name: t.name,
                description: t.description,
                inputSchema: t.inputSchema,
              })),
            };
            break;

          case 'tools/call': {
            const { name, arguments: args } = params as {
              name: string;
              arguments?: Record<string, unknown>;
            };
            const toolResult = await mcpServer.executeTool(name, args || {});

            result = {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify(toolResult, null, 2),
                },
              ],
              isError: !toolResult.success,
            };
            break;
          }

          case 'ping':
            result = {};
            break;

          default:
            respond(id, null, { code: -32601, message: `Method not found: ${method}` });
            return;
        }

        respond(id, result);
      } catch (err) {
        respond(id, null, { code: -32603, message: String(err) });
      }
    });

    function respond(
      id: number | undefined,
      result: unknown,
      error?: { code: number; message: string }
    ): void {
      if (id === undefined) return;
      const response: Record<string, unknown> = { jsonrpc: '2.0', id };
      if (error) {
        response.error = error;
      } else {
        response.result = result;
      }
      process.stdout.write(JSON.stringify(response) + '\n');
    }

    process.on('SIGTERM', () => {
      mcpServer.dispose();
      process.exit(0);
    });
  });
