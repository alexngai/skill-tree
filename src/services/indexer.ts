/**
 * Indexer Service - Wraps the skill indexer functionality for use with SkillBank
 *
 * This service provides a bridge between the skill indexer (scraper/) and the
 * main skill-tree SkillBank. It can work in two modes:
 *
 * 1. Standalone mode: Direct database operations (default)
 * 2. Integrated mode: Uses SkillBank as the storage backend
 */

import * as path from "path";
import * as fs from "fs";
import type {
  Skill,
  SkillRelationship,
  SkillTaxonomy,
  StorageAdapter,
} from "../types.js";
import type { SkillBank } from "../skill-bank.js";
import { loadConfig, SkillTreeConfig } from "../config/index.js";
import { convertIndexerSkill, type IndexerSkill } from "../import/converter.js";

/**
 * Extended storage interface for indexer-specific operations (e.g., SQLite)
 */
interface IndexerStorage extends StorageAdapter {
  addRelationship(
    sourceId: string,
    targetId: string,
    type: string,
    confidence: number,
    reasoning?: string,
  ): Promise<void>;
  getTaxonomyTree(rootPath?: string[]): Promise<unknown[]>;
  getRelationships?(skillId: string): Promise<unknown[]>;
}

function hasIndexerSupport(storage: StorageAdapter): storage is IndexerStorage {
  const s = storage as unknown as Record<string, unknown>;
  return (
    typeof s.addRelationship === "function" &&
    typeof s.getTaxonomyTree === "function"
  );
}

/**
 * Skill source for scraping
 */
export interface SkillSource {
  type: "awesome-list" | "repository";
  url: string;
}

/**
 * Indexer configuration (service-level)
 */
export interface IndexerServiceConfig {
  /** GitHub API token */
  githubToken?: string;
  /** Anthropic API key for classification */
  anthropicApiKey?: string;
  /** Claude model to use */
  claudeModel?: string;
  /** Database path for standalone mode */
  databasePath?: string;
  /** Batch size for processing */
  batchSize?: number;
  /** Concurrency limit */
  concurrency?: number;
  /** Minimum confidence for classification */
  minConfidence?: number;
  /** Cache directory */
  cacheDir?: string;
  /** Cache TTL in seconds */
  cacheTtlSeconds?: number;
  /** Pre-loaded scraper module. When provided, skips filesystem-based module discovery entirely. */
  scraperModules?: any;
}

/**
 * Scrape result
 */
export interface ScrapeResult {
  discovered: number;
  scraped: number;
  skipped: number;
  failed: number;
  unchanged: number;
  errors: string[];
}

/**
 * Index result
 */
export interface IndexResult {
  indexed: number;
  skipped: number;
  failed: number;
  errors: string[];
}

/**
 * Relationship detection result
 */
export interface RelationshipResult {
  detected: number;
  skipped: number;
  errors: string[];
}

/**
 * Taxonomy node for tree display
 */
export interface TaxonomyNode {
  id: string;
  name: string;
  path: string[];
  skillCount: number;
  children: TaxonomyNode[];
}

/**
 * Database statistics
 */
export interface IndexerStats {
  totalSkills: number;
  indexedSkills: number;
  rawSkills: number;
  failedSkills: number;
  taxonomyNodes: number;
  relationships: number;
  sources: number;
}

/**
 * IndexerService - Manages skill discovery, classification, and relationship detection
 */
export class IndexerService {
  private serviceConfig: IndexerServiceConfig;
  private globalConfig: SkillTreeConfig;
  private skillBank?: SkillBank;
  private initialized = false;

  // Dynamic imports for scraper modules (lazy loaded)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private scraperModule?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private indexerModule?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private databaseModule?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private db?: any;

