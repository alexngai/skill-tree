/**
 * Relationship detection between skills
 *
 * Detects relationships based on:
 * - Shared taxonomy categories
 * - Content similarity (keyword overlap)
 * - Explicit mentions in skill content
 * - Dependency patterns in content
 */

import Anthropic from '@anthropic-ai/sdk';
import { logger } from '../utils/logger.js';
import type {
  DatabaseAdapter,
  RawSkill,
  SkillRelationship,
  RelationshipType,
} from '../types/index.js';

export interface RelationshipDetectorConfig {
  apiKey?: string;
  model?: string;
  /** Minimum confidence for relationship detection (0-1) */
  minConfidence?: number;
  /** Whether to use AI for relationship reasoning */
  useAI?: boolean;
}

export interface DetectedRelationship {
  sourceSkillId: string;
  targetSkillId: string;
  type: RelationshipType;
  strength: number;
  reasoning: string;
}

export interface RelationshipDetectionResult {
  detected: number;
  skipped: number;
  errors: string[];
}

const RELATIONSHIP_PATTERNS: Record<RelationshipType, RegExp[]> = {
  depends_on: [
    /requires?\s+(?:the\s+)?(\w[\w-]*)/gi,
    /depends?\s+on\s+(\w[\w-]*)/gi,
    /prerequisite:?\s*(\w[\w-]*)/gi,
    /needs?\s+(\w[\w-]*)/gi,
    /built\s+on\s+(?:top\s+of\s+)?(\w[\w-]*)/gi,
  ],
  extends: [
    /extends?\s+(\w[\w-]*)/gi,
    /builds?\s+(?:on|upon)\s+(\w[\w-]*)/gi,
    /enhancement\s+(?:of|to)\s+(\w[\w-]*)/gi,
    /based\s+on\s+(\w[\w-]*)/gi,
    /fork\s+of\s+(\w[\w-]*)/gi,
  ],
  alternative: [
    /alternative\s+to\s+(\w[\w-]*)/gi,
    /replaces?\s+(\w[\w-]*)/gi,
    /instead\s+of\s+(\w[\w-]*)/gi,
    /similar\s+to\s+(\w[\w-]*)/gi,
    /like\s+(\w[\w-]*)\s+but/gi,
  ],
  related: [
    /works?\s+with\s+(\w[\w-]*)/gi,
    /integrates?\s+with\s+(\w[\w-]*)/gi,
    /compatible\s+with\s+(\w[\w-]*)/gi,
    /used\s+(?:with|alongside)\s+(\w[\w-]*)/gi,
    /complements?\s+(\w[\w-]*)/gi,
  ],
};

const AI_RELATIONSHIP_PROMPT = `Analyze the relationship between these two skills and determine if they are related.

## Skill 1: {{skill1_name}}
{{skill1_description}}

Content (first 500 chars):
{{skill1_content}}

## Skill 2: {{skill2_name}}
{{skill2_description}}

Content (first 500 chars):
{{skill2_content}}

## Instructions
Determine if these skills have a meaningful relationship. If they do, classify the relationship type.

Relationship types:
- depends_on: Skill 1 requires Skill 2 to function
- extends: Skill 1 builds upon or enhances Skill 2
- alternative: Skill 1 can be used instead of Skill 2
- related: Skills work well together or share common concepts

Respond with ONLY valid JSON (no markdown):
{
  "hasRelationship": true/false,
  "type": "depends_on" | "extends" | "alternative" | "related",
  "strength": 0.0-1.0,
  "reasoning": "Brief explanation of the relationship"
}

If no meaningful relationship exists, set hasRelationship to false.`;

export class RelationshipDetector {
  private client: Anthropic | null = null;

  constructor(
    private readonly db: DatabaseAdapter,
    private readonly config: RelationshipDetectorConfig = {}
  ) {
    if (config.useAI && config.apiKey) {
      this.client = new Anthropic({
        apiKey: config.apiKey,
      });
    }
  }

  /**
   * Detect relationships for all indexed skills
   */
  async detectAll(): Promise<RelationshipDetectionResult> {
    const result: RelationshipDetectionResult = {
      detected: 0,
      skipped: 0,
      errors: [],
    };

    // Get all indexed skills
    const skills = await this.db.listSkills({ status: ['indexed'] });
    logger.info(`Detecting relationships for ${skills.length} indexed skills`);

    if (skills.length < 2) {
      logger.warn('Not enough skills for relationship detection');
      return result;
    }

    // Create a skill map for quick lookup by slug and name
    const skillMap = new Map<string, RawSkill>();
    for (const skill of skills) {
      skillMap.set(skill.slug.toLowerCase(), skill);
      skillMap.set(skill.name.toLowerCase(), skill);
    }

    // Detect relationships for each skill
    for (const skill of skills) {
      try {
        const detected = await this.detectForSkill(skill, skills, skillMap);
        result.detected += detected;
      } catch (err) {
        result.errors.push(`${skill.name}: ${err}`);
        logger.error(`Failed to detect relationships for ${skill.name}: ${err}`);
      }
    }

    return result;
  }

