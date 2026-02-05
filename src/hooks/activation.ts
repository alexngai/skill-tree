/**
 * Activation Manager for auto-triggering skill extraction
 */

import { randomUUID } from 'crypto';
import type { Trajectory, Turn } from '../types.js';
import type {
  ActivationConfig,
  ActivationState,
  ActivationTrigger,
  SessionHookContext,
  SessionConfig,
} from './types.js';
import { DEFAULT_ACTIVATION_CONFIG } from './types.js';
import { HookRegistry } from './registry.js';

/**
 * Result of an activation check
 */
export interface ActivationCheckResult {
  /** Whether to activate extraction */
  shouldActivate: boolean;
  /** Trigger type that caused activation */
  trigger?: ActivationTrigger;
  /** Reason for the decision */
  reason: string;
  /** Confidence score (0-1) */
  confidence: number;
  /** Matched patterns (if pattern-match trigger) */
  matchedPatterns?: string[];
}

/**
 * Callback for when extraction is activated
 */
export type ActivationCallback = (
  trajectory: Trajectory,
  trigger: ActivationTrigger
) => Promise<void>;

/**
 * Manages activation triggers for automatic skill extraction
 */
export class ActivationManager {
  private config: ActivationConfig;
  private state: ActivationState;
  private callbacks: ActivationCallback[] = [];
  private hookRegistry: HookRegistry;

  constructor(
    config: Partial<ActivationConfig> = {},
    hookRegistry?: HookRegistry
  ) {
    this.config = { ...DEFAULT_ACTIVATION_CONFIG, ...config };
    this.state = {
      sessionActivations: 0,
      pendingExtractions: [],
    };
    this.hookRegistry = hookRegistry || new HookRegistry();
    this.setupHooks();
  }

  /**
   * Update configuration
   */
  setConfig(config: Partial<ActivationConfig>): void {
    this.config = { ...this.config, ...config };
  }

  /**
   * Get current configuration
   */
  getConfig(): ActivationConfig {
    return { ...this.config };
  }

  /**
   * Register an activation callback
   */
  onActivate(callback: ActivationCallback): () => void {
    this.callbacks.push(callback);
    return () => {
      const index = this.callbacks.indexOf(callback);
      if (index !== -1) {
        this.callbacks.splice(index, 1);
      }
    };
  }

  /**
   * Start a new session
   * @param config Session configuration with agent ID, or just a session ID for backward compatibility
   */
  startSession(config?: string | SessionConfig): string {
    // Handle backward compatibility - string is just sessionId
    const sessionConfig: SessionConfig =
      typeof config === 'string'
        ? { sessionId: config, agentId: 'unknown' }
        : config ?? { agentId: 'unknown' };

    const id = sessionConfig.sessionId || randomUUID();
    this.state.currentSessionId = id;
    this.state.currentAgentId = sessionConfig.agentId;
    this.state.agentMetadata = {
      ...sessionConfig.agentMetadata,
      agentName: sessionConfig.agentName,
    };
    this.state.sessionActivations = 0;
    this.state.pendingExtractions = [];

    this.hookRegistry.execute('session:start', {
      event: 'session:start',
      sessionId: id,
      metadata: {
        agentId: sessionConfig.agentId,
        agentName: sessionConfig.agentName,
        ...sessionConfig.agentMetadata,
      },
    } as Omit<SessionHookContext, 'invocationId' | 'timestamp'>);

    return id;
  }

  /**
   * Get current agent ID
   */
  getCurrentAgentId(): string | undefined {
    return this.state.currentAgentId;
  }

  /**
   * Get current agent metadata
   */
  getAgentMetadata(): Record<string, unknown> | undefined {
    return this.state.agentMetadata;
  }

  /**
   * End the current session
   */
  async endSession(trajectory?: Trajectory): Promise<ActivationCheckResult> {
    const sessionId = this.state.currentSessionId;
    if (!sessionId) {
      return {
        shouldActivate: false,
        reason: 'No active session',
        confidence: 0,
      };
    }

    // Trigger session:end hook
    await this.hookRegistry.execute('session:end', {
      event: 'session:end',
      sessionId,
      trajectory,
    } as SessionHookContext);

    // Check for auto-extraction
    let result: ActivationCheckResult = {
      shouldActivate: false,
      reason: 'Auto-extraction disabled',
      confidence: 0,
    };

    if (this.config.autoExtractOnSessionEnd && trajectory) {
      result = this.checkActivation(trajectory, 'session-end');

      if (result.shouldActivate) {
        await this.activate(trajectory, 'session-end');
      }
    }

    // Clear session state
    this.state.currentSessionId = undefined;

    return result;
  }

  /**
   * Process a message in the current session
   */
  async processMessage(
    role: 'user' | 'assistant',
    content: string,
    trajectory?: Trajectory
  ): Promise<ActivationCheckResult> {
    // Trigger message hook
    await this.hookRegistry.execute('session:message', {
      event: 'session:message',
      sessionId: this.state.currentSessionId || 'unknown',
      message: { role, content },
    } as SessionHookContext);

    // Check for pattern-based activation
    if (role === 'assistant' && trajectory) {
      const result = this.checkPatternMatch(content, trajectory);
      if (result.shouldActivate) {
        await this.activate(trajectory, 'pattern-match');
        return result;
      }
    }

    return {
      shouldActivate: false,
      reason: 'No activation trigger detected',
      confidence: 0,
    };
  }