  constructor(config: IndexerServiceConfig = {}, skillBank?: SkillBank) {
    // Load global config
    this.globalConfig = loadConfig();

    // Merge service config with global config
    this.serviceConfig = {
      githubToken: config.githubToken || this.globalConfig.indexer.github_token,
      anthropicApiKey:
        config.anthropicApiKey || this.globalConfig.indexer.anthropic_key,
      batchSize: config.batchSize || this.globalConfig.indexer.batch_size,
      minConfidence:
        config.minConfidence || this.globalConfig.indexer.min_confidence,
      concurrency: config.concurrency || 3,
      cacheTtlSeconds: config.cacheTtlSeconds || 3600,
      databasePath: config.databasePath,
      cacheDir: config.cacheDir,
      claudeModel: config.claudeModel,
      scraperModules: config.scraperModules,
    };
    this.skillBank = skillBank;
  }

  /**
   * Get effective configuration
   */
  getConfig(): IndexerServiceConfig {
    return { ...this.serviceConfig };
  }

  /**
   * Initialize the service (lazy load scraper modules)
   */
  async initialize(): Promise<void> {
    if (this.initialized) return;

    try {
      // If pre-loaded modules were provided (e.g. from `skill-tree-indexer` package),
      // use them directly. The barrel exports classes (ScraperService, SkillClassifier,
      // createDatabase) which differ from the sub-module factory functions the filesystem
      // discovery path expects. We adapt via createScraper/createIndexer wrappers so the
      // rest of the class works unchanged.
      if (this.serviceConfig.scraperModules) {
        const mod = this.serviceConfig.scraperModules;

        // Initialize database first — needed by ScraperService constructor
        this.databaseModule = mod;
        if (mod.createDatabase) {
          const dbPath =
            this.serviceConfig.databasePath ||
            path.join(process.cwd(), "scraper/data/skills.db");
          const dbDir = path.dirname(dbPath);
          if (!fs.existsSync(dbDir)) fs.mkdirSync(dbDir, { recursive: true });
          this.db = mod.createDatabase({ type: "sqlite", path: dbPath });
          // SQLiteAdapter requires connect() + migrate() before use
          if (this.db.connect) await this.db.connect();
          if (this.db.migrate) await this.db.migrate();
        }

        const localDb = this.db;

        // Bridge ScraperService → createScraper factory.
        // ScraperService(db, config) has .scrape(source, opts) which handles both
        // awesome-list and repository types internally. We wrap it to match the
        // expected factory interface: createScraper(config) → { scrapeAwesomeList, scrapeRepository }
        if (mod.ScraperService) {
          this.scraperModule = {
            createScraper: (config: Record<string, unknown>) => {
              // ScraperConfig requires specific fields with defaults
              const scraperConfig = {
                githubToken: (config.githubToken as string) || "",
                cacheEnabled: true,
                cacheDir:
                  (config.cacheDir as string) ||
                  path.join(process.cwd(), ".cache/scraper"),
                cacheTtlSeconds: (config.cacheTtlSeconds as number) || 3600,
                requestDelayMs: 100,
                maxRetries: 3,
              };
              const svc = new mod.ScraperService(localDb, scraperConfig);
              let initialized = false;
              const ensureInit = async () => {
                if (!initialized) {
                  await svc.init();
                  initialized = true;
                }
              };
              return {
                scrapeAwesomeList: async (
                  url: string,
                  opts?: { force?: boolean },
                ) => {
                  await ensureInit();
                  await svc.scrape({ type: "awesome-list", url }, opts);
                  return (await localDb.listSkills()) || [];
                },
                scrapeRepository: async (
                  url: string,
                  opts?: { force?: boolean },
                ) => {
                  await ensureInit();
                  await svc.scrape({ type: "repository", url }, opts);
                  return (await localDb.listSkills()) || [];
                },
              };
            },
          };
        }

        // Bridge SkillClassifier → createIndexer factory.
        // SkillClassifier(config) has .classify(skill, taxonomyTree).
        // The caller expects: createIndexer(config) → { classifySkill(skill) }
        if (mod.SkillClassifier) {
          this.indexerModule = {
            createIndexer: (config: Record<string, unknown>) => {
              const classifier = new mod.SkillClassifier(config);
              return {
                classifySkill: async (skill: unknown) => {
                  // Get taxonomy tree if TaxonomyManager is available
                  let tree: unknown = null;
                  if (mod.TaxonomyManager && localDb) {
                    try {
                      const tm = new mod.TaxonomyManager(localDb);
                      tree = await tm.getTree();
                    } catch {
                      /* no taxonomy yet */
                    }
                  }
                  return classifier.classify(skill, tree);
                },
              };
            },
          };
        }

        this.initialized = true;
        return;
      }

      // Filesystem-based module discovery (CLI / standalone usage)
      const possiblePaths = [
        // Relative to this file in dist
        path.resolve(__dirname, "../../scraper/dist"),
        // Relative to project root
        path.resolve(process.cwd(), "scraper/dist"),
        // Absolute paths from config
        this.serviceConfig.cacheDir
          ? path.resolve(this.serviceConfig.cacheDir, "../scraper/dist")
          : null,
      ].filter(Boolean) as string[];

      let scraperBasePath: string | null = null;

      for (const basePath of possiblePaths) {
        const scraperIndex = path.join(basePath, "scraper/index.js");
        if (fs.existsSync(scraperIndex)) {
          scraperBasePath = basePath;
          break;
        }
      }

      if (!scraperBasePath) {
        throw new Error(
          "Scraper modules not found. Run `cd scraper && npm run build` first.",
        );
      }

      // Import modules
      const scraperPath = path.join(scraperBasePath, "scraper/index.js");
      const indexerPath = path.join(scraperBasePath, "indexer/index.js");
      const databasePath = path.join(scraperBasePath, "database/index.js");

      this.scraperModule = await import(/* webpackIgnore: true */ scraperPath);
      this.indexerModule = await import(/* webpackIgnore: true */ indexerPath);
      this.databaseModule = await import(
        /* webpackIgnore: true */ databasePath
      );

      // Initialize database connection
      if (this.databaseModule.createDatabase) {
        const dbPath =
          this.serviceConfig.databasePath ||
          path.join(process.cwd(), "scraper/data/skills.db");
        this.db = this.databaseModule.createDatabase(dbPath);
      }

      this.initialized = true;
    } catch (err) {
      // If scraper modules aren't available, operate in degraded mode
      console.warn(`Scraper modules not available: ${(err as Error).message}`);
      console.warn("Some indexer features will be limited.");
      this.initialized = true; // Mark as initialized but in degraded mode
    }
  }

