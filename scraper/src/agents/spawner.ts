/**
 * Agent spawner using acp-factory
 *
 * Spawns worker agents for parallel task execution
 */

import { AgentFactory, type Session, type AgentHandle } from 'acp-factory';
import { logger } from '../utils/logger.js';

export type PermissionMode = 'auto-approve' | 'auto-deny' | 'callback' | 'interactive';

/**
 * Session update types we handle from acp-factory
 * Defined locally to avoid type drift issues with the library
 */
interface SessionUpdate {
  type: string;
  content?: { text?: string };
  tool?: string;
  status?: string;
}

export interface SpawnOptions {
  permissionMode?: PermissionMode;
  workingDirectory?: string;
  env?: Record<string, string>;
}

export interface WorkerTask {
  id: string;
  description: string;
  prompt: string;
}

export interface WorkerResult {
  taskId: string;
  success: boolean;
  output: string;
  error?: string;
}

/**
 * Manages spawning and coordinating worker agents
 */
export class AgentSpawner {
  private activeHandles: Map<string, AgentHandle> = new Map();

  constructor(
    private readonly agentType: string = 'claude-code',
    private readonly defaultOptions: SpawnOptions = {}
  ) {}

  /**
   * List available agent types
   */
  static listAgents(): string[] {
    return AgentFactory.listAgents();
  }

  /**
   * Spawn a new worker agent
   */
  async spawn(options?: SpawnOptions): Promise<{ handle: AgentHandle; session: Session }> {
    const mergedOptions = { ...this.defaultOptions, ...options };

    logger.debug(`Spawning ${this.agentType} agent`);

    const handle = await AgentFactory.spawn(this.agentType, {
      permissionMode: mergedOptions.permissionMode || 'auto-approve',
      env: mergedOptions.env,
    });

    // createSession takes cwd as first argument
    const session = await handle.createSession(mergedOptions.workingDirectory || process.cwd());

    const handleId = `${this.agentType}-${Date.now()}`;
    this.activeHandles.set(handleId, handle);

    logger.info(`Spawned agent ${handleId}`);

    return { handle, session };
  }

  /**
   * Execute a single task with a worker agent
   */
  async executeTask(task: WorkerTask, options?: SpawnOptions): Promise<WorkerResult> {
    const { handle, session } = await this.spawn(options);

    try {
      logger.info(`Executing task ${task.id}: ${task.description}`);

      let output = '';

      for await (const update of session.prompt(task.prompt)) {
        // Cast to our local SessionUpdate type for consistent handling
        const u = update as unknown as SessionUpdate;
        if (u.type === 'agent_message_chunk' && u.content?.text) {
          output += u.content.text;
        } else if (u.type === 'tool_call') {
          logger.debug(`Tool called: ${u.tool}`);
        } else if (u.type === 'tool_call_update') {
          logger.debug(`Tool ${u.tool} status: ${u.status}`);
        }
      }

      return {
        taskId: task.id,
        success: true,
        output,
      };
    } catch (err) {
      logger.error(`Task ${task.id} failed: ${err}`);
      return {
        taskId: task.id,
        success: false,
        output: '',
        error: String(err),
      };
    } finally {
      await handle.close();
    }
  }

  /**
   * Execute multiple tasks in parallel with worker agents
   */
  async executeParallel(
    tasks: WorkerTask[],
    options?: SpawnOptions & { concurrency?: number }
  ): Promise<WorkerResult[]> {
    const concurrency = options?.concurrency || 3;
    const results: WorkerResult[] = [];

    // Process in batches
    for (let i = 0; i < tasks.length; i += concurrency) {
      const batch = tasks.slice(i, i + concurrency);
      const batchResults = await Promise.all(
        batch.map((task) => this.executeTask(task, options))
      );
      results.push(...batchResults);
    }

    return results;
  }

  /**
   * Create a long-running session for multiple interactions
   */
  async createPersistentSession(
    options?: SpawnOptions
  ): Promise<{ handle: AgentHandle; session: Session; close: () => Promise<void> }> {
    const { handle, session } = await this.spawn(options);

    return {
      handle,
      session,
      close: async () => {
        await handle.close();
      },
    };
  }

  /**
   * Close all active agent handles
   */
  async closeAll(): Promise<void> {
    for (const [id, handle] of this.activeHandles) {
      try {
        await handle.close();
        logger.debug(`Closed agent ${id}`);
      } catch (err) {
        logger.warn(`Failed to close agent ${id}: ${err}`);
      }
    }
    this.activeHandles.clear();
  }
}

/**
 * Pre-configured spawner for scraping tasks
 */
export class ScraperAgentSpawner extends AgentSpawner {
  constructor() {
    super('claude-code', {
      permissionMode: 'auto-approve',
    });
  }

  /**
   * Spawn an agent to scrape a repository
   */
  async scrapeRepository(repoUrl: string): Promise<WorkerResult> {
    return this.executeTask({
      id: `scrape-${Date.now()}`,
      description: `Scrape skills from ${repoUrl}`,
      prompt: `Analyze the GitHub repository at ${repoUrl} and extract all SKILL.md files.
For each skill found, extract:
1. The skill name and description from frontmatter
2. The full content
3. The author (from directory structure)
4. Any _meta.json metadata

Return the results as a JSON array of skills.`,
    });
  }
}

/**
 * Pre-configured spawner for indexing tasks
 */
export class IndexerAgentSpawner extends AgentSpawner {
  constructor() {
    super('claude-code', {
      permissionMode: 'auto-approve',
    });
  }

  /**
   * Spawn an agent to classify a skill
   */
  async classifySkill(
    skillName: string,
    skillDescription: string,
    skillContent: string,
    taxonomyTree: string
  ): Promise<WorkerResult> {
    return this.executeTask({
      id: `classify-${Date.now()}`,
      description: `Classify skill: ${skillName}`,
      prompt: `You are an expert at organizing software development skills into a hierarchical taxonomy.

Classify this skill into the taxonomy:

## Skill
Name: ${skillName}
Description: ${skillDescription}

Content (preview):
${skillContent.substring(0, 1500)}

## Current Taxonomy
${taxonomyTree}

## Instructions
1. Determine the PRIMARY category path
2. Suggest SECONDARY paths if applicable
3. Provide reasoning for your classification

Respond with JSON:
{
  "primaryPath": ["Category", "Subcategory"],
  "secondaryPaths": [],
  "confidence": 0.85,
  "reasoning": "...",
  "suggestedTags": ["tag1", "tag2"]
}`,
    });
  }
}
