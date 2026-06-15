/**
 * Term-overlap similarity scoring for skill-to-task matching.
 *
 * Used by the loadout compiler to score skills against a task description,
 * enabling confidence-tiered expansion (hybrid loadout strategy).
 *
 * @packageDocumentation
 */

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'been',
  'being', 'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'could',
  'should', 'may', 'might', 'shall', 'can', 'to', 'of', 'in', 'for', 'on', 'with',
  'at', 'by', 'from', 'as', 'into', 'through', 'during', 'before', 'after', 'and',
  'but', 'or', 'nor', 'not', 'so', 'yet', 'both', 'either', 'neither', 'each',
  'every', 'all', 'any', 'few', 'more', 'most', 'other', 'some', 'such', 'no',
  'only', 'own', 'same', 'than', 'too', 'very', 'just', 'because', 'if', 'when',
  'that', 'this', 'it', 'its', 'also', 'which', 'what', 'how', 'why', 'where',
]);

/**
 * Tokenize text into a list of normalized terms (duplicates preserved),
 * filtering stop words and short tokens. Used where term frequency
 * matters (e.g. BM25 in hybrid retrieval).
 */
export function tokenizeList(text: string): string[] {
  return text.toLowerCase().split(/\W+/).filter(t => t.length > 2 && !STOP_WORDS.has(t));
}

/**
 * Tokenize text into a set of normalized terms, filtering stop words.
 */
export function tokenize(text: string): Set<string> {
  return new Set(tokenizeList(text));
}

/**
 * Compute term-overlap similarity between two texts.
 *
 * Returns a score in [0, 1] using Jaccard-like overlap normalized
 * by the smaller set size. Requires at least 2 overlapping terms
 * to avoid false positives from single shared words.
 */
export function termSimilarity(textA: string, textB: string): number {
  const setA = tokenize(textA);
  const setB = tokenize(textB);
  if (setA.size === 0 || setB.size === 0) return 0;

  let overlap = 0;
  for (const t of setA) if (setB.has(t)) overlap++;
  if (overlap < 2) return 0;
  return overlap / Math.min(setA.size, setB.size);
}

/**
 * Score a skill's relevance to a task description.
 * Combines the skill's name, description, tags, and (when provided) the
 * SKILL.md body into a single text and scores against the task text.
 *
 * The body (`skillBody`) is included because it carries the dominant
 * matching signal (SkillRouter: ~92% of reranker attention is on the
 * body); omitting it leaves the strongest evidence unused. It is an
 * optional trailing argument for backward compatibility.
 */
export function scoreSkillRelevance(
  taskText: string,
  skillName: string,
  skillDescription: string,
  skillTags: string[],
  skillBody = '',
): number {
  const skillText = [skillName, skillDescription, skillTags.join(' '), skillBody].join(' ');
  return termSimilarity(taskText, skillText);
}