  /**
   * Check if the indexer is available
   */
  isAvailable(): boolean {
    return this.initialized && !!this.scraperModule;
  }

  /**
   * Check if running in degraded mode (no scraper modules)
   */
  isDegradedMode(): boolean {
    return this.initialized && !this.scraperModule;
  }

  /**
   * Scrape skills from GitHub sources
   */
  async scrape(
    sources: SkillSource[],
    options?: { force?: boolean },
  ): Promise<ScrapeResult> {
    await this.initialize();

    if (!this.scraperModule || !this.db) {
      throw new Error(
        "Scraper not available. Build the scraper module first: cd scraper && npm run build",
      );
    }

    const result: ScrapeResult = {
      discovered: 0,
      scraped: 0,
      skipped: 0,
      failed: 0,
      unchanged: 0,
      errors: [],
    };

    try {
      // Get the scraper instance
      const scraper = this.scraperModule.createScraper({
        githubToken: this.serviceConfig.githubToken,
        cacheDir: this.serviceConfig.cacheDir,
        cacheTtlSeconds: this.serviceConfig.cacheTtlSeconds,
      });

      for (const source of sources) {
        try {
          let skills: any[];

          if (source.type === "awesome-list") {
            // Scrape from awesome list
            skills = await scraper.scrapeAwesomeList(source.url, {
              force: options?.force,
            });
          } else {
            // Scrape single repository
            skills = await scraper.scrapeRepository(source.url, {
              force: options?.force,
            });
          }

          result.discovered += skills.length;

          // Store in database
          for (const skill of skills) {
            try {
              const existing = this.db.getSkillBySlug?.(skill.slug);
              if (existing && !options?.force) {
                result.unchanged++;
              } else {
                this.db.saveSkill?.(skill);
                result.scraped++;
              }
            } catch (err) {
              result.failed++;
              result.errors.push(
                `Failed to save skill ${skill.slug}: ${(err as Error).message}`,
              );
            }
          }
        } catch (err) {
          result.failed++;
          result.errors.push(
            `Failed to scrape ${source.url}: ${(err as Error).message}`,
          );
        }
      }
    } catch (err) {
      result.errors.push(`Scrape failed: ${(err as Error).message}`);
    }

    return result;
  }