  /**
   * Detect relationships for a single skill
   */
  async detectForSkill(
    skill: RawSkill,
    allSkills: RawSkill[],
    skillMap?: Map<string, RawSkill>
  ): Promise<number> {
    logger.debug(`Detecting relationships for: ${skill.name}`);

    // Build skill map if not provided
    if (!skillMap) {
      skillMap = new Map<string, RawSkill>();
      for (const s of allSkills) {
        skillMap.set(s.slug.toLowerCase(), s);
        skillMap.set(s.name.toLowerCase(), s);
      }
    }

    const detectedRelationships: DetectedRelationship[] = [];

    // 1. Pattern-based detection from content
    const patternRelationships = this.detectFromPatterns(skill, skillMap);
    detectedRelationships.push(...patternRelationships);

    // 2. Shared category detection
    const categoryRelationships = await this.detectFromCategories(skill, allSkills);
    detectedRelationships.push(...categoryRelationships);

    // 3. Keyword overlap detection
    const keywordRelationships = this.detectFromKeywords(skill, allSkills);
    detectedRelationships.push(...keywordRelationships);

    // Deduplicate and merge relationships
    const mergedRelationships = this.mergeRelationships(detectedRelationships);

    // Store relationships
    let stored = 0;
    for (const rel of mergedRelationships) {
      // Skip self-relationships
      if (rel.sourceSkillId === rel.targetSkillId) continue;

      // Check if relationship already exists
      const existing = await this.db.getSkillRelationships(rel.sourceSkillId);
      const alreadyExists = existing.some(
        (e) =>
          e.targetSkillId === rel.targetSkillId &&
          e.type === rel.type
      );

      if (!alreadyExists) {
        await this.db.addRelationship({
          sourceSkillId: rel.sourceSkillId,
          targetSkillId: rel.targetSkillId,
          type: rel.type,
          strength: rel.strength,
          reasoning: rel.reasoning,
          detectedAt: new Date(),
          detectedBy: 'ai',
        });
        stored++;
        logger.debug(`Added relationship: ${skill.slug} -> ${rel.targetSkillId} (${rel.type})`);
      }
    }

    return stored;
  }

  /**
   * Detect relationships from content patterns
   */
  private detectFromPatterns(
    skill: RawSkill,
    skillMap: Map<string, RawSkill>
  ): DetectedRelationship[] {
    const relationships: DetectedRelationship[] = [];
    const content = `${skill.description}\n${skill.content}`;

    for (const [type, patterns] of Object.entries(RELATIONSHIP_PATTERNS)) {
      for (const pattern of patterns) {
        // Reset regex state
        pattern.lastIndex = 0;

        let match;
        while ((match = pattern.exec(content)) !== null) {
          const targetName = match[1]?.toLowerCase();
          if (!targetName || targetName.length < 2) continue;

          // Try to find matching skill
          const targetSkill = skillMap.get(targetName);
          if (targetSkill && targetSkill.id !== skill.id) {
            relationships.push({
              sourceSkillId: skill.id,
              targetSkillId: targetSkill.id,
              type: type as RelationshipType,
              strength: 0.8,
              reasoning: `Pattern match: "${match[0].trim()}"`,
            });
          }
        }
      }
    }

    return relationships;
  }

  /**
   * Detect relationships based on shared taxonomy categories
   */
  private async detectFromCategories(
    skill: RawSkill,
    allSkills: RawSkill[]
  ): Promise<DetectedRelationship[]> {
    const relationships: DetectedRelationship[] = [];

    // Get skill's placements
    const placements = await this.db.getSkillPlacements(skill.id);
    if (placements.length === 0) return relationships;

    // Get skill IDs in same taxonomy nodes
    const relatedSkillIds = new Set<string>();
    for (const placement of placements) {
      const skillsInNode = await this.db.getSkillsInNode(placement.taxonomyNodeId);
      for (const s of skillsInNode) {
        if (s.id !== skill.id) {
          relatedSkillIds.add(s.id);
        }
      }
    }

    // Create "related" relationships for skills in same category
    for (const targetId of relatedSkillIds) {
      const targetSkill = allSkills.find((s) => s.id === targetId);
      if (targetSkill) {
        relationships.push({
          sourceSkillId: skill.id,
          targetSkillId: targetId,
          type: 'related',
          strength: 0.6,
          reasoning: 'Shared taxonomy category',
        });
      }
    }

    return relationships;
  }

  /**
   * Detect relationships based on keyword overlap
   */
  private detectFromKeywords(
    skill: RawSkill,
    allSkills: RawSkill[]
  ): DetectedRelationship[] {
    const relationships: DetectedRelationship[] = [];
    const minConfidence = this.config.minConfidence ?? 0.5;

    // Extract keywords from skill
    const skillKeywords = this.extractKeywords(skill);
    if (skillKeywords.size < 3) return relationships;

    // Compare with other skills
    for (const other of allSkills) {
      if (other.id === skill.id) continue;

      const otherKeywords = this.extractKeywords(other);
      if (otherKeywords.size < 3) continue;

      // Calculate Jaccard similarity
      const intersection = new Set([...skillKeywords].filter((k) => otherKeywords.has(k)));
      const union = new Set([...skillKeywords, ...otherKeywords]);
      const similarity = intersection.size / union.size;

      if (similarity >= minConfidence) {
        relationships.push({
          sourceSkillId: skill.id,
          targetSkillId: other.id,
          type: 'related',
          strength: similarity,
          reasoning: `Keyword similarity: ${Math.round(similarity * 100)}% overlap (${intersection.size} shared keywords)`,
        });
      }
    }

    return relationships;
  }

