/**
 * Base session adapter interface and utilities
 */

import type { SessionAdapter, Trajectory } from '../types.js';

/**
 * Abstract base class for session adapters
 */
export abstract class BaseSessionAdapter implements SessionAdapter {
  abstract name: string;
  abstract supportedExtensions: string[];

  abstract canHandle(input: string | Buffer): boolean;
  abstract parse(input: string | Buffer): Promise<Trajectory>;

  /**
   * Parse multiple sessions from a directory or concatenated file
   */
  async parseMany(input: string): Promise<Trajectory[]> {
    // Default implementation: try to parse as single trajectory
    // Subclasses can override for directory scanning, etc.
    const trajectory = await this.parse(input);
    return [trajectory];
  }

  /**
   * Generate a unique session ID if none provided
   */
  protected generateSessionId(): string {
    return `session_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
  }

  /**
   * Safely parse JSON with error handling
   */
  protected safeJsonParse<T>(input: string): T | null {
    try {
      return JSON.parse(input) as T;
    } catch {
      return null;
    }
  }
}

/**
 * Registry for session adapters
 */
export class AdapterRegistry {
  private adapters: Map<string, SessionAdapter> = new Map();

  register(adapter: SessionAdapter): void {
    this.adapters.set(adapter.name, adapter);
  }

  unregister(name: string): boolean {
    return this.adapters.delete(name);
  }

  get(name: string): SessionAdapter | undefined {
    return this.adapters.get(name);
  }

  /**
   * Find an adapter that can handle the given input
   */
  findAdapter(input: string | Buffer): SessionAdapter | undefined {
    for (const adapter of this.adapters.values()) {
      if (adapter.canHandle(input)) {
        return adapter;
      }
    }
    return undefined;
  }

  /**
   * Find adapter by file extension
   */
  findByExtension(extension: string): SessionAdapter | undefined {
    const ext = extension.startsWith('.') ? extension : `.${extension}`;
    for (const adapter of this.adapters.values()) {
      if (adapter.supportedExtensions.includes(ext)) {
        return adapter;
      }
    }
    return undefined;
  }

  listAdapters(): SessionAdapter[] {
    return Array.from(this.adapters.values());
  }
}

// Global adapter registry
export const adapterRegistry = new AdapterRegistry();
