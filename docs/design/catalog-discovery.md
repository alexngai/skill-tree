# Design: Catalog Discovery for Progressive Disclosure

## Problem

With a large skill library (hundreds or thousands of skills), the current progressive disclosure model has a discoverability gap. The serving layer narrows 1,000 skills down to ~15 in a loadout, and the agent can expand up to 5 at a time — but the remaining 985 skills are effectively invisible.

The agent's current options for finding skills outside its loadout:

- **`agentSearchSkills(query)`** — requires knowing what to search for
- **`skill-tree read <name>`** — requires knowing the skill name
- **`agentRequestSkills(ids)`** — requires knowing the skill IDs

There is no way to **browse**. The taxonomy tree, relationship graph, and skill counts already exist in SQLite — but there is no serving path to expose them to the agent.

## Solution

Introduce a **compressed catalog** layer that gives the agent a browsable, hierarchical view of the entire skill library at minimal token cost. Three connected pieces:

1. **Catalog overview** — a top-level table of contents injected into the system prompt (~200 tokens)
2. **Browse drill-down** — an agent API to walk the taxonomy tree one level at a time
3. **Relationship hints** — "see also" links shown when a skill is expanded

## Architecture

```
┌─────────────────────────────────────────────────────┐
│                   AGENT'S VIEW                      │
│                                                     │
│  System prompt:     Catalog overview (level 0)      │
│  Browse tool:       Drill into categories (level N) │
│  Expanded skill:    "See also" relationship hints   │
└─────────────────────────────────────────────────────┘
         │                    │                  │
         ▼                    ▼                  ▼
┌──────────────┐   ┌──────────────┐   ┌──────────────┐
│ CatalogRenderer│  │GraphServer   │   │ ViewRenderer  │
│ renderOverview │  │ agentBrowse  │   │ renderXml     │
│ renderCategory │  │ agentAddFrom │   │ (+ <related>) │
│                │  │  Catalog     │   │               │
└──────┬─────────┘  └──────┬───────┘  └───────┬───────┘
       │                   │                   │
       ▼                   ▼                   ▼
┌─────────────────────────────────────────────────────┐
│                   SQLite Storage                     │
│  taxonomy_nodes · skill_taxonomy_placements          │
│  skill_relationships · skills_fts                    │
└─────────────────────────────────────────────────────┘
```

## Narrowing Funnel

```
1,000 skills in storage
  │
  ├─ Catalog overview: 8 top-level categories with counts    (~200 tokens)
  ├─ Browse level 1: 7-12 subcategories with counts          (~300 tokens)
  ├─ Browse level 2: 5-8 subcategories with counts           (~250 tokens)
  ├─ Browse leaf: 8 skill summaries at a leaf node           (~400 tokens)
  │
  ├─ LoadoutCompiler: tags, quality, project, token budget
  │   → ~15 skills in loadout (summaries only)               (~1,500 tokens)
  │
  └─ Expansion: up to 5 skills with full content + hints     (~5,000-15,000 tokens)
```

Total cost to find and load 1 skill from 1,000: **~4,000-5,500 tokens**.
Versus dumping all 1,000 summaries: **~75,000 tokens**.

## Detailed Design

### 1. CatalogRenderer

**New file:** `src/serving/catalog-renderer.ts`

Reads the taxonomy tree from storage and renders compressed summaries at any depth.

#### Configuration

```typescript
interface CatalogRendererConfig {
  /** Max categories to show at each level (default: 12) */
  maxCategoriesPerLevel: number;
  /** Max skills to list at leaf nodes (default: 8) */
  maxSkillsAtLeaf: number;
  /** Max summary length for leaf-level skill descriptions (default: 80) */
  maxSummaryLength: number;
  /** Output format (default: 'xml') */
  format: 'xml' | 'markdown';
}
```

#### Public API

```typescript
class CatalogRenderer {
  constructor(storage: StorageAdapter, config?: Partial<CatalogRendererConfig>)

  /**
   * Render level-0 catalog overview for system prompt injection.
   * Shows top-level categories with counts. ~200 tokens.
   */
  renderOverview(): Promise<string>

  /**
   * Render a specific category path for browse drill-down.
   * Shows subcategories at intermediate nodes, or skill summaries at leaf nodes.
   */
  renderCategory(path: string[]): Promise<string>
}
```

#### Output: `renderOverview()`

Appended to the system prompt after the loadout:

```xml
<skill_catalog total="1000">
  <usage>
  Use skill_browse to explore categories.
  Use skill_search to find by keyword.
  Use skill_expand to load a skill into your context.
  </usage>
  <categories>
    <category path="Development" count="340" />
    <category path="Infrastructure" count="120" />
    <category path="Testing" count="95" />
    <category path="Security" count="80" />
    <category path="Data" count="75" />
    <category path="Documentation" count="60" />
    <category path="Workflow" count="45" />
    <category path="Other" count="185" />
  </categories>
</skill_catalog>
```

#### Output: `renderCategory(["Development"])` — intermediate node

```xml
<catalog_browse path="Development" count="340">
  <subcategories>
    <category path="Development/Python" count="85" />
    <category path="Development/TypeScript" count="72" />
    <category path="Development/Rust" count="45" />
    <category path="Development/Go" count="38" />
    <category path="Development/Java" count="35" />
    <category path="Development/React" count="30" />
    <category path="Development/Patterns" count="35" />
  </subcategories>
</catalog_browse>
```

#### Output: `renderCategory(["Development", "Python", "Testing"])` — leaf node

When there are no deeper subcategories, render skill summaries:

```xml
<catalog_browse path="Development/Python/Testing" count="18">
  <skills>
    <skill id="pytest-fixtures" tags="python, testing">
      Reusable test fixtures with conftest.py patterns
    </skill>
    <skill id="pytest-parametrize" tags="python, testing">
      Data-driven tests with @pytest.mark.parametrize
    </skill>
    <skill id="pytest-mocking" tags="python, testing">
      Mock patterns with unittest.mock and pytest-mock
    </skill>
  </skills>
  <more remaining="15">
    Use skill_search for more, or skill_expand &lt;id&gt; to load.
  </more>
</catalog_browse>
```

#### Fallback: no taxonomy data

Not all skill banks will have taxonomy nodes populated. The renderer handles this:

1. **Taxonomy nodes in SQLite** — use the tree as described above
2. **No taxonomy, but skills have tags** — auto-generate a virtual taxonomy by grouping skills by their primary tag (first element of `tags[]`), treating each tag as a top-level category with counts
3. **Neither** — skip catalog overview entirely, rely on `agentSearchSkills()` only

```typescript
async renderOverview(): Promise<string> {
  if (await this.hasTaxonomyData()) {
    return this.renderFromTaxonomy();
  }
  return this.renderFromTags();
}
```

The tag-based fallback queries all active skills, groups by primary tag, sorts by count descending, and takes the top `maxCategoriesPerLevel` tags.

### 2. SkillGraphServer changes

**Modified file:** `src/serving/graph-server.ts`

#### New agent API methods

```typescript
/**
 * Agent browses the skill catalog at a given path.
 * Returns rendered category view (subcategories or skill summaries at leaf).
 * Pass no path for the top-level overview.
 */
async agentBrowseCatalog(path?: string[]): Promise<string>

/**
 * Agent adds a skill discovered via browsing directly to loadout and expands it.
 * Bridges the browse → loadout gap: found it in catalog, now load it.
 */
async agentAddFromCatalog(skillId: string): Promise<{
  added: boolean;
  pending: boolean;
  expanded: boolean;
}>
```

#### System prompt integration

The existing `renderSystemPrompt()` is extended to append the catalog overview:

```typescript
// Before (sync):
renderSystemPrompt(): string {
  return this.viewRenderer.renderXml(this.state);
}

// After (async):
async renderSystemPrompt(): Promise<string> {
  let prompt = this.viewRenderer.renderXml(this.state);

  if (this.catalogRenderer) {
    const overview = await this.catalogRenderer.renderOverview();
    prompt += '\n' + overview;
  }

  return prompt;
}
```

**Breaking change:** `renderSystemPrompt()` becomes async. Callers must be updated.

#### Constructor change

`GraphServerConfig` gains an optional `enableCatalog` flag (default: `true`). When enabled and storage supports taxonomy/tag queries, a `CatalogRenderer` is instantiated.

```typescript
interface GraphServerConfig {
  // ...existing fields...

  /** Enable catalog browsing for large libraries (default: true) */
  enableCatalog?: boolean;
  /** Catalog renderer config overrides */
  catalogConfig?: Partial<CatalogRendererConfig>;
}
```

### 3. Relationship hints in expanded skills

**Modified file:** `src/serving/view-renderer.ts`

When rendering an expanded skill in XML, append a `<related>` section if the skill has relationships:

```xml
<skill id="pytest-fixtures" state="expanded">
  <name>Pytest Fixtures</name>
  <description>Reusable test fixtures with conftest.py</description>
  <content>
    ...full instructions...
  </content>
  <related>
    <see_also id="pytest-parametrize" type="related">Data-driven tests</see_also>
    <see_also id="pytest-mocking" type="related">Mock patterns</see_also>
    <see_also id="python-testing-strategies" type="depends_on">Testing strategies</see_also>
  </related>
</skill>
```

