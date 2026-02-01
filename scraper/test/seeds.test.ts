/**
 * Tests for seed configuration
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { unlink, mkdir, writeFile } from 'fs/promises';
import { existsSync } from 'fs';
import { dirname } from 'path';
import {
  SeedManager,
  PRESET_SEEDS,
  SeedEntrySchema,
  SeedCollectionSchema,
} from '../src/seeds/index.js';

const TEST_CONFIG_PATH = './test-data/seeds.json';

describe('SeedManager', () => {
  let manager: SeedManager;

  beforeEach(async () => {
    // Ensure test directory exists
    await mkdir(dirname(TEST_CONFIG_PATH), { recursive: true });

    // Clean up any existing config
    if (existsSync(TEST_CONFIG_PATH)) {
      await unlink(TEST_CONFIG_PATH);
    }

    manager = new SeedManager(TEST_CONFIG_PATH);
  });

  afterEach(async () => {
    if (existsSync(TEST_CONFIG_PATH)) {
      await unlink(TEST_CONFIG_PATH);
    }
  });

  describe('Presets', () => {
    it('should list available presets', () => {
      const presets = manager.listPresets();

      expect(presets.length).toBeGreaterThanOrEqual(4);
      expect(presets.map((p) => p.name)).toContain('default');
      expect(presets.map((p) => p.name)).toContain('minimal');
      expect(presets.map((p) => p.name)).toContain('extended');
      expect(presets.map((p) => p.name)).toContain('development');
    });

    it('should get default preset as active', () => {
      expect(manager.getActivePreset()).toBe('default');
    });

    it('should get seeds from preset', () => {
      const seeds = manager.getPresetSeeds('default');

      expect(seeds.length).toBeGreaterThanOrEqual(2);
      expect(seeds.some((s) => s.url.includes('awesome-agent-skills'))).toBe(true);
      expect(seeds.some((s) => s.url.includes('awesome-openclaw-skills'))).toBe(true);
    });

    it('should throw error for unknown preset', () => {
      expect(() => manager.getPresetSeeds('nonexistent')).toThrow('Unknown preset');
    });

    it('should set active preset', async () => {
      await manager.setActivePreset('minimal');
      expect(manager.getActivePreset()).toBe('minimal');

      // Reload and verify persistence
      const newManager = new SeedManager(TEST_CONFIG_PATH);
      await newManager.load();
      expect(newManager.getActivePreset()).toBe('minimal');
    });
  });

  describe('Custom Seeds', () => {
    it('should add custom seed', async () => {
      await manager.addCustomSeed({
        name: 'My Custom Repo',
        url: 'https://github.com/user/custom-skills',
        type: 'repository',
        description: 'My custom skills',
        tags: ['custom'],
        enabled: true,
      });

      const customSeeds = manager.getCustomSeeds();
      expect(customSeeds).toHaveLength(1);
      expect(customSeeds[0]?.name).toBe('My Custom Repo');
    });

    it('should prevent duplicate seeds', async () => {
      await manager.addCustomSeed({
        name: 'Custom',
        url: 'https://github.com/user/repo',
        type: 'repository',
        enabled: true,
      });

      await expect(
        manager.addCustomSeed({
          name: 'Custom Duplicate',
          url: 'https://github.com/user/repo',
          type: 'repository',
          enabled: true,
        })
      ).rejects.toThrow('Seed already exists');
    });

    it('should remove custom seed', async () => {
      await manager.addCustomSeed({
        name: 'To Remove',
        url: 'https://github.com/user/to-remove',
        type: 'repository',
        enabled: true,
      });

      const removed = await manager.removeCustomSeed('https://github.com/user/to-remove');
      expect(removed).toBe(true);
      expect(manager.getCustomSeeds()).toHaveLength(0);
    });

    it('should return false when removing non-existent seed', async () => {
      const removed = await manager.removeCustomSeed('https://github.com/nonexistent');
      expect(removed).toBe(false);
    });
  });

  describe('Enabling/Disabling Seeds', () => {
    it('should disable a seed', async () => {
      const seedUrl = 'https://github.com/VoltAgent/awesome-agent-skills';
      await manager.disableSeed(seedUrl);

      const activeSeeds = manager.getActiveSeeds();
      expect(activeSeeds.some((s) => s.url === seedUrl)).toBe(false);
    });

    it('should enable a previously disabled seed', async () => {
      const seedUrl = 'https://github.com/VoltAgent/awesome-agent-skills';

      await manager.disableSeed(seedUrl);
      expect(manager.getActiveSeeds().some((s) => s.url === seedUrl)).toBe(false);

      await manager.enableSeed(seedUrl);
      expect(manager.getActiveSeeds().some((s) => s.url === seedUrl)).toBe(true);
    });
  });

  describe('Active Seeds', () => {
    it('should combine preset and custom seeds', async () => {
      await manager.addCustomSeed({
        name: 'Custom',
        url: 'https://github.com/custom/repo',
        type: 'repository',
        enabled: true,
      });

      const activeSeeds = manager.getActiveSeeds();

      // Should have preset seeds + custom seed
      expect(activeSeeds.length).toBeGreaterThanOrEqual(3);
      expect(activeSeeds.some((s) => s.url.includes('custom/repo'))).toBe(true);
    });

    it('should exclude disabled seeds', async () => {
      const seedUrl = 'https://github.com/VoltAgent/awesome-openclaw-skills';
      await manager.disableSeed(seedUrl);

      const activeSeeds = manager.getActiveSeeds();
      expect(activeSeeds.every((s) => s.url !== seedUrl)).toBe(true);
    });

    it('should convert to SkillSources format', () => {
      const sources = manager.toSkillSources();

      expect(sources.length).toBeGreaterThan(0);
      expect(sources[0]).toHaveProperty('type');
      expect(sources[0]).toHaveProperty('url');
    });
  });

  describe('Collections', () => {
    it('should create a collection from repos', () => {
      const collection = SeedManager.createCollection(
        'My Collection',
        [
          { url: 'https://github.com/a/b', name: 'Repo A' },
          { url: 'https://github.com/c/d' },
        ],
        'A custom collection'
      );

      expect(collection.name).toBe('My Collection');
      expect(collection.description).toBe('A custom collection');
      expect(collection.seeds).toHaveLength(2);
      expect(collection.seeds[0]?.name).toBe('Repo A');
      expect(collection.seeds[1]?.name).toBe('d'); // Derived from URL
    });

    it('should import seeds from collection', async () => {
      const collection = SeedManager.createCollection('Import Test', [
        { url: 'https://github.com/import/one', name: 'Import One' },
        { url: 'https://github.com/import/two', name: 'Import Two' },
      ]);

      const imported = await manager.importCollection(collection);
      expect(imported).toBe(2);
      expect(manager.getCustomSeeds()).toHaveLength(2);
    });

    it('should skip duplicates when importing', async () => {
      await manager.addCustomSeed({
        name: 'Existing',
        url: 'https://github.com/existing/repo',
        type: 'repository',
        enabled: true,
      });

      const collection = SeedManager.createCollection('Import Test', [
        { url: 'https://github.com/existing/repo', name: 'Existing' },
        { url: 'https://github.com/new/repo', name: 'New' },
      ]);

      const imported = await manager.importCollection(collection);
      expect(imported).toBe(1); // Only the new one
      expect(manager.getCustomSeeds()).toHaveLength(2);
    });

    it('should export current configuration as collection', async () => {
      await manager.addCustomSeed({
        name: 'Custom',
        url: 'https://github.com/custom/repo',
        type: 'repository',
        enabled: true,
      });

      const exported = manager.exportCollection('My Export');

      expect(exported.name).toBe('My Export');
      expect(exported.seeds.length).toBeGreaterThan(0);
    });
  });

  describe('Persistence', () => {
    it('should persist configuration to file', async () => {
      await manager.addCustomSeed({
        name: 'Persisted',
        url: 'https://github.com/persisted/repo',
        type: 'repository',
        enabled: true,
      });

      await manager.setActivePreset('extended');
      await manager.disableSeed('https://github.com/VoltAgent/awesome-agent-skills');

      // Create new manager and load
      const newManager = new SeedManager(TEST_CONFIG_PATH);
      await newManager.load();

      expect(newManager.getActivePreset()).toBe('extended');
      expect(newManager.getCustomSeeds()).toHaveLength(1);
      expect(
        newManager.getActiveSeeds().some((s) =>
          s.url.includes('awesome-agent-skills')
        )
      ).toBe(false);
    });

    it('should handle missing config file gracefully', async () => {
      const freshManager = new SeedManager('./nonexistent/path.json');
      await freshManager.load(); // Should not throw

      expect(freshManager.getActivePreset()).toBe('default');
    });
  });
});

describe('Schema Validation', () => {
  it('should validate seed entry schema', () => {
    const validEntry = {
      name: 'Test Seed',
      url: 'https://github.com/test/repo',
      type: 'repository',
      enabled: true,
    };

    const result = SeedEntrySchema.safeParse(validEntry);
    expect(result.success).toBe(true);
  });

  it('should reject invalid URLs', () => {
    const invalidEntry = {
      name: 'Invalid',
      url: 'not-a-url',
      type: 'repository',
      enabled: true,
    };

    const result = SeedEntrySchema.safeParse(invalidEntry);
    expect(result.success).toBe(false);
  });

  it('should reject invalid types', () => {
    const invalidEntry = {
      name: 'Invalid',
      url: 'https://example.com',
      type: 'invalid-type',
      enabled: true,
    };

    const result = SeedEntrySchema.safeParse(invalidEntry);
    expect(result.success).toBe(false);
  });

  it('should validate collection schema', () => {
    const collection = {
      name: 'Test Collection',
      version: '1.0.0',
      seeds: [
        {
          name: 'Seed',
          url: 'https://github.com/test/repo',
          type: 'repository',
          enabled: true,
        },
      ],
    };

    const result = SeedCollectionSchema.safeParse(collection);
    expect(result.success).toBe(true);
  });
});

describe('Preset Seeds', () => {
  it('should have valid default preset', () => {
    expect(PRESET_SEEDS.default).toBeDefined();
    expect(PRESET_SEEDS.default.seeds.length).toBeGreaterThan(0);
  });

  it('should have valid minimal preset', () => {
    expect(PRESET_SEEDS.minimal).toBeDefined();
    expect(PRESET_SEEDS.minimal.seeds.length).toBe(1);
  });

  it('should have valid extended preset', () => {
    expect(PRESET_SEEDS.extended).toBeDefined();
    expect(PRESET_SEEDS.extended.seeds.length).toBeGreaterThanOrEqual(3);
  });

  it('all presets should have valid URLs', () => {
    for (const [name, preset] of Object.entries(PRESET_SEEDS)) {
      for (const seed of preset.seeds) {
        expect(seed.url).toMatch(/^https:\/\/github\.com\//);
      }
    }
  });
});
