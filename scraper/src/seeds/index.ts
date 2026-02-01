/**
 * Seed configuration for skill sources
 *
 * Provides preset seed collections and custom seed management
 */

import { z } from 'zod';
import { readFile, writeFile, mkdir } from 'fs/promises';
import { existsSync } from 'fs';
import { dirname, join } from 'path';
import type { SkillSource } from '../types/index.js';

/**
 * Schema for a seed entry
 */
export const SeedEntrySchema = z.object({
  name: z.string(),
  url: z.string().url(),
  type: z.enum(['awesome-list', 'repository', 'direct']),
  description: z.string().optional(),
  tags: z.array(z.string()).optional(),
  enabled: z.boolean().default(true),
});

export type SeedEntry = z.infer<typeof SeedEntrySchema>;

/**
 * Schema for a seed collection
 */
export const SeedCollectionSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  version: z.string().default('1.0.0'),
  seeds: z.array(SeedEntrySchema),
});

export type SeedCollection = z.infer<typeof SeedCollectionSchema>;

/**
 * Schema for user seed configuration
 */
export const UserSeedConfigSchema = z.object({
  activePreset: z.string().optional(),
  customSeeds: z.array(SeedEntrySchema).default([]),
  disabledSeeds: z.array(z.string()).default([]),
});

export type UserSeedConfig = z.infer<typeof UserSeedConfigSchema>;

/**
 * Preset seed collections
 */
export const PRESET_SEEDS: Record<string, SeedCollection> = {
  /**
   * Default preset - VoltAgent awesome lists
   */
  default: {
    name: 'Default',
    description: 'VoltAgent awesome lists with curated agent skills',
    version: '1.0.0',
    seeds: [
      {
        name: 'Awesome Agent Skills',
        url: 'https://github.com/VoltAgent/awesome-agent-skills',
        type: 'awesome-list',
        description: 'Curated list of ~172+ agent skills from official sources',
        tags: ['curated', 'official', 'voltagent'],
        enabled: true,
      },
      {
        name: 'Awesome OpenClaw Skills',
        url: 'https://github.com/VoltAgent/awesome-openclaw-skills',
        type: 'awesome-list',
        description: 'Community-built skills collection (~700+ skills)',
        tags: ['community', 'openclaw', 'voltagent'],
        enabled: true,
      },
    ],
  },

  /**
   * Minimal preset - just the curated list
   */
  minimal: {
    name: 'Minimal',
    description: 'Only the curated awesome-agent-skills list',
    version: '1.0.0',
    seeds: [
      {
        name: 'Awesome Agent Skills',
        url: 'https://github.com/VoltAgent/awesome-agent-skills',
        type: 'awesome-list',
        description: 'Curated list of agent skills',
        tags: ['curated', 'official'],
        enabled: true,
      },
    ],
  },

  /**
   * Extended preset - includes additional sources
   */
  extended: {
    name: 'Extended',
    description: 'Extended collection including Anthropic and community sources',
    version: '1.0.0',
    seeds: [
      {
        name: 'Awesome Agent Skills',
        url: 'https://github.com/VoltAgent/awesome-agent-skills',
        type: 'awesome-list',
        description: 'Curated list of agent skills',
        tags: ['curated', 'official'],
        enabled: true,
      },
      {
        name: 'Awesome OpenClaw Skills',
        url: 'https://github.com/VoltAgent/awesome-openclaw-skills',
        type: 'awesome-list',
        description: 'Community-built skills',
        tags: ['community', 'openclaw'],
        enabled: true,
      },
      {
        name: 'OpenClaw Skills Repository',
        url: 'https://github.com/openclaw/skills',
        type: 'repository',
        description: 'Direct access to OpenClaw skills repository',
        tags: ['community', 'openclaw', 'direct'],
        enabled: true,
      },
      {
        name: 'Anthropic Cookbook',
        url: 'https://github.com/anthropics/anthropic-cookbook',
        type: 'repository',
        description: 'Official Anthropic examples and skills',
        tags: ['official', 'anthropic'],
        enabled: true,
      },
    ],
  },

  /**
   * Development preset - for testing with small set
   */
  development: {
    name: 'Development',
    description: 'Small seed set for development and testing',
    version: '1.0.0',
    seeds: [
      {
        name: 'Awesome Agent Skills',
        url: 'https://github.com/VoltAgent/awesome-agent-skills',
        type: 'awesome-list',
        description: 'Curated list for testing',
        tags: ['test'],
        enabled: true,
      },
    ],
  },
};

/**
 * Manages seed configurations
 */
export class SeedManager {
  private config: UserSeedConfig;
  private configPath: string;

  constructor(configPath?: string) {
    this.configPath = configPath || join(process.cwd(), 'data', 'seeds.json');
    this.config = {
      activePreset: 'default',
      customSeeds: [],
      disabledSeeds: [],
    };
  }