Rules:
- Max 5 relationship hints per skill
- Only show relationships where confidence >= 0.5
- For skills in the loadout, use the summary from the skill object
- For skills not in the loadout, use the `targetSkillId` as the description (or query storage for the summary)
- Sort by confidence descending

### 4. CLI command

**New file:** `src/cli/commands/loadout/browse.ts`

```bash
# Browse top-level categories
skill-tree loadout browse

# Drill into a category
skill-tree loadout browse Development/Python

# Drill to leaf (shows skill summaries)
skill-tree loadout browse Development/Python/Testing

# JSON output
skill-tree loadout browse --json Development/Python
```

Maps directly to `SkillGraphServer.agentBrowseCatalog()`.

## Agent workflow

```
Agent's session starts
│
├─1. System prompt includes loadout + catalog overview
│    Agent sees: "1,000 skills across 8 categories"
│
├─2. Agent encounters a Python testing task
│    Agent calls: agentBrowseCatalog(["Development", "Python"])
│    Sees: Testing (18), FastAPI (15), Data (12), Async (10)...
│
├─3. Agent drills deeper
│    Agent calls: agentBrowseCatalog(["Development", "Python", "Testing"])
│    Sees: pytest-fixtures, pytest-parametrize, pytest-mocking...
│
├─4. Agent loads a skill
│    Agent calls: agentAddFromCatalog("pytest-fixtures")
│    Skill added to loadout AND expanded
│
├─5. Agent sees relationship hints in expanded skill
│    <related>
│      <see_also id="pytest-parametrize" type="related">...</see_also>
│    </related>
│
└─6. Agent loads related skill
     Agent calls: agentAddFromCatalog("pytest-parametrize")
     LRU eviction collapses least-used skill if at maxExpanded
```

## Token budget analysis

| Step | What the agent sees | Token cost |
|------|-------------------|------------|
| System prompt | 15 skill summaries + catalog overview | ~1,700 |
| Browse level 1 | 7-12 subcategories with counts | ~300 |
| Browse level 2 | 5-8 subcategories with counts | ~250 |
| Browse leaf | 8 skill summaries | ~400 |
| Expand skill | Full instructions + relationship hints | ~1,500-3,000 |
| **Total to find and load 1 skill from 1,000** | | **~4,000-5,500** |

## Files to create/modify

| File | Action | Description |
|------|--------|-------------|
| `src/serving/catalog-renderer.ts` | Create | CatalogRenderer class with `renderOverview()` and `renderCategory()` |
| `src/serving/graph-server.ts` | Modify | Add `agentBrowseCatalog()`, `agentAddFromCatalog()`, catalog in `renderSystemPrompt()` |
| `src/serving/view-renderer.ts` | Modify | Add `<related>` hints to expanded skill XML rendering |
| `src/serving/types.ts` | Modify | Add `CatalogRendererConfig` type and `enableCatalog`/`catalogConfig` to `GraphServerConfig` |
| `src/cli/commands/loadout/browse.ts` | Create | Browse CLI command |
| `test/serving/catalog-renderer.test.ts` | Create | Unit tests for CatalogRenderer |

## Dependencies

- **Taxonomy data in SQLite** — the `taxonomy_nodes` and `skill_taxonomy_placements` tables already exist (`src/storage/sqlite.ts:165-189`)
- **`getTaxonomyTree(rootPath?)`** — already implemented on `SQLiteStorageAdapter` (`src/storage/sqlite.ts:791`)
- **`getSkillsInTaxonomyNode(nodeId)`** — already implemented (`src/storage/sqlite.ts:835`)
- **`skill.relationships`** — already stored on the `Skill` type and persisted in `skill_relationships` table
- **Tag-based fallback** — uses `listSkills()` which is available on all storage adapters

No new external dependencies required.

## Open questions

1. **Markdown format support** — should `renderOverview()` and `renderCategory()` support markdown output in addition to XML? The existing `ViewRenderer` supports both, so consistency suggests yes, but XML is the primary agent-facing format.

2. **Caching** — should `renderOverview()` cache the taxonomy tree to avoid hitting SQLite on every `renderSystemPrompt()` call? The taxonomy changes infrequently, so a TTL-based cache (e.g., 60 seconds) would be practical.

3. **Virtual taxonomy from tags** — when generating categories from tags, should we merge semantically similar tags (e.g., "test", "testing", "tests")? This adds complexity but improves the fallback quality.
