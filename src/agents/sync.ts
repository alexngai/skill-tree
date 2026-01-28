/**
 * AGENTS.md Sync
 *
 * Synchronize skills between AGENTS.md and skill bank.
 */

import * as fs from 'fs';
import * as path from 'path';
import type { Skill, StorageAdapter } from '../types.js';
import type { AgentsGeneratorConfig, SyncResult } from './types.js';
import { AgentsGenerator } from './generator.js';
import { AgentsParser } from './parser.js';

/**
 * Sync options
 */
export interface SyncOptions {
  /** Sync direction */
  direction: 'import' | 'export' | 'bidirectional';
  /** How to handle conflicts (when skill exists in both) */
  conflictStrategy?: 'bank-wins' | 'agents-wins' | 'newer-wins' | 'skip';
  /** Delete skills in bank that are not in AGENTS.md (only for import) */
  removeOrphans?: boolean;
  /** Generator config for export */
  generatorConfig?: AgentsGeneratorConfig;
  /** Dry run - don't make changes, just report */
  dryRun?: boolean;
}

/**
 * Synchronize AGENTS.md with skill bank
 */
export class AgentsSync {
  private generator: AgentsGenerator;
  private parser: AgentsParser;

  constructor() {
    this.generator = new AgentsGenerator();
    this.parser = new AgentsParser();
  }

  /**
   * Sync AGENTS.md with skill bank
   */
  async sync(
    agentsPath: string,
    storage: StorageAdapter,
    options: SyncOptions
  ): Promise<SyncResult> {
    const result: SyncResult = {
      added: [],
      updated: [],
      removed: [],
      unchanged: [],
      warnings: [],
    };

    switch (options.direction) {
      case 'import':
        await this.importFromAgents(agentsPath, storage, options, result);
        break;
      case 'export':
        await this.exportToAgents(agentsPath, storage, options, result);
        break;
      case 'bidirectional':
        await this.bidirectionalSync(agentsPath, storage, options, result);
        break;
    }

    return result;
  }

  /**
   * Import skills from AGENTS.md to skill bank
   */
  async importFromAgents(
    agentsPath: string,
    storage: StorageAdapter,
    options: SyncOptions,
    result: SyncResult
  ): Promise<void> {
    // Read AGENTS.md
    if (!fs.existsSync(agentsPath)) {
      result.warnings.push(`AGENTS.md not found at ${agentsPath}`);
      return;
    }

    const content = fs.readFileSync(agentsPath, 'utf-8');
    const parsed = this.parser.parse(content);

    result.warnings.push(...parsed.warnings);

    // Get existing skills
    const existingSkills = await storage.listSkills();
    const existingById = new Map(existingSkills.map((s) => [s.id, s]));
    const existingByName = new Map(existingSkills.map((s) => [s.name.toLowerCase(), s]));

    // Track which skills were processed
    const processedIds = new Set<string>();

    // Process parsed skills
    for (const parsedSkill of parsed.skills) {
      const skill = this.parser.toSkill(parsedSkill);
      processedIds.add(skill.id);

      // Check for existing skill
      let existing = existingById.get(skill.id);
      if (!existing) {
        existing = existingByName.get(skill.name.toLowerCase());
      }

      if (existing) {
        // Handle conflict
        const shouldUpdate = this.resolveConflict(existing, skill, options.conflictStrategy);
        if (shouldUpdate) {
          if (!options.dryRun) {
            const merged = this.mergeSkills(existing, skill);
            await storage.saveSkill(merged);
          }
          result.updated.push(skill.id);
        } else {
          result.unchanged.push(skill.id);
        }
      } else {
        // New skill
        if (!options.dryRun) {
          await storage.saveSkill(skill);
        }
        result.added.push(skill.id);
      }
    }

    // Remove orphans if requested
    if (options.removeOrphans) {
      for (const existing of existingSkills) {
        if (!processedIds.has(existing.id)) {
          if (!options.dryRun) {
            await storage.deleteSkill(existing.id);
          }
          result.removed.push(existing.id);
        }
      }
    }
  }

