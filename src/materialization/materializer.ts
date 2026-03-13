/**
 * Materializer - Keeps agent-discoverable filesystem representations
 * in sync with the skill bank.
 *
 * Creates symlinks from standard discovery paths (.claude/skills/, .agent/skills/)
 * into .skilltree/skills/, and auto-regenerates AGENTS.md on skill changes.
 */

import * as fs from 'fs';
import * as path from 'path';
import type { StorageAdapter, MaterializationConfig } from '../types.js';
import { writeAgentsMd } from '../agents/sync.js';
import type { AgentsGeneratorConfig } from '../agents/types.js';

const SKILLTREE_MARKER_START = '<!-- SKILLTREE_START -->';
const SKILLTREE_MARKER_END = '<!-- SKILLTREE_END -->';

export class Materializer {
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingRegen = false;

  constructor(
    private storage: StorageAdapter,
    private basePath: string,
    private config: MaterializationConfig
  ) {}

  /**
   * Initial materialization: create all symlinks + generate AGENTS.md
   */
  async initialize(): Promise<void> {
    if (!this.config.enabled) return;

    // Ensure symlink target directories exist
    for (const symlinkPath of this.config.symlinkPaths ?? []) {
      const resolved = this.resolvePath(symlinkPath);
      fs.mkdirSync(resolved, { recursive: true });
    }

    // Create symlinks for all existing skills
    const skills = await this.storage.listSkills();
    for (const skill of skills) {
      await this.ensureSymlinks(skill.id);
    }

    // Clean up stale symlinks
    await this.cleanup();

    // Generate AGENTS.md if configured
    if (this.config.agentsMdPath) {
      await this.regenerateAgentsMd();
    }
  }

  /**
   * Called when a skill is created or updated
   */
  async onSkillChanged(skillId: string): Promise<void> {
    if (!this.config.enabled) return;

    await this.ensureSymlinks(skillId);
    this.scheduleAgentsMdRegen();
  }

  /**
   * Called when a skill is deleted
   */
  async onSkillDeleted(skillId: string): Promise<void> {
    if (!this.config.enabled) return;

    await this.removeSymlinks(skillId);
    this.scheduleAgentsMdRegen();
  }

  /**
   * Create or verify symlinks for a skill in all configured paths
   */
  private async ensureSymlinks(skillId: string): Promise<void> {
    const sourcePath = path.join(this.basePath, '.skilltree', 'skills', skillId);

    // Source must exist (skill dir in .skilltree)
    if (!fs.existsSync(sourcePath)) return;

    for (const symlinkPath of this.config.symlinkPaths ?? []) {
      const targetDir = this.resolvePath(symlinkPath);
      const targetPath = path.join(targetDir, skillId);

      // Skip if symlink already points to correct source
      if (fs.existsSync(targetPath)) {
        try {
          const existing = fs.readlinkSync(targetPath);
          if (path.resolve(existing) === path.resolve(sourcePath)) continue;
          // Wrong target — remove and recreate
          fs.unlinkSync(targetPath);
        } catch {
          // Not a symlink (manual dir?) — skip to avoid clobbering
          continue;
        }
      }

      try {
        fs.symlinkSync(sourcePath, targetPath, 'dir');
      } catch (err) {
        // On Windows, try junction fallback
        if ((err as NodeJS.ErrnoException).code === 'EPERM') {
          try {
            fs.symlinkSync(sourcePath, targetPath, 'junction');
          } catch {
            // Can't create symlinks — skip silently
          }
        }
      }
    }
  }

  /**
   * Remove symlinks for a skill from all configured paths
   */
  private async removeSymlinks(skillId: string): Promise<void> {
    const sourcePath = path.resolve(
      path.join(this.basePath, '.skilltree', 'skills', skillId)
    );

    for (const symlinkPath of this.config.symlinkPaths ?? []) {
      const targetPath = path.join(this.resolvePath(symlinkPath), skillId);

      if (!fs.existsSync(targetPath)) continue;

      try {
        const linkTarget = fs.readlinkSync(targetPath);
        // Only remove if it's our symlink
        if (path.resolve(linkTarget) === sourcePath) {
          fs.unlinkSync(targetPath);
        }
      } catch {
        // Not a symlink — don't touch
      }
    }
  }