  /**
   * Manually trigger extraction
   */
  async manualActivate(trajectory: Trajectory): Promise<void> {
    await this.activate(trajectory, 'manual');
  }

  /**
   * Check if extraction should be activated
   */
  checkActivation(
    trajectory: Trajectory,
    trigger: ActivationTrigger
  ): ActivationCheckResult {
    // Check cooldown
    if (this.state.lastActivation) {
      const elapsed = Date.now() - this.state.lastActivation.getTime();
      if (elapsed < this.config.activationCooldown) {
        return {
          shouldActivate: false,
          reason: `Cooldown active (${Math.ceil((this.config.activationCooldown - elapsed) / 1000)}s remaining)`,
          confidence: 0,
        };
      }
    }

    // Check session limit
    if (this.state.sessionActivations >= this.config.maxExtractionsPerSession) {
      return {
        shouldActivate: false,
        reason: `Session limit reached (${this.config.maxExtractionsPerSession} extractions)`,
        confidence: 0,
      };
    }

    // Check minimum session length
    if (trajectory.turns.length < this.config.minSessionLength) {
      return {
        shouldActivate: false,
        reason: `Session too short (${trajectory.turns.length} < ${this.config.minSessionLength} turns)`,
        confidence: 0,
      };
    }

    // Calculate confidence based on trajectory quality
    const confidence = this.calculateConfidence(trajectory);
    if (confidence < this.config.minConfidence) {
      return {
        shouldActivate: false,
        reason: `Confidence too low (${(confidence * 100).toFixed(1)}% < ${(this.config.minConfidence * 100).toFixed(1)}%)`,
        confidence,
      };
    }

    return {
      shouldActivate: true,
      trigger,
      reason: 'Activation criteria met',
      confidence,
    };
  }

  /**
   * Check for pattern matches in content
   */
  private checkPatternMatch(
    content: string,
    trajectory: Trajectory
  ): ActivationCheckResult {
    const lowerContent = content.toLowerCase();
    const matchedPatterns = this.config.triggerPatterns.filter((pattern) =>
      lowerContent.includes(pattern.toLowerCase())
    );

    if (matchedPatterns.length === 0) {
      return {
        shouldActivate: false,
        reason: 'No trigger patterns matched',
        confidence: 0,
      };
    }

    // Still need to pass other checks
    const baseCheck = this.checkActivation(trajectory, 'pattern-match');
    if (!baseCheck.shouldActivate) {
      return baseCheck;
    }

    return {
      shouldActivate: true,
      trigger: 'pattern-match',
      reason: `Matched patterns: ${matchedPatterns.join(', ')}`,
      confidence: baseCheck.confidence,
      matchedPatterns,
    };
  }

  /**
   * Calculate confidence score for a trajectory
   */
  private calculateConfidence(trajectory: Trajectory): number {
    let score = 0;
    const maxScore = 5;

    // Has problem-solution structure
    const hasUserTurn = trajectory.turns.some((t) => t.role === 'user');
    const hasAssistantTurn = trajectory.turns.some((t) => t.role === 'assistant');
    if (hasUserTurn && hasAssistantTurn) score += 1;

    // Has tool usage (indicates actual work done)
    const hasToolCalls = trajectory.turns.some((t) => t.toolCalls && t.toolCalls.length > 0);
    if (hasToolCalls) score += 1;

    // Has successful tool results
    const hasSuccessfulResults = trajectory.turns.some(
      (t) => t.toolResults && t.toolResults.some((r) => r.success)
    );
    if (hasSuccessfulResults) score += 1;

    // Has outcome with success
    if (trajectory.outcome?.success) score += 1;

    // Has file modifications (indicates tangible changes)
    if (trajectory.outcome?.filesModified && trajectory.outcome.filesModified.length > 0) {
      score += 1;
    }

    return score / maxScore;
  }

  /**
   * Perform the activation
   */
  private async activate(
    trajectory: Trajectory,
    trigger: ActivationTrigger
  ): Promise<void> {
    // Update state
    this.state.lastActivation = new Date();
    this.state.sessionActivations++;

    // Call all registered callbacks
    for (const callback of this.callbacks) {
      try {
        await callback(trajectory, trigger);
      } catch (error) {
        console.error('Activation callback error:', error);
      }
    }
  }

  /**
   * Setup internal hooks
   */
  private setupHooks(): void {
    // Could register default hooks here for logging, etc.
  }

  /**
   * Get current state
   */
  getState(): ActivationState {
    return { ...this.state };
  }

  /**
   * Reset state
   */
  reset(): void {
    this.state = {
      sessionActivations: 0,
      pendingExtractions: [],
    };
  }
}

/**
 * Create an activation manager with configuration
 */
export function createActivationManager(
  config?: Partial<ActivationConfig>,
  hookRegistry?: HookRegistry
): ActivationManager {
  return new ActivationManager(config, hookRegistry);
}