  /**
   * Classify unindexed skills using AI
   */
  async classify(options?: {
    skillId?: string;
    all?: boolean;
  }): Promise<IndexResult> {
    await this.initialize();

    if (!this.indexerModule || !this.db) {
      throw new Error(
        "Indexer not available. Build the scraper module first: cd scraper && npm run build",
      );
    }

    const result: IndexResult = {
      indexed: 0,
      skipped: 0,
      failed: 0,
      errors: [],
    };

    try {
      // Get the indexer instance
      const indexer = this.indexerModule.createIndexer({
        anthropicApiKey: this.serviceConfig.anthropicApiKey,
        model: this.serviceConfig.claudeModel || "claude-sonnet-4-20250514",
        minConfidence: this.serviceConfig.minConfidence,
      });

      // Get skills to classify
      let skills: any[];
      if (options?.skillId) {
        const skill = this.db.getSkillBySlug?.(options.skillId);
        skills = skill ? [skill] : [];
      } else if (options?.all) {
        skills = this.db.getAllSkills?.() || [];
      } else {
        skills = this.db.getSkillsByStatus?.("raw") || [];
      }

      // Process in batches
      const batchSize = this.serviceConfig.batchSize || 10;
      for (let i = 0; i < skills.length; i += batchSize) {
        const batch = skills.slice(i, i + batchSize);

        for (const skill of batch) {
          if (skill.status === "indexed" && !options?.all) {
            result.skipped++;
            continue;
          }

          try {
            const classification = await indexer.classifySkill(skill);

            // Update skill with classification
            skill.status = "indexed";
            skill.primaryPath = classification.primaryPath;
            skill.secondaryPaths = classification.secondaryPaths;
            skill.confidence = classification.confidence;
            skill.classificationReasoning = classification.reasoning;
            skill.indexedAt = new Date().toISOString();

            this.db.saveSkill?.(skill);
            result.indexed++;
          } catch (err) {
            result.failed++;
            result.errors.push(
              `Failed to classify ${skill.slug}: ${(err as Error).message}`,
            );
          }
        }
      }
    } catch (err) {
      result.errors.push(`Classification failed: ${(err as Error).message}`);
    }

    return result;
  }

