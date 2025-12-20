/**
 * skill-tree - A library of skills for coding agents
 * @packageDocumentation
 */

export const VERSION = "0.0.1";

// Placeholder export - skills will be added here
export interface Skill {
  name: string;
  description: string;
  execute: (...args: unknown[]) => Promise<unknown>;
}

// Skills will be exported from here as the library grows
