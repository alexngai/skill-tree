/**
 * SkillGraphServer - Main orchestrator for skill loadouts
 *
 * Provides dual control: external orchestrators can set/manage loadouts,
 * while agents can request modifications (subject to approval settings).
 *
 * @packageDocumentation
 */

import type { Skill, StorageAdapter } from '../types.js';
import type {
  LoadoutCriteria,
  LoadoutState,
  LoadoutSource,
  LoadoutView,
  SkillSummary,
  GraphServerConfig,
  ServingEvent,
  ServingEventHandler,
  EvictionStrategy,
  CatalogRendererConfig,
} from './types.js';
import { CatalogRenderer } from './catalog-renderer.js';
import { LoadoutCompiler } from './loadout-compiler.js';
import { ProjectDetector } from './project-detector.js';
import { ViewRenderer, type ViewRendererConfig } from './view-renderer.js';
import { builtInProfiles } from './profiles/index.js';

/**
 * Default configuration for SkillGraphServer
 */
const DEFAULT_CONFIG: Required<Omit<GraphServerConfig, 'initialLoadout' | 'profiles' | 'defaultProfile' | 'catalogConfig'>> & {
  profiles: Record<string, LoadoutCriteria>;
} = {
  agentCanModify: true,
  agentCanSetLoadout: false,
  agentCanSwitchProfile: true,
  requireApproval: false,
  autoExpandOnUse: true,
  autoExpandRelated: true,
  maxExpanded: 5,
  evictionStrategy: 'lru',
  persistState: false,
  outputFormat: 'xml',
  includeTokenEstimates: false,
  enableCatalog: true,
  profiles: {},
};

/**
 * Main orchestrator for managing skill loadouts
 *
 * Supports:
 * - External orchestrator API for setting loadouts
 * - Agent API for requesting modifications (with optional approval)
 * - Expansion state management with eviction strategies
 * - Event emission for state changes
 */
export class SkillGraphServer {
  private config: Required<Omit<GraphServerConfig, 'initialLoadout' | 'defaultProfile' | 'catalogConfig'>> & {
    profiles: Record<string, LoadoutCriteria>;
    defaultProfile?: string;
    catalogConfig?: Partial<CatalogRendererConfig>;
  };
  private compiler: LoadoutCompiler;
  private projectDetector: ProjectDetector;
  private viewRenderer: ViewRenderer;
  private catalogRenderer: CatalogRenderer | null = null;
  private state: LoadoutState;
  private handlers: Set<ServingEventHandler> = new Set();
  private lruOrder: string[] = []; // Track LRU for eviction

  constructor(
    private storage: StorageAdapter,
    config?: GraphServerConfig,
  ) {
    // Merge built-in profiles with user profiles (user profiles override built-ins)
    this.config = {
      ...DEFAULT_CONFIG,
      ...config,
      profiles: { ...builtInProfiles, ...DEFAULT_CONFIG.profiles, ...config?.profiles },
    };

    this.compiler = new LoadoutCompiler(storage);
    this.projectDetector = new ProjectDetector();
    this.viewRenderer = new ViewRenderer({
      includeTokenEstimates: this.config.includeTokenEstimates,
    });

    // Initialize catalog renderer if enabled
    if (this.config.enableCatalog !== false) {
      this.catalogRenderer = new CatalogRenderer(storage, config?.catalogConfig);
    }

    // Initialize empty state
    this.state = {
      available: new Map(),
      expanded: new Set(),
      pending: new Set(),
      source: { type: 'manual' },
      updatedAt: new Date(),
    };
  }

  /**
   * Initialize the server, applying initial loadout if configured
   */
  async initialize(): Promise<void> {
    if (this.config.defaultProfile && this.config.profiles[this.config.defaultProfile]) {
      await this.setLoadoutFromProfile(this.config.defaultProfile);
    }
  }

  /**
   * Restore loadout state from persisted data
   */
  restoreState(state: LoadoutState): void {
    this.state = state;
  }

  // ===========================================================================
  // ORCHESTRATOR API - External control of loadout state
  // ===========================================================================

  /**
   * Set loadout from criteria (replaces current)
   */
  async setLoadout(criteria: LoadoutCriteria): Promise<LoadoutState> {
    const skills = await this.compiler.compile(criteria);
    return this.applyLoadout(skills, { type: 'criteria', criteria });
  }

  /**
   * Set loadout based on task description (semantic matching)
   */
  async setLoadoutForTask(taskDescription: string): Promise<LoadoutState> {
    const skills = await this.compiler.compileForTask(taskDescription);
    return this.applyLoadout(skills, { type: 'task', taskDescription });
  }

