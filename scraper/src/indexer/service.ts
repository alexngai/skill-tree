/**
 * Main indexer service - coordinates classification and taxonomy
 */

import { SkillClassifier } from './classifier.js';
import { TaxonomyManager } from './taxonomy.js';
import { logger } from '../utils/logger.js';
import type {
  DatabaseAdapter,
  RawSkill,
  ClassificationResult,
  SkillPlacement,
  SkillRelationship,
} from '../types/index.js';

export interface IndexerConfig {
  anthropicApiKey: string;
  claudeModel: string;
  batchSize: number;
  concurrency: number;
  minConfidence: number;
}

export interface IndexResult {
  indexed: number;
  failed: number;
  skipped: number;
  newCategories: number;
  errors: string[];
}

export class IndexerService {
  private classifier: SkillClassifier;
  private taxonomy: TaxonomyManager;

  constructor(
    private readonly db: DatabaseAdapter,
    private readonly config: IndexerConfig
  ) {
    this.classifier = new SkillClassifier({
      apiKey: config.anthropicApiKey,
      model: config.claudeModel,
    });
    this.taxonomy = new TaxonomyManager(db);
  }

  /**
   * Index all unclassified skills
   */
  async indexAll(): Promise<IndexResult> {
    const result: IndexResult = {
      indexed: 0,
      failed: 0,
      skipped: 0,
      newCategories: 0,
      errors: [],
    };

    // Get unindexed skills
    const skills = await this.db.listSkills({ status: ['raw'] });
    logger.info(`Found ${skills.length} skills to index`);

    if (skills.length === 0) {
      return result;
    }

    // Process in batches
    for (let i = 0; i < skills.length; i += this.config.batchSize) {
      const batch = skills.slice(i, i + this.config.batchSize);
      logger.info(`Processing batch ${Math.floor(i / this.config.batchSize) + 1}/${Math.ceil(skills.length / this.config.batchSize)}`);

      for (const skill of batch) {
        try {
          const indexed = await this.indexSkill(skill);
          if (indexed) {
            result.indexed++;
          } else {
            result.skipped++;
          }
        } catch (err) {
          result.failed++;
          result.errors.push(`${skill.name}: ${err}`);
          logger.error(`Failed to index ${skill.name}: ${err}`);
        }
      }
    }

    return result;
  }

  /**
   * Index a single skill
   */
  async indexSkill(skill: RawSkill): Promise<boolean> {
    logger.info(`Indexing: ${skill.name}`);

    try {
      // Get current taxonomy
      const tree = await this.taxonomy.getTree();

      // Classify the skill
      const classification = await this.classifier.classify(skill, tree);

      // Check confidence threshold
      if (classification.confidence < this.config.minConfidence) {
        logger.warn(
          `Low confidence (${classification.confidence}) for ${skill.name}, skipping`
        );
        return false;
      }

      // Apply suggested new categories
      if (classification.suggestedNewCategories) {
        await this.taxonomy.applySuggestions(classification.suggestedNewCategories);
      }

      // Clear existing placements
      await this.db.clearSkillPlacements(skill.id);

      // Create primary placement
      const primaryNode = await this.taxonomy.ensurePath(classification.primaryPath, {
        createdBy: 'ai',
        reasoning: classification.reasoning,
      });

      await this.db.placeSkill({
        skillId: skill.id,
        taxonomyNodeId: primaryNode.id,
        isPrimary: true,
        confidence: classification.confidence,
        reasoning: classification.reasoning,
        placedAt: new Date(),
        placedBy: 'ai',
      });

      await this.taxonomy.incrementSkillCount(primaryNode.id);

      // Create secondary placements
      if (classification.secondaryPaths) {
        for (const secondaryPath of classification.secondaryPaths) {
          const secondaryNode = await this.taxonomy.ensurePath(secondaryPath, {
            createdBy: 'ai',
          });

          await this.db.placeSkill({
            skillId: skill.id,
            taxonomyNodeId: secondaryNode.id,
            isPrimary: false,
            confidence: classification.confidence * 0.8, // Lower confidence for secondary
            reasoning: `Secondary placement: ${classification.reasoning}`,
            placedAt: new Date(),
            placedBy: 'ai',
          });

          await this.taxonomy.incrementSkillCount(secondaryNode.id);
        }
      }

      // Store relationships
      if (classification.relationships) {
        for (const rel of classification.relationships) {
          const targetSkill = await this.db.getSkillBySlug(rel.skillSlug);
          if (targetSkill) {
            await this.db.addRelationship({
              sourceSkillId: skill.id,
              targetSkillId: targetSkill.id,
              type: rel.type,
              strength: 0.8, // Default strength
              reasoning: rel.reasoning,
              detectedAt: new Date(),
              detectedBy: 'ai',
            });
          }
        }
      }

      // Update skill status
      await this.db.updateSkill(skill.id, {
        status: 'indexed',
        indexedAt: new Date(),
        primaryPath: classification.primaryPath,
        secondaryPaths: classification.secondaryPaths,
        confidence: classification.confidence,
        classificationReasoning: classification.reasoning,
        tags: classification.suggestedTags,
      });

      logger.success(`Indexed: ${skill.name} -> ${classification.primaryPath.join('/')}`);
      return true;
    } catch (err) {
      // Mark as failed
      await this.db.updateSkill(skill.id, {
        status: 'failed',
        indexingError: String(err),
      });
      throw err;
    }
  }

  /**
   * Re-index a specific skill
   */
  async reindexSkill(skillId: string): Promise<boolean> {
    const skill = await this.db.getSkill(skillId);
    if (!skill) {
      throw new Error(`Skill not found: ${skillId}`);
    }

    // Reset status to raw
    await this.db.updateSkill(skillId, {
      status: 'raw',
      indexedAt: undefined,
      indexingError: undefined,
    });

    return this.indexSkill(skill);
  }

  /**
   * Get taxonomy manager for tree operations
   */
  getTaxonomyManager(): TaxonomyManager {
    return this.taxonomy;
  }
}
