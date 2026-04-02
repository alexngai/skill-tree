/**
 * Shared XML utilities for the serving layer
 * @packageDocumentation
 */

import type { Skill } from '../types.js';

/**
 * Escape special XML characters
 */
export function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Get a short summary for a skill, respecting serving metadata.
 * Checks serving.summary first, then extracts the first sentence,
 * then truncates as a last resort.
 */
export function getSkillSummary(skill: Skill, maxLength: number = 150): string {
  if (skill.serving?.summary) {
    return skill.serving.summary;
  }

  const firstSentence = skill.description.split(/[.!?]/)[0];
  if (firstSentence.length <= maxLength) {
    return firstSentence;
  }

  return skill.description.substring(0, maxLength - 3) + '...';
}