  /**
   * Set loadout based on detected project context
   */
  async setLoadoutForProject(projectPath: string): Promise<LoadoutState> {
    const context = await this.projectDetector.detectProjectContext(projectPath);
    const criteria = this.projectDetector.contextToCriteria(context);
    const skills = await this.compiler.compile(criteria);
    return this.applyLoadout(skills, { type: 'project', projectPath });
  }

  /**
   * Set loadout from a named profile
   */
  async setLoadoutFromProfile(profileName: string): Promise<LoadoutState> {
    const profile = this.config.profiles[profileName];
    if (!profile) {
      throw new Error(`Profile not found: ${profileName}`);
    }
    const skills = await this.compiler.compile(profile);
    return this.applyLoadout(skills, { type: 'profile', profileName });
  }

  /**
   * Add skills to current loadout (merge mode)
   */
  async addSkills(skillIds: string[]): Promise<void> {
    const skills = await Promise.all(
      skillIds.map((id) => this.storage.getSkill(id))
    );

    const validSkills = skills.filter((s): s is Skill => s !== null);

    for (const skill of validSkills) {
      this.state.available.set(skill.id, skill);
    }

    this.state.updatedAt = new Date();
    this.emit({ type: 'loadout:changed', state: this.state });
  }

  /**
   * Remove skills from current loadout
   */
  removeSkills(skillIds: string[]): void {
    for (const id of skillIds) {
      this.state.available.delete(id);
      this.state.expanded.delete(id);
      this.state.pending.delete(id);
      this.removeLru(id);
    }

    this.state.updatedAt = new Date();
    this.emit({ type: 'loadout:changed', state: this.state });
  }

  /**
   * Approve pending skill requests (adds to available)
   */
  async approvePending(skillIds: string[]): Promise<void> {
    const toApprove = skillIds.filter((id) => this.state.pending.has(id));
    if (toApprove.length === 0) return;

    const skills = await Promise.all(
      toApprove.map((id) => this.storage.getSkill(id))
    );

    for (const skill of skills) {
      if (skill) {
        this.state.available.set(skill.id, skill);
        this.state.pending.delete(skill.id);
      }
    }

    this.state.updatedAt = new Date();
    this.emit({ type: 'pending:approved', skillIds: toApprove });
    this.emit({ type: 'loadout:changed', state: this.state });
  }

  /**
   * Deny pending skill requests
   */
  denyPending(skillIds: string[]): void {
    const denied = skillIds.filter((id) => this.state.pending.has(id));
    if (denied.length === 0) return;

    for (const id of denied) {
      this.state.pending.delete(id);
    }

    this.state.updatedAt = new Date();
    this.emit({ type: 'pending:denied', skillIds: denied });
  }

  /**
   * Get current loadout state
   */
  getState(): LoadoutState {
    return this.state;
  }

  /**
   * Get available profile names
   */
  getProfiles(): string[] {
    return Object.keys(this.config.profiles);
  }

  /**
   * Add a profile at runtime
   */
  addProfile(name: string, criteria: LoadoutCriteria): void {
    this.config.profiles[name] = criteria;
  }

  // ===========================================================================
  // EXPANSION MANAGEMENT
  // ===========================================================================

  /**
   * Expand a skill (show full content)
   */
  expandSkill(skillId: string): boolean {
    // Must be in available
    if (!this.state.available.has(skillId)) {
      return false;
    }

    // Already expanded
    if (this.state.expanded.has(skillId)) {
      this.touchLru(skillId);
      return true;
    }

    // Check if we need to evict
    if (this.state.expanded.size >= this.config.maxExpanded) {
      this.evictSkill();
    }

    this.state.expanded.add(skillId);
    this.touchLru(skillId);
    this.state.updatedAt = new Date();
    this.emit({ type: 'skill:expanded', skillId });

    // Auto-expand related skills if configured
    if (this.config.autoExpandRelated) {
      this.expandRelated(skillId);
    }

    return true;
  }

  /**
   * Collapse a skill (hide full content)
   */
  collapseSkill(skillId: string): boolean {
    if (!this.state.expanded.has(skillId)) {
      return false;
    }

    this.state.expanded.delete(skillId);
    this.removeLru(skillId);
    this.state.updatedAt = new Date();
    this.emit({ type: 'skill:collapsed', skillId });
    return true;
  }

  /**
   * Record skill usage (for LRU tracking and auto-expansion)
   */
  recordUsage(skillId: string): void {
    if (!this.state.available.has(skillId)) return;

    this.touchLru(skillId);

    if (this.config.autoExpandOnUse && !this.state.expanded.has(skillId)) {
      this.expandSkill(skillId);
    }
  }

  // ===========================================================================
  // AGENT API - Methods for agent-side modifications
  // ===========================================================================