  /**
   * Extract keywords from skill content
   */
  private extractKeywords(skill: RawSkill): Set<string> {
    const text = `${skill.name} ${skill.description} ${skill.content}`.toLowerCase();

    // Remove common stop words and extract meaningful words
    const stopWords = new Set([
      'the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
      'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'could',
      'should', 'may', 'might', 'must', 'shall', 'can', 'need', 'dare',
      'to', 'of', 'in', 'for', 'on', 'with', 'at', 'by', 'from', 'as',
      'into', 'through', 'during', 'before', 'after', 'above', 'below',
      'between', 'under', 'again', 'further', 'then', 'once', 'here',
      'there', 'when', 'where', 'why', 'how', 'all', 'each', 'few',
      'more', 'most', 'other', 'some', 'such', 'no', 'nor', 'not',
      'only', 'own', 'same', 'so', 'than', 'too', 'very', 'just',
      'and', 'but', 'if', 'or', 'because', 'until', 'while', 'this',
      'that', 'these', 'those', 'it', 'its', 'you', 'your', 'we', 'our',
      'they', 'their', 'he', 'she', 'him', 'her', 'i', 'me', 'my',
    ]);

    const words = text.match(/\b[a-z][a-z0-9_-]{2,}\b/g) || [];
    const keywords = new Set<string>();

    for (const word of words) {
      if (!stopWords.has(word) && word.length > 2) {
        keywords.add(word);
      }
    }

    return keywords;
  }

  /**
   * Merge and deduplicate relationships
   */
  private mergeRelationships(
    relationships: DetectedRelationship[]
  ): DetectedRelationship[] {
    const merged = new Map<string, DetectedRelationship>();

    for (const rel of relationships) {
      const key = `${rel.sourceSkillId}:${rel.targetSkillId}:${rel.type}`;

      if (merged.has(key)) {
        const existing = merged.get(key)!;
        // Keep the one with higher strength
        if (rel.strength > existing.strength) {
          merged.set(key, rel);
        }
      } else {
        merged.set(key, rel);
      }
    }

    return Array.from(merged.values());
  }

  /**
   * Use AI to detect relationship between two skills (optional enhancement)
   */
  async detectWithAI(
    skill1: RawSkill,
    skill2: RawSkill
  ): Promise<DetectedRelationship | null> {
    if (!this.client || !this.config.useAI) {
      return null;
    }

    const prompt = AI_RELATIONSHIP_PROMPT
      .replace('{{skill1_name}}', skill1.name)
      .replace('{{skill1_description}}', skill1.description)
      .replace('{{skill1_content}}', skill1.content.substring(0, 500))
      .replace('{{skill2_name}}', skill2.name)
      .replace('{{skill2_description}}', skill2.description)
      .replace('{{skill2_content}}', skill2.content.substring(0, 500));

    try {
      const response = await this.client.messages.create({
        model: this.config.model || 'claude-sonnet-4-20250514',
        max_tokens: 256,
        messages: [{ role: 'user', content: prompt }],
      });

      const content = response.content[0];
      if (content?.type !== 'text') {
        return null;
      }

      const data = JSON.parse(content.text);

      if (!data.hasRelationship) {
        return null;
      }

      return {
        sourceSkillId: skill1.id,
        targetSkillId: skill2.id,
        type: data.type,
        strength: data.strength,
        reasoning: data.reasoning,
      };
    } catch (err) {
      logger.error(`AI relationship detection failed: ${err}`);
      return null;
    }
  }

  /**
   * Get all relationships for a skill with related skill info
   */
  async getRelationshipsWithSkills(
    skillId: string
  ): Promise<Array<SkillRelationship & { relatedSkill: RawSkill }>> {
    const relationships = await this.db.getSkillRelationships(skillId);
    const results: Array<SkillRelationship & { relatedSkill: RawSkill }> = [];

    for (const rel of relationships) {
      const relatedId = rel.sourceSkillId === skillId
        ? rel.targetSkillId
        : rel.sourceSkillId;

      const relatedSkill = await this.db.getSkill(relatedId);
      if (relatedSkill) {
        results.push({ ...rel, relatedSkill });
      }
    }

    return results;
  }

  /**
   * Clear all relationships for a skill
   */
  async clearRelationships(skillId: string): Promise<number> {
    const relationships = await this.db.getSkillRelationships(skillId);
    let removed = 0;

    for (const rel of relationships) {
      const success = await this.db.removeRelationship(rel.id);
      if (success) removed++;
    }

    return removed;
  }
}