  /**
   * Detect relationships between skills
   */
  async detectRelationships(options?: {
    skillId?: string;
    useAi?: boolean;
  }): Promise<RelationshipResult> {
    await this.initialize();

    const result: RelationshipResult = {
      detected: 0,
      skipped: 0,
      errors: [],
    };

    // If we have SkillBank integration, use SQLite storage directly
    if (this.skillBank) {
      try {
        const storage = this.skillBank.getStorage();
        if (hasIndexerSupport(storage)) {
          const skills = await this.skillBank.listSkills();
          const targetSkills = options?.skillId
            ? skills.filter((s) => s.id === options.skillId)
            : skills;

          for (const skill of targetSkills) {
            // Simple keyword-based relationship detection
            const relationships = this.detectSkillRelationships(skill, skills);

            for (const rel of relationships) {
              try {
                await storage.addRelationship(
                  skill.id,
                  rel.targetSkillId,
                  rel.type,
                  rel.confidence,
                  rel.reasoning,
                );
                result.detected++;
              } catch (err) {
                // Relationship might already exist
                result.skipped++;
              }
            }
          }
        }
      } catch (err) {
        result.errors.push(
          `Relationship detection failed: ${(err as Error).message}`,
        );
      }

      return result;
    }

    // Fallback to scraper module
    if (!this.db) {
      throw new Error("Neither SkillBank nor scraper database available.");
    }

    try {
      const skills = this.db.getAllSkills?.() || [];
      const targetSkills = options?.skillId
        ? skills.filter((s: any) => s.slug === options.skillId)
        : skills.filter((s: any) => s.status === "indexed");

      for (const skill of targetSkills) {
        const relationships = this.detectSkillRelationships(skill, skills);

        for (const rel of relationships) {
          try {
            this.db.saveRelationship?.({
              sourceSkillId: skill.id,
              ...rel,
            });
            result.detected++;
          } catch (err) {
            result.skipped++;
          }
        }
      }
    } catch (err) {
      result.errors.push(
        `Relationship detection failed: ${(err as Error).message}`,
      );
    }

    return result;
  }

  /**
   * Detect relationships for a single skill
   */
  private detectSkillRelationships(
    skill: Skill | any,
    allSkills: (Skill | any)[],
  ): SkillRelationship[] {
    const relationships: SkillRelationship[] = [];
    const skillId = skill.id || skill.slug;
    const skillContent =
      `${skill.name} ${skill.description} ${skill.instructions || ""} ${skill.content || ""}`.toLowerCase();

    for (const other of allSkills) {
      const otherId = other.id || other.slug;
      if (otherId === skillId) continue;

      const otherName = (other.name || "").toLowerCase();

      // Check for dependency keywords
      const dependencyPatterns = [
        "requires",
        "depends on",
        "uses",
        "needs",
        "builds on",
      ];
      for (const pattern of dependencyPatterns) {
        if (skillContent.includes(`${pattern} ${otherName}`)) {
          relationships.push({
            targetSkillId: otherId,
            type: "depends_on",
            confidence: 0.7,
            reasoning: `Content mentions "${pattern} ${other.name}"`,
          });
          break;
        }
      }

      // Check for extension keywords
      const extensionPatterns = [
        "extends",
        "improves",
        "enhances",
        "builds upon",
      ];
      for (const pattern of extensionPatterns) {
        if (skillContent.includes(`${pattern} ${otherName}`)) {
          relationships.push({
            targetSkillId: otherId,
            type: "extends",
            confidence: 0.7,
            reasoning: `Content mentions "${pattern} ${other.name}"`,
          });
          break;
        }
      }

      // Check for alternative keywords
      const alternativePatterns = [
        "alternative to",
        "instead of",
        "replacement for",
      ];
      for (const pattern of alternativePatterns) {
        if (skillContent.includes(`${pattern} ${otherName}`)) {
          relationships.push({
            targetSkillId: otherId,
            type: "alternative",
            confidence: 0.6,
            reasoning: `Content mentions "${pattern} ${other.name}"`,
          });
          break;
        }
      }

      // Check for same taxonomy category (related)
      const skillPath = skill.taxonomy?.primaryPath || skill.primaryPath || [];
      const otherPath = other.taxonomy?.primaryPath || other.primaryPath || [];
      if (skillPath.length >= 2 && otherPath.length >= 2) {
        if (skillPath[0] === otherPath[0] && skillPath[1] === otherPath[1]) {
          relationships.push({
            targetSkillId: otherId,
            type: "related",
            confidence: 0.5,
            reasoning: `Same taxonomy category: ${skillPath.slice(0, 2).join(" > ")}`,
          });
        }
      }
    }

    return relationships;
  }