  /**
   * Agent requests to add skills
   * If requireApproval is true, adds to pending; otherwise directly adds
   */
  async agentRequestSkills(skillIds: string[]): Promise<{ added: string[]; pending: string[] }> {
    if (!this.config.agentCanModify) {
      return { added: [], pending: [] };
    }

    if (this.config.requireApproval) {
      // Add to pending for orchestrator approval
      const newPending: string[] = [];
      for (const id of skillIds) {
        if (!this.state.available.has(id) && !this.state.pending.has(id)) {
          this.state.pending.add(id);
          newPending.push(id);
        }
      }

      if (newPending.length > 0) {
        this.state.updatedAt = new Date();
        this.emit({ type: 'pending:added', skillIds: newPending });
      }

      return { added: [], pending: newPending };
    } else {
      // Direct add
      await this.addSkills(skillIds);
      return { added: skillIds, pending: [] };
    }
  }

  /**
   * Agent requests to remove skills
   */
  agentRemoveSkills(skillIds: string[]): { removed: string[] } {
    if (!this.config.agentCanModify) {
      return { removed: [] };
    }

    const toRemove = skillIds.filter((id) => this.state.available.has(id));
    this.removeSkills(toRemove);
    return { removed: toRemove };
  }

  /**
   * Agent requests to switch to a profile
   */
  async agentSwitchProfile(profileName: string): Promise<LoadoutState | null> {
    if (!this.config.agentCanSwitchProfile) {
      return null;
    }

    return this.setLoadoutFromProfile(profileName);
  }

  /**
   * Agent requests to set loadout (requires agentCanSetLoadout)
   */
  async agentSetLoadout(criteria: LoadoutCriteria): Promise<LoadoutState | null> {
    if (!this.config.agentCanSetLoadout) {
      return null;
    }

    return this.setLoadout(criteria);
  }

  /**
   * Agent searches for skills (searches all skills, not just loadout)
   * Returns skill summaries for display
   */
  async agentSearchSkills(query: string, limit: number = 5): Promise<SkillSummary[]> {
    // Get all active skills from storage
    const allSkills = await this.storage.listSkills({ status: ['active'] });

    // Simple text search (semantic matching would be used if available)
    const queryLower = query.toLowerCase();
    const matches = allSkills
      .filter(
        (skill) =>
          skill.name.toLowerCase().includes(queryLower) ||
          skill.description.toLowerCase().includes(queryLower) ||
          skill.instructions.toLowerCase().includes(queryLower) ||
          skill.tags.some((tag) => tag.toLowerCase().includes(queryLower))
      )
      .slice(0, limit);

    // Convert to summaries
    return matches.map((skill) => ({
      id: skill.id,
      name: skill.name,
      description: this.getSummary(skill),
      expanded: this.state.expanded.has(skill.id),
      tags: skill.tags,
    }));
  }

  /**
   * Agent expands a skill (returns the full skill if in loadout)
   */
  agentExpandSkill(skillId: string): Skill | null {
    const skill = this.state.available.get(skillId);
    if (!skill) {
      return null;
    }

    this.expandSkill(skillId);
    return skill;
  }

  /**
   * Agent collapses a skill
   */
  agentCollapseSkill(skillId: string): boolean {
    return this.collapseSkill(skillId);
  }

  /**
   * Agent lists current loadout (returns LoadoutView for display)
   */
  agentListLoadout(): LoadoutView {
    const summaries = this.viewRenderer.toSummaries(this.state);

    return {
      available: summaries,
      pending: Array.from(this.state.pending),
      profiles: this.getProfiles(),
    };
  }

  /**
   * Agent browses the skill catalog at a given path.
   * Returns rendered category view (subcategories or skill summaries at leaf).
   * Pass no path for the top-level overview.
   */
  async agentBrowseCatalog(path?: string[]): Promise<string> {
    if (!this.catalogRenderer) {
      return '<error>Catalog browsing is not enabled</error>';
    }

    if (!path || path.length === 0) {
      const result = await this.catalogRenderer.renderOverview();
      if (result) {
        this.emit({ type: 'catalog:browsed', path: [] });
      }
      return result;
    }

    const result = await this.catalogRenderer.renderCategory(path);
    this.emit({ type: 'catalog:browsed', path });
    return result;
  }

  /**
   * Agent adds a skill discovered via browsing directly to loadout and expands it.
   * Bridges browse → loadout: found it in catalog, now load it.
   */
  async agentAddFromCatalog(skillId: string): Promise<{ added: boolean; pending: boolean; expanded: boolean }> {
    if (!this.config.agentCanModify) {
      return { added: false, pending: false, expanded: false };
    }

    // Already in loadout — just expand it
    if (this.state.available.has(skillId)) {
      const expanded = this.expandSkill(skillId);
      return { added: false, pending: false, expanded };
    }

    // Request the skill via existing approval flow
    const result = await this.agentRequestSkills([skillId]);

    if (result.added.length > 0) {
      const expanded = this.expandSkill(skillId);
      this.emit({ type: 'catalog:added', skillId });
      return { added: true, pending: false, expanded };
    }

    if (result.pending.length > 0) {
      return { added: false, pending: true, expanded: false };
    }

    return { added: false, pending: false, expanded: false };
  }

