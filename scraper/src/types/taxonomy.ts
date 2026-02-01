/**
 * Taxonomy types - hierarchical organization of skills
 */

/**
 * A node in the taxonomy tree
 */
export interface TaxonomyNode {
  /** Generated UUID */
  id: string;
  /** Node name (e.g., "Python") */
  name: string;
  /** Full path as array (e.g., ["Development", "Languages", "Python"]) */
  path: string[];
  /** Full path as string (e.g., "Development/Languages/Python") */
  fullPath: string;

  // Hierarchy
  /** Parent node ID (null for root nodes) */
  parentId: string | null;
  /** Depth in tree (0 for root) */
  depth: number;
  /** Number of direct children */
  childCount: number;
  /** Number of skills directly in this node */
  skillCount: number;

  // Creation metadata
  /** How this node was created */
  createdBy: 'ai' | 'manual';
  /** AI reasoning for creating this category */
  creationReasoning?: string;

  // Timestamps
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Placement of a skill in the taxonomy
 */
export interface SkillPlacement {
  id: string;
  skillId: string;
  taxonomyNodeId: string;

  /** Whether this is the primary placement */
  isPrimary: boolean;
  /** Classification confidence (0-1) */
  confidence: number;
  /** AI reasoning for this placement */
  reasoning: string;

  /** When skill was placed */
  placedAt: Date;
  /** How skill was placed */
  placedBy: 'ai' | 'manual';
}

/**
 * Relationship between skills
 */
export interface SkillRelationship {
  id: string;
  sourceSkillId: string;
  targetSkillId: string;

  /** Type of relationship */
  type: RelationshipType;
  /** Relationship strength (0-1) */
  strength: number;
  /** AI reasoning for this relationship */
  reasoning: string;

  /** When relationship was detected */
  detectedAt: Date;
  /** How relationship was detected */
  detectedBy: 'ai' | 'manual';
}

export type RelationshipType = 'depends_on' | 'extends' | 'alternative' | 'related';

/**
 * Tree representation for display
 */
export interface TaxonomyTree {
  node: TaxonomyNode;
  children: TaxonomyTree[];
  skills?: {
    id: string;
    name: string;
    slug: string;
  }[];
}

/**
 * Suggested new category from AI
 */
export interface CategorySuggestion {
  path: string[];
  reasoning: string;
}

/**
 * AI classification response
 */
export interface ClassificationResult {
  primaryPath: string[];
  secondaryPaths?: string[][];
  confidence: number;
  reasoning: string;
  suggestedNewCategories?: CategorySuggestion[];
  relationships?: {
    skillSlug: string;
    type: RelationshipType;
    reasoning: string;
  }[];
  suggestedTags?: string[];
}
