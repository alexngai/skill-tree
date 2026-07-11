/**
 * Materializer - Keeps agent-discoverable filesystem representations
 * in sync with the skill bank.
 *
 * Supports two modes:
 * - 'symlink': Creates symlinks from discovery paths into .skilltree/skills/
 * - 'copy': Copies skill directories to discovery paths
 *
 * Also auto-regenerates AGENTS.md on skill changes with marker-based sections.
 */

import * as fs from 'fs';
import * as path from 'path';
import type { StorageAdapter, MaterializationConfig } from '../types.js';
import type { AgentsGeneratorConfig } from '../agents/types.js';
import { assertSafeSkillId, assertWithinBase } from '../utils/skill-id.js';

const SKILLTREE_MARKER_START = '<!-- SKILLTREE_START -->';
const SKILLTREE_MARKER_END = '<!-- SKILLTREE_END -->';

export class Materializer {
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingRegen = false;
  private regenerating = false;
  private watcher: fs.FSWatcher | null = null;
  private watchDebounceTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private storage: StorageAdapter,
    private basePath: string,
    private config: MaterializationConfig
  ) {}

  private get mode(): 'symlink' | 'copy' {
    return this.config.mode ?? 'symlink';
  }

  private get skillsSourceDir(): string {
    return path.join(this.basePath, '.skilltree', 'skills');
  }

  /**
   * Initial materialization: create all symlinks/copies + generate AGENTS.md
   */
  async initialize(): Promise<void> {
    if (!this.config.enabled) return;

    // Ensure target directories exist
    for (const targetPath of this.config.symlinkPaths ?? []) {
      const resolved = this.resolvePath(targetPath);
      fs.mkdirSync(resolved, { recursive: true });
    }

    // Materialize all existing skills
    const skills = await this.storage.listSkills();
    for (const skill of skills) {
      await this.ensureMaterialized(skill.id);
    }

    // Clean up stale entries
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

    await this.ensureMaterialized(skillId);
    this.scheduleAgentsMdRegen();
  }

  /**
   * Called when a skill is deleted
   */
  async onSkillDeleted(skillId: string): Promise<void> {
    if (!this.config.enabled) return;

    await this.removeMaterialized(skillId);
    this.scheduleAgentsMdRegen();
  }

  // ===========================================================================
  // Symlink / Copy operations
  // ===========================================================================

  /**
   * Materialize a skill to all configured paths (symlink or copy)
   */
  private async ensureMaterialized(skillId: string): Promise<void> {
    assertSafeSkillId(skillId);
    const sourcePath = path.join(this.skillsSourceDir, skillId);
    assertWithinBase(this.skillsSourceDir, sourcePath);
    if (!fs.existsSync(sourcePath)) return;

    for (const targetBase of this.config.symlinkPaths ?? []) {
      const targetDir = this.resolvePath(targetBase);
      const targetPath = path.join(targetDir, skillId);
      assertWithinBase(targetDir, targetPath);

      if (this.mode === 'copy') {
        this.copyDir(sourcePath, targetPath);
      } else {
        this.ensureSymlink(sourcePath, targetPath);
      }
    }
  }

  /**
   * Remove a materialized skill from all configured paths
   */
  private async removeMaterialized(skillId: string): Promise<void> {
    const sourcePath = path.resolve(path.join(this.skillsSourceDir, skillId));

    for (const targetBase of this.config.symlinkPaths ?? []) {
      const targetPath = path.join(this.resolvePath(targetBase), skillId);
      if (!fs.existsSync(targetPath)) continue;

      if (this.mode === 'copy') {
        // Only remove if it has our marker file
        const markerPath = path.join(targetPath, '.skilltree-managed');
        if (fs.existsSync(markerPath)) {
          fs.rmSync(targetPath, { recursive: true, force: true });
        }
      } else {
        try {
          const linkTarget = fs.readlinkSync(targetPath);
          if (path.resolve(linkTarget) === sourcePath) {
            fs.unlinkSync(targetPath);
          }
        } catch {
          // Not a symlink — don't touch
        }
      }
    }
  }

  /**
   * Create or verify a symlink
   */
  private ensureSymlink(sourcePath: string, targetPath: string): void {
    if (fs.existsSync(targetPath)) {
      try {
        const existing = fs.readlinkSync(targetPath);
        if (path.resolve(existing) === path.resolve(sourcePath)) return;
        // Wrong target — remove and recreate
        fs.unlinkSync(targetPath);
      } catch {
        // Not a symlink (manual dir?) — skip to avoid clobbering
        return;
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

  /**
   * Copy a skill directory, adding a marker file so we know we manage it
   */
  private copyDir(sourcePath: string, targetPath: string): void {
    // Remove existing copy if managed by us
    if (fs.existsSync(targetPath)) {
      const markerPath = path.join(targetPath, '.skilltree-managed');
      if (fs.existsSync(markerPath)) {
        fs.rmSync(targetPath, { recursive: true, force: true });
      } else {
        // Not our directory — skip
        return;
      }
    }

    fs.cpSync(sourcePath, targetPath, { recursive: true });
    // Add marker so we know this copy is ours
    fs.writeFileSync(
      path.join(targetPath, '.skilltree-managed'),
      JSON.stringify({ source: sourcePath, copiedAt: new Date().toISOString() })
    );
  }

  // ===========================================================================
  // AGENTS.md generation
  // ===========================================================================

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

    // Guard against concurrent regeneration
    if (this.regenerating) {
      this.pendingRegen = true;
      return;
    }
    this.regenerating = true;

    try {
      await this._doRegenerateAgentsMd(agentsMdPath);
    } finally {
      this.regenerating = false;
      // If another change came in while we were regenerating, run again
      if (this.pendingRegen) {
        this.pendingRegen = false;
        await this.regenerateAgentsMd();
      }
    }
  }

  private async _doRegenerateAgentsMd(agentsMdPath: string): Promise<void> {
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

  // ===========================================================================
  // Cleanup
  // ===========================================================================

  /**
   * Remove stale entries (symlinks or copies) that point to non-existent skills
   */
  async cleanup(): Promise<void> {
    const skills = await this.storage.listSkills();
    const skillIds = new Set(skills.map((s) => s.id));

    for (const targetBase of this.config.symlinkPaths ?? []) {
      const resolved = this.resolvePath(targetBase);
      if (!fs.existsSync(resolved)) continue;

      const entries = fs.readdirSync(resolved);
      for (const entry of entries) {
        const entryPath = path.join(resolved, entry);
        if (skillIds.has(entry)) continue;

        if (this.mode === 'copy') {
          // Only remove copies we manage
          const markerPath = path.join(entryPath, '.skilltree-managed');
          if (fs.existsSync(markerPath)) {
            fs.rmSync(entryPath, { recursive: true, force: true });
          }
        } else {
          try {
            const linkTarget = fs.readlinkSync(entryPath);
            // Only clean up symlinks pointing into our .skilltree/skills/
            const resolvedTarget = path.resolve(linkTarget);
            if (resolvedTarget.startsWith(this.skillsSourceDir + path.sep) || resolvedTarget === this.skillsSourceDir) {
              fs.unlinkSync(entryPath);
            }
          } catch {
            // Not a symlink — skip
          }
        }
      }
    }
  }

  // ===========================================================================
  // File watcher
  // ===========================================================================

  /**
   * Start watching .skilltree/skills/ for external changes.
   * Re-materializes when files are added/changed/removed outside the SkillBank API.
   */
  watch(): void {
    if (this.watcher) return;
    if (!this.config.enabled) return;

    const watchDir = this.skillsSourceDir;
    if (!fs.existsSync(watchDir)) return;

    this.watcher = fs.watch(watchDir, { recursive: true }, (_eventType, filename) => {
      if (!filename) return;

      // Debounce watch events (fs.watch fires many events per change)
      if (this.watchDebounceTimer) {
        clearTimeout(this.watchDebounceTimer);
      }
      this.watchDebounceTimer = setTimeout(async () => {
        this.watchDebounceTimer = null;
        try {
          // Re-run full materialization (simpler than tracking individual changes)
          const skills = await this.storage.listSkills();
          for (const skill of skills) {
            await this.ensureMaterialized(skill.id);
          }
          await this.cleanup();
          if (this.config.agentsMdPath) {
            await this.regenerateAgentsMd();
          }
        } catch {
          // Watcher errors are non-fatal
        }
      }, this.config.debounceMs ?? 500);
    });
  }

  /**
   * Stop watching for file changes
   */
  unwatch(): void {
    if (this.watcher) {
      this.watcher.close();
      this.watcher = null;
    }
    if (this.watchDebounceTimer) {
      clearTimeout(this.watchDebounceTimer);
      this.watchDebounceTimer = null;
    }
  }

  // ===========================================================================
  // Lifecycle
  // ===========================================================================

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
   * Tear down: cancel pending timers and stop watcher
   */
  shutdown(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.pendingRegen = false;
    this.unwatch();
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