  // ===========================================================================
  // RENDERING
  // ===========================================================================

  /**
   * Render current state as system prompt content.
   * Includes catalog overview when catalog is enabled.
   */
  async renderSystemPrompt(): Promise<string> {
    let prompt: string;
    if (this.config.outputFormat === 'markdown') {
      prompt = this.viewRenderer.renderMarkdown(this.state);
    } else {
      prompt = this.viewRenderer.renderXml(this.state);
    }

    if (this.catalogRenderer) {
      const overview = await this.catalogRenderer.renderOverview();
      if (overview) {
        prompt += '\n' + overview;
      }
    }

    return prompt;
  }

  /**
   * Estimate total tokens for current loadout
   */
  estimateTokens(): number {
    return this.viewRenderer.estimateTokens(this.state);
  }

  // ===========================================================================
  // EVENTS
  // ===========================================================================

  /**
   * Subscribe to serving events
   */
  on(handler: ServingEventHandler): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  /**
   * Emit an event to all handlers
   */
  private emit(event: ServingEvent): void {
    for (const handler of this.handlers) {
      handler(event);
    }
  }

  // ===========================================================================
  // PRIVATE HELPERS
  // ===========================================================================

  /**
   * Apply a new set of skills as the loadout
   */
  private applyLoadout(skills: Skill[], source: LoadoutSource): LoadoutState {
    // Clear current state
    this.state.available.clear();
    this.state.expanded.clear();
    this.state.pending.clear();
    this.lruOrder = [];

    // Add new skills
    for (const skill of skills) {
      this.state.available.set(skill.id, skill);
    }

    this.state.source = source;
    this.state.updatedAt = new Date();

    this.emit({ type: 'loadout:changed', state: this.state });
    return this.state;
  }

  /**
   * Evict a skill from expanded based on strategy
   */
  private evictSkill(): void {
    if (this.state.expanded.size === 0) return;

    let toEvict: string | undefined;

    switch (this.config.evictionStrategy) {
      case 'lru':
        // Remove least recently used
        toEvict = this.lruOrder.shift();
        break;

      case 'priority':
        // Remove lowest priority (based on serving metadata)
        let lowestPriority = Infinity;
        for (const id of this.state.expanded) {
          const skill = this.state.available.get(id);
          // Lower number = higher priority, so we want to evict highest number
          const priority = skill?.serving?.expansionGroup ? 1 : 0;
          if (priority < lowestPriority) {
            lowestPriority = priority;
            toEvict = id;
          }
        }
        break;

      case 'manual':
        // Don't auto-evict, just don't expand more
        return;
    }

    if (toEvict && this.state.expanded.has(toEvict)) {
      this.collapseSkill(toEvict);
    }
  }

  /**
   * Touch skill in LRU order (move to end)
   */
  private touchLru(skillId: string): void {
    this.removeLru(skillId);
    this.lruOrder.push(skillId);
  }

  /**
   * Remove skill from LRU tracking
   */
  private removeLru(skillId: string): void {
    const idx = this.lruOrder.indexOf(skillId);
    if (idx !== -1) {
      this.lruOrder.splice(idx, 1);
    }
  }

  /**
   * Get summary for a skill (short description)
   */
  private getSummary(skill: Skill): string {
    // Use explicit summary if available
    if (skill.serving?.summary) {
      return skill.serving.summary;
    }

    // Fall back to first sentence of description
    const firstSentence = skill.description.split(/[.!?]/)[0];
    if (firstSentence.length <= 150) {
      return firstSentence;
    }

    // Truncate if still too long
    return skill.description.substring(0, 147) + '...';
  }

  /**
   * Expand related skills (follows relationships)
   */
  private expandRelated(skillId: string): void {
    const skill = this.state.available.get(skillId);
    if (!skill?.relationships) return;

    for (const rel of skill.relationships) {
      if (rel.type === 'depends_on' || rel.type === 'related') {
        // Only expand if in available and not already expanded
        if (
          this.state.available.has(rel.targetSkillId) &&
          !this.state.expanded.has(rel.targetSkillId) &&
          this.state.expanded.size < this.config.maxExpanded
        ) {
          // Don't recurse, just one level of related
          this.state.expanded.add(rel.targetSkillId);
          this.touchLru(rel.targetSkillId);
          this.emit({ type: 'skill:expanded', skillId: rel.targetSkillId });
        }
      }
    }
  }
}