  /**
   * Get taxonomy tree
   */
  async getTaxonomyTree(rootPath?: string[]): Promise<TaxonomyNode> {
    await this.initialize();

    // If we have SkillBank integration with SQLite storage
    if (this.skillBank) {
      const storage = this.skillBank.getStorage();
      if (hasIndexerSupport(storage)) {
        const nodes = await storage.getTaxonomyTree(rootPath);
        // SQLite storage already returns tree structure with children
        // Convert it to a single root node
        return this.wrapTreeNodes(nodes, rootPath);
      }
    }

    // Fallback to building from skills
    const skills = this.skillBank
      ? await this.skillBank.listSkills()
      : this.db?.getAllSkills?.() || [];

    return this.buildTaxonomyTreeFromSkills(skills, rootPath);
  }

  /**
   * Wrap tree nodes returned from SQLite storage into a root node
   */
  private wrapTreeNodes(nodes: any[], rootPath?: string[]): TaxonomyNode {
    const root: TaxonomyNode = {
      id: "root",
      name: rootPath?.join(" > ") || "All Skills",
      path: rootPath || [],
      skillCount: 0,
      children: [],
    };

    // Add root nodes as children and count total skills
    for (const node of nodes) {
      root.children.push(this.convertToTaxonomyNode(node));
      root.skillCount += this.countNodeSkills(node);
    }

    return root;
  }

  /**
   * Convert storage tree node to TaxonomyNode format
   */
  private convertToTaxonomyNode(node: any): TaxonomyNode {
    return {
      id: node.id,
      name: node.name,
      path: Array.isArray(node.path) ? node.path : (node.path || "").split("/"),
      skillCount: node.skillCount || 0,
      children: (node.children || []).map((child: any) =>
        this.convertToTaxonomyNode(child),
      ),
    };
  }

  /**
   * Count total skills in a node tree
   */
  private countNodeSkills(node: any): number {
    let count = node.skillCount || 0;
    for (const child of node.children || []) {
      count += this.countNodeSkills(child);
    }
    return count;
  }

  /**
   * Build taxonomy tree from flat nodes
   */
  private buildTaxonomyTree(nodes: any[], rootPath?: string[]): TaxonomyNode {
    const root: TaxonomyNode = {
      id: "root",
      name: rootPath?.join(" > ") || "All Skills",
      path: rootPath || [],
      skillCount: 0,
      children: [],
    };

    // Group nodes by parent
    const nodeMap = new Map<string, TaxonomyNode>();
    nodeMap.set("root", root);

    for (const node of nodes) {
      const taxNode: TaxonomyNode = {
        id: node.id,
        name: node.name,
        path: node.path,
        skillCount: node.skillCount || 0,
        children: [],
      };
      nodeMap.set(node.id, taxNode);
    }

    // Build tree structure
    for (const node of nodes) {
      const taxNode = nodeMap.get(node.id)!;
      const parentId = node.parentId || "root";
      const parent = nodeMap.get(parentId);
      if (parent) {
        parent.children.push(taxNode);
        parent.skillCount += taxNode.skillCount;
      }
    }

    return root;
  }

  /**
   * Build taxonomy tree from skills
   */
  private buildTaxonomyTreeFromSkills(
    skills: any[],
    rootPath?: string[],
  ): TaxonomyNode {
    const root: TaxonomyNode = {
      id: "root",
      name: rootPath?.join(" > ") || "All Skills",
      path: rootPath || [],
      skillCount: 0,
      children: [],
    };

    const nodeMap = new Map<string, TaxonomyNode>();

    for (const skill of skills) {
      const taxonomy =
        skill.taxonomy ||
        (skill.primaryPath ? { primaryPath: skill.primaryPath } : null);
      if (!taxonomy?.primaryPath) continue;

      const skillPath = taxonomy.primaryPath;

      // Check if matches root filter
      if (rootPath && rootPath.length > 0) {
        let matches = true;
        for (let i = 0; i < rootPath.length; i++) {
          if (skillPath[i] !== rootPath[i]) {
            matches = false;
            break;
          }
        }
        if (!matches) continue;
      }

      // Build path nodes
      let currentPath: string[] = [];
      let parent = root;

      for (const segment of skillPath) {
        currentPath = [...currentPath, segment];
        const pathKey = currentPath.join("/");

        let node = nodeMap.get(pathKey);
        if (!node) {
          node = {
            id: pathKey,
            name: segment,
            path: [...currentPath],
            skillCount: 0,
            children: [],
          };
          nodeMap.set(pathKey, node);
          parent.children.push(node);
        }

        parent = node;
      }

      // Increment count for leaf node
      parent.skillCount++;
      root.skillCount++;
    }

    return root;
  }