  /**
   * Load user configuration from file
   */
  async load(): Promise<void> {
    if (!existsSync(this.configPath)) {
      return;
    }

    try {
      const content = await readFile(this.configPath, 'utf-8');
      const data = JSON.parse(content);
      this.config = UserSeedConfigSchema.parse(data);
    } catch (err) {
      console.warn(`Failed to load seed config: ${err}`);
    }
  }

  /**
   * Save user configuration to file
   */
  async save(): Promise<void> {
    await mkdir(dirname(this.configPath), { recursive: true });
    await writeFile(this.configPath, JSON.stringify(this.config, null, 2));
  }

  /**
   * Get all available presets
   */
  listPresets(): { name: string; description?: string }[] {
    return Object.entries(PRESET_SEEDS).map(([key, preset]) => ({
      name: key,
      description: preset.description,
    }));
  }

  /**
   * Get the current preset
   */
  getActivePreset(): string {
    return this.config.activePreset || 'default';
  }

  /**
   * Set the active preset
   */
  async setActivePreset(presetName: string): Promise<void> {
    if (!PRESET_SEEDS[presetName]) {
      throw new Error(`Unknown preset: ${presetName}`);
    }
    this.config.activePreset = presetName;
    await this.save();
  }

  /**
   * Get seeds from a specific preset
   */
  getPresetSeeds(presetName: string): SeedEntry[] {
    const preset = PRESET_SEEDS[presetName];
    if (!preset) {
      throw new Error(`Unknown preset: ${presetName}`);
    }
    return preset.seeds;
  }

  /**
   * Get custom user seeds
   */
  getCustomSeeds(): SeedEntry[] {
    return this.config.customSeeds;
  }

  /**
   * Add a custom seed
   */
  async addCustomSeed(seed: SeedEntry): Promise<void> {
    const validated = SeedEntrySchema.parse(seed);

    // Check for duplicates
    const exists = this.config.customSeeds.some((s) => s.url === validated.url);
    if (exists) {
      throw new Error(`Seed already exists: ${validated.url}`);
    }

    this.config.customSeeds.push(validated);
    await this.save();
  }

  /**
   * Remove a custom seed
   */
  async removeCustomSeed(url: string): Promise<boolean> {
    const index = this.config.customSeeds.findIndex((s) => s.url === url);
    if (index === -1) {
      return false;
    }
    this.config.customSeeds.splice(index, 1);
    await this.save();
    return true;
  }

  /**
   * Disable a seed (preset or custom)
   */
  async disableSeed(url: string): Promise<void> {
    if (!this.config.disabledSeeds.includes(url)) {
      this.config.disabledSeeds.push(url);
      await this.save();
    }
  }

  /**
   * Enable a previously disabled seed
   */
  async enableSeed(url: string): Promise<void> {
    const index = this.config.disabledSeeds.indexOf(url);
    if (index !== -1) {
      this.config.disabledSeeds.splice(index, 1);
      await this.save();
    }
  }

  /**
   * Get all active seeds (preset + custom, minus disabled)
   */
  getActiveSeeds(): SeedEntry[] {
    const presetName = this.config.activePreset || 'default';
    const preset = PRESET_SEEDS[presetName];
    if (!preset) {
      throw new Error(`Unknown preset: ${presetName}`);
    }

    const allSeeds = [...preset.seeds, ...this.config.customSeeds];

    return allSeeds.filter(
      (seed) => seed.enabled && !this.config.disabledSeeds.includes(seed.url)
    );
  }

  /**
   * Convert seeds to SkillSource format for scraper
   */
  toSkillSources(): SkillSource[] {
    return this.getActiveSeeds().map((seed) => ({
      type: seed.type,
      url: seed.url,
      name: seed.name,
    }));
  }

  /**
   * Create a custom seed collection from a list of repos
   */
  static createCollection(
    name: string,
    repos: { url: string; name?: string; type?: SeedEntry['type'] }[],
    description?: string
  ): SeedCollection {
    return {
      name,
      description,
      version: '1.0.0',
      seeds: repos.map((repo) => ({
        name: repo.name || repo.url.split('/').pop() || 'Unknown',
        url: repo.url,
        type: repo.type || 'repository',
        enabled: true,
      })),
    };
  }

  /**
   * Import seeds from a collection
   */
  async importCollection(collection: SeedCollection): Promise<number> {
    let imported = 0;
    for (const seed of collection.seeds) {
      try {
        await this.addCustomSeed(seed);
        imported++;
      } catch {
        // Skip duplicates
      }
    }
    return imported;
  }

  /**
   * Export current configuration as a collection
   */
  exportCollection(name: string): SeedCollection {
    return {
      name,
      description: `Exported from ${this.getActivePreset()} preset`,
      version: '1.0.0',
      seeds: this.getActiveSeeds(),
    };
  }
}