  /**
   * Export skills from skill bank to AGENTS.md
   */
  async exportToAgents(
    agentsPath: string,
    storage: StorageAdapter,
    options: SyncOptions,
    result: SyncResult
  ): Promise<void> {
    // Create generator with config
    const generator = new AgentsGenerator(options.generatorConfig);

    // Generate content
    const content = await generator.generate(storage);

    // Check for existing file
    let existingContent = '';
    if (fs.existsSync(agentsPath)) {
      existingContent = fs.readFileSync(agentsPath, 'utf-8');
    }

    // Parse existing to track changes
    const existingParsed = this.parser.parse(existingContent);
    const existingIds = new Set(existingParsed.skills.map((s) => s.id || s.name.toLowerCase()));

    // Get skills being exported
    const skills = await storage.listSkills({
      status: options.generatorConfig?.filter?.status || ['active'],
    });

    for (const skill of skills) {
      if (existingIds.has(skill.id) || existingIds.has(skill.name.toLowerCase())) {
        result.updated.push(skill.id);
      } else {
        result.added.push(skill.id);
      }
    }

    // Write file
    if (!options.dryRun) {
      const dir = path.dirname(agentsPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(agentsPath, content);
    }
  }

  /**
   * Bidirectional sync
   */
  async bidirectionalSync(
    agentsPath: string,
    storage: StorageAdapter,
    options: SyncOptions,
    result: SyncResult
  ): Promise<void> {
    // First import from AGENTS.md
    await this.importFromAgents(agentsPath, storage, { ...options, removeOrphans: false }, result);

    // Then export back (to include any bank-only skills)
    const exportResult: SyncResult = {
      added: [],
      updated: [],
      removed: [],
      unchanged: [],
      warnings: [],
    };
    await this.exportToAgents(agentsPath, storage, options, exportResult);

    // Merge export additions (these are skills only in bank)
    for (const id of exportResult.added) {
      if (!result.added.includes(id) && !result.updated.includes(id)) {
        result.added.push(id);
      }
    }
  }

  /**
   * Resolve conflict between existing and new skill
   */
  private resolveConflict(
    existing: Skill,
    incoming: Skill,
    strategy?: SyncOptions['conflictStrategy']
  ): boolean {
    switch (strategy) {
      case 'bank-wins':
        return false;
      case 'agents-wins':
        return true;
      case 'newer-wins':
        return incoming.updatedAt > existing.updatedAt;
      case 'skip':
      default:
        return false;
    }
  }

  /**
   * Merge skills, preserving important data from existing
   */
  private mergeSkills(existing: Skill, incoming: Skill): Skill {
    return {
      ...incoming,
      id: existing.id, // Keep existing ID
      createdAt: existing.createdAt, // Preserve creation date
      metrics: existing.metrics, // Preserve usage metrics
      source: incoming.source || existing.source,
      parentVersion: existing.version, // Track update lineage
    };
  }
}

/**
 * Create an AGENTS.md sync manager
 */
export function createAgentsSync(): AgentsSync {
  return new AgentsSync();
}

/**
 * Convenience function to generate AGENTS.md
 */
export async function generateAgentsMd(
  storage: StorageAdapter,
  config?: AgentsGeneratorConfig
): Promise<string> {
  const generator = new AgentsGenerator(config);
  return generator.generate(storage);
}

/**
 * Convenience function to write AGENTS.md to file
 */
export async function writeAgentsMd(
  storage: StorageAdapter,
  filePath: string,
  config?: AgentsGeneratorConfig
): Promise<void> {
  const content = await generateAgentsMd(storage, config);
  const dir = path.dirname(filePath);
  if (dir && !fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(filePath, content);
}

/**
 * Convenience function to import from AGENTS.md
 */
export async function importFromAgentsMd(
  filePath: string,
  storage: StorageAdapter,
  options?: { dryRun?: boolean; conflictStrategy?: SyncOptions['conflictStrategy'] }
): Promise<SyncResult> {
  const sync = new AgentsSync();
  return sync.sync(filePath, storage, {
    direction: 'import',
    conflictStrategy: options?.conflictStrategy || 'skip',
    dryRun: options?.dryRun,
  });
}