  /**
   * Get indexer statistics
   */
  async getStats(): Promise<IndexerStats> {
    await this.initialize();

    // If we have SkillBank integration
    if (this.skillBank) {
      const skills = await this.skillBank.listSkills();
      const storage = this.skillBank.getStorage();

      let taxonomyNodes = 0;
      let relationships = 0;
      let sources = 0;

      if (storage) {
        if (hasIndexerSupport(storage)) {
          const tree = await storage.getTaxonomyTree();
          taxonomyNodes = this.countTaxonomyNodes(tree);

          // Count relationships
          if (storage.getRelationships) {
            for (const skill of skills) {
              const rels = await storage.getRelationships(skill.id);
              relationships += (rels as unknown[]).length;
            }
          }
        }

        // Count unique sources
        const sourceSet = new Set<string>();
        for (const skill of skills) {
          if (skill.externalSource?.repo) {
            sourceSet.add(skill.externalSource.repo);
          }
          if (skill.source?.type === "imported" && skill.externalSource?.url) {
            sourceSet.add(skill.externalSource.url);
          }
        }
        sources = sourceSet.size;
      }

      const indexed = skills.filter(
        (s) =>
          s.status === "active" &&
          (s.taxonomy || s.source?.type === "imported"),
      ).length;

      return {
        totalSkills: skills.length,
        indexedSkills: indexed,
        rawSkills: skills.filter((s) => s.status === "draft").length,
        failedSkills: skills.filter((s) => s.status === "deprecated").length,
        taxonomyNodes,
        relationships,
        sources,
      };
    }

    // Fallback to scraper database
    if (this.db) {
      const stats = this.db.getStats?.() || {};
      return {
        totalSkills: stats.totalSkills || 0,
        indexedSkills: stats.indexedSkills || 0,
        rawSkills: stats.rawSkills || 0,
        failedSkills: stats.failedSkills || 0,
        taxonomyNodes: stats.taxonomyNodes || 0,
        relationships: stats.relationships || 0,
        sources: stats.sources || 0,
      };
    }

    return {
      totalSkills: 0,
      indexedSkills: 0,
      rawSkills: 0,
      failedSkills: 0,
      taxonomyNodes: 0,
      relationships: 0,
      sources: 0,
    };
  }

  /**
   * Count nodes in taxonomy tree
   */
  private countTaxonomyNodes(nodes: any[]): number {
    let count = 0;
    for (const node of nodes) {
      count++;
      if (node.children) {
        count += this.countTaxonomyNodes(node.children);
      }
    }
    return count;
  }