  /**
   * Schedule debounced AGENTS.md regeneration
   */
  private scheduleAgentsMdRegen(): void {
    if (!this.config.agentsMdPath) return;

    this.pendingRegen = true;

    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }

    const debounceMs = this.config.debounceMs ?? 500;
    this.debounceTimer = setTimeout(async () => {
      this.debounceTimer = null;
      if (this.pendingRegen) {
        this.pendingRegen = false;
        await this.regenerateAgentsMd();
      }
    }, debounceMs);
  }

  /**
   * Regenerate AGENTS.md with marker-based section replacement
   */
  async regenerateAgentsMd(): Promise<void> {
    const agentsMdPath = this.config.agentsMdPath;
    if (!agentsMdPath) return;

    const resolvedPath = this.resolvePath(agentsMdPath);
    const generatorConfig: AgentsGeneratorConfig = {
      format: this.config.agentsMdFormat ?? 'xml',
    };

    // Generate fresh skill content
    const { generateAgentsMd } = await import('../agents/sync.js');
    const skillContent = await generateAgentsMd(this.storage, generatorConfig);

    const markedContent =
      `${SKILLTREE_MARKER_START}\n${skillContent}\n${SKILLTREE_MARKER_END}`;

    // Check if file already exists with markers
    if (fs.existsSync(resolvedPath)) {
      const existing = fs.readFileSync(resolvedPath, 'utf-8');
      const startIdx = existing.indexOf(SKILLTREE_MARKER_START);
      const endIdx = existing.indexOf(SKILLTREE_MARKER_END);

      if (startIdx !== -1 && endIdx !== -1) {
        // Replace just our section
        const before = existing.slice(0, startIdx);
        const after = existing.slice(endIdx + SKILLTREE_MARKER_END.length);
        fs.writeFileSync(resolvedPath, before + markedContent + after);
        return;
      }

      // No markers — append our section
      fs.writeFileSync(resolvedPath, existing + '\n\n' + markedContent + '\n');
      return;
    }

    // New file — write with markers
    const dir = path.dirname(resolvedPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(resolvedPath, markedContent + '\n');
  }

  /**
   * Remove stale symlinks that point to non-existent skills
   */
  async cleanup(): Promise<void> {
    const skills = await this.storage.listSkills();
    const skillIds = new Set(skills.map((s) => s.id));

    for (const symlinkPath of this.config.symlinkPaths ?? []) {
      const resolved = this.resolvePath(symlinkPath);
      if (!fs.existsSync(resolved)) continue;

      const entries = fs.readdirSync(resolved);
      for (const entry of entries) {
        const entryPath = path.join(resolved, entry);
        try {
          const linkTarget = fs.readlinkSync(entryPath);
          // Only clean up symlinks that point into our .skilltree
          if (
            path.resolve(linkTarget).includes(
              path.join(this.basePath, '.skilltree', 'skills')
            ) &&
            !skillIds.has(entry)
          ) {
            fs.unlinkSync(entryPath);
          }
        } catch {
          // Not a symlink — skip
        }
      }
    }
  }

  /**
   * Flush any pending debounced operations (useful for testing)
   */
  async flush(): Promise<void> {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.pendingRegen) {
      this.pendingRegen = false;
      await this.regenerateAgentsMd();
    }
  }

  /**
   * Tear down: cancel pending timers
   */
  shutdown(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.pendingRegen = false;
  }

  /**
   * Resolve a path relative to basePath, handling ~ expansion
   */
  private resolvePath(p: string): string {
    if (p.startsWith('~')) {
      return path.join(process.env.HOME || process.env.USERPROFILE || '', p.slice(1));
    }
    if (path.isAbsolute(p)) return p;
    return path.resolve(this.basePath, p);
  }
}