  /**
   * Scrape and index skills directly into SkillBank
   * This is the streamlined workflow for integrated mode
   */
  async scrapeAndIndex(
    sources: SkillSource[],
    options?: {
      force?: boolean;
      autoClassify?: boolean;
      detectRelationships?: boolean;
      /** Import all scraped skills into SkillBank regardless of classification status */
      importAll?: boolean;
    },
  ): Promise<{
    scraped: ScrapeResult;
    indexed: IndexResult;
    relationships: RelationshipResult;
    skillsAdded: string[];
  }> {
    if (!this.skillBank) {
      throw new Error(
        "SkillBank required for scrapeAndIndex. Use integrated mode.",
      );
    }

    await this.initialize();

    const skillsAdded: string[] = [];

    // Step 1: Scrape skills
    const scraped = await this.scrape(sources, { force: options?.force });

    // Step 2: Classify if requested
    let indexed: IndexResult = {
      indexed: 0,
      skipped: 0,
      failed: 0,
      errors: [],
    };
    if (options?.autoClassify !== false) {
      indexed = await this.classify({ all: options?.force });
    }

    // Step 3: Convert and import into SkillBank
    if (this.db) {
      const skills =
        (await (this.db.getAllSkills?.() || this.db.listSkills?.())) || [];
      for (const skill of skills) {
        if (skill.status !== "indexed" && !options?.force && !options?.importAll) continue;

        try {
          const converted = convertIndexerSkill(skill as IndexerSkill);
          await this.skillBank.saveSkill(converted.skill);
          skillsAdded.push(converted.skill.id);
        } catch (err) {
          indexed.errors.push(
            `Failed to import ${skill.slug}: ${(err as Error).message}`,
          );
        }
      }
    }

    // Step 4: Detect relationships if requested
    let relationships: RelationshipResult = {
      detected: 0,
      skipped: 0,
      errors: [],
    };
    if (options?.detectRelationships !== false) {
      relationships = await this.detectRelationships();
    }

    return {
      scraped,
      indexed,
      relationships,
      skillsAdded,
    };
  }

  /**
   * Import skills from indexer database into SkillBank
   */
  async importFromIndexerDb(options?: {
    status?: "raw" | "indexed" | "failed";
    limit?: number;
  }): Promise<{ imported: number; failed: number; skills: Skill[] }> {
    if (!this.skillBank) {
      throw new Error("SkillBank not configured. Use integrated mode.");
    }

    await this.initialize();

    if (!this.db) {
      throw new Error(
        "Scraper database not available. Build the scraper module first.",
      );
    }

    const result = { imported: 0, failed: 0, skills: [] as Skill[] };

    try {
      let skills: any[];
      if (options?.status) {
        skills = this.db.getSkillsByStatus?.(options.status) || [];
      } else {
        skills = this.db.getAllSkills?.() || [];
      }

      if (options?.limit) {
        skills = skills.slice(0, options.limit);
      }

      for (const skill of skills) {
        try {
          const converted = convertIndexerSkill(skill as IndexerSkill);
          await this.skillBank.saveSkill(converted.skill);
          result.imported++;
          result.skills.push(converted.skill);
        } catch (err) {
          result.failed++;
        }
      }
    } catch (err) {
      throw new Error(`Import failed: ${(err as Error).message}`);
    }

    return result;
  }

  /**
   * Get default skill sources from config
   */
  getDefaultSources(): SkillSource[] {
    const configSources = this.globalConfig.indexer.sources;

    if (configSources.length > 0) {
      return configSources.map((url) => ({
        type: "awesome-list" as const,
        url,
      }));
    }

    // Default sources if none configured
    return [
      {
        type: "awesome-list",
        url: "https://github.com/VoltAgent/awesome-agent-skills",
      },
    ];
  }

  /**
   * Close database connections
   */
  async close(): Promise<void> {
    if (this.db && typeof this.db.close === "function") {
      this.db.close();
    }
    this.db = undefined;
    this.initialized = false;
  }
}

// Legacy type alias for backwards compatibility
export type IndexerConfig = IndexerServiceConfig;

/**
 * Create an IndexerService with SkillBank integration
 */
export function createIntegratedIndexer(
  skillBank: SkillBank,
  config: Partial<IndexerServiceConfig> = {},
): IndexerService {
  return new IndexerService(config, skillBank);
}

/**
 * Create a standalone IndexerService
 */
export function createStandaloneIndexer(
  config: Partial<IndexerServiceConfig> = {},
): IndexerService {
  return new IndexerService(config);
}
