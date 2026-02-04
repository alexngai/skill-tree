# Skill-Tree Codebase Review

This document identifies incoherencies, bugs, and testing gaps in the skill-tree codebase.

## Executive Summary

The skill-tree codebase has **well-structured modular architecture** with clear separation of concerns, but suffers from **parallel development of systems that were never fully integrated**. The main issues are:

1. **Learning system disconnected from extraction** - Two paths to create skills that don't share code
2. **Non-skill learning kinds silently dropped** - Only `skill` kind is processed, others ignored
3. **Anti-patterns not persisted** - Lost on restart
4. **Fork lineage incomplete** - Source skills don't track their forks
5. **Serving metadata never populated** - Features defined but not used
6. **Significant test gaps** - MCP module untested, CLI incomplete

---

## Critical Bugs

### 1. Unhandled Promise Rejection
**File:** `src/cli/commands/config.ts:113-122`
```typescript
import('child_process').then(({ spawn }) => {
  const child = spawn(editor, [configPath], { stdio: 'inherit', shell: true });
  child.on('exit', (code) => { process.exit(code || 0); });
});
// Missing .catch() - unhandled promise rejection if import fails
```
**Fix:** Add `.catch()` handler.

### 2. Potential Undefined Array Access
**File:** `src/matching/embeddings.ts:122` and `174`
```typescript
async embed(text: string): Promise<number[]> {
  const embeddings = await this.embedBatch([text]);
  return embeddings[0];  // Could be undefined if embeddings is empty
}
```
**Fix:** Add bounds checking: `if (!embeddings.length) throw new Error('...')`

### 3. Learning Kinds Silently Dropped
**File:** `src/skill-bank.ts:594-600`
```typescript
for (const candidate of result.candidates) {
  if (candidate.content.kind === 'skill') {  // Only handles 'skill'
    const skill = await this.promoteToSkill(candidate);
    learnResult.skillsCreated++;
  }
  // TODO: Handle other kinds (strategy, pattern, error-fix)
}
// Other kinds are silently ignored - no warning, no storage
```
**Impact:** 75% of learning candidate types are discarded without trace.

### 4. Unsafe Type Assertion
**File:** `src/learning/providers/naive.ts:62`
```typescript
llmProvider: config?.llmProvider ?? null as unknown as LLMProvider,
```
**Fix:** Handle null case explicitly or make optional.

---

## User Story Incoherencies

### User Story 1: Extract Skills from Sessions

| Issue | Location | Severity |
|-------|----------|----------|
| Three separate extraction entry points with inconsistent return types | `skill-bank.ts:292-374` | Medium |
| Learning providers extract 4 kinds but only `skill` is processed | `skill-bank.ts:599` | High |
| Quality gate handling inconsistent between extractors | `extraction/automatic.ts:123`, `extraction/manual.ts:43` | Low |

**Recommendation:** Unify extraction APIs and implement handlers for all learning kinds.

### User Story 2: Store and Retrieve Skills

| Issue | Location | Severity |
|-------|----------|----------|
| No storage backend migration path | `storage/*` | Medium |
| Anti-patterns stored in-memory, lost on restart | `skill-bank.ts:139-141` | High |
| Fork relationships not recorded in source skill | `versioning/lineage.ts:124` | High |

**Recommendation:** Add anti-pattern persistence to StorageAdapter interface.

### User Story 3: Find Relevant Skills

| Issue | Location | Severity |
|-------|----------|----------|
| Dual incompatible APIs (MatchContext vs query string) | `skill-bank.ts:940-1002` | Medium |
| Semantic matching not used during extraction for dedup | `extraction/automatic.ts:62-160` | Medium |
| Embedding fields hardcoded, missing `solution` field | `matching/matcher.ts:29-35` | Low |

**Recommendation:** Consolidate matching APIs and add deduplication during extraction.

### User Story 4: Skills Evolve Over Time

| Issue | Location | Severity |
|-------|----------|----------|
| `forkSkill()` doesn't update source skill's forks array | `versioning/lineage.ts:91-127` | High |
| Storage adapter doesn't support updating lineage | `versioning/lineage.ts:124` (comment) | High |
| Rollback doesn't preserve version history | `versioning/lineage.ts:223-261` | Medium |

**Recommendation:** Implement bidirectional fork tracking.

### User Story 5: Learn from Sessions

| Issue | Location | Severity |
|-------|----------|----------|
| Two completely different extraction paths (direct vs learning) | `skill-bank.ts:292-374` vs `389-631` | High |
| Outcome feedback doesn't propagate across providers | `skill-bank.ts:533-576` | Medium |
| CognitiveCoreProvider requires complex factory setup | `learning/providers/cognitive-core.ts` | Low |

**Recommendation:** Unify extraction and learning pipelines.

### User Story 6: Use Skills in Agent

| Issue | Location | Severity |
|-------|----------|----------|
| Serving metadata (`autoExpand`, `tokenEstimate`) never populated | `types.ts:64-81` | High |
| Activation system not integrated with SkillBank | `hooks/activation.ts:43-88` | High |
| Expansion triggers defined but never evaluated | `types.ts:86-98` | High |
| No automatic loadout from extracted skills | `serving/loadout-compiler.ts` | Medium |

**Recommendation:** Wire activation into extraction pipeline; populate serving metadata.

---

## Type Safety Issues

The codebase has **11 locations** using unsafe `as any` casts:

| File | Line | Pattern |
|------|------|---------|
| `services/indexer.ts` | 384, 539, 715 | `(this.skillBank as any).storage` |
| `services/sync.ts` | 114, 144 | `(storage as any).getSyncStates()` |
| `skill-bank.ts` | 1090 | `(this.storage as any).placeInTaxonomy()` |
| `sync/git-sync-adapter.ts` | 494, 496, 688, 818 | Property assignments via cast |
| `adapters/generic.ts` | 294 | `(turn as any)[key] = value` |

**Recommendation:** Define proper interfaces for optional capabilities:
```typescript
interface TaxonomyStorage extends StorageAdapter {
  placeInTaxonomy(skillId: string, taxonomy: SkillTaxonomy): Promise<void>;
}

function hasTaxonomySupport(storage: StorageAdapter): storage is TaxonomyStorage {
  return 'placeInTaxonomy' in storage;
}
```

---

## Testing Gaps

### Untested Modules

| Module | Files | Lines | Test Status |
|--------|-------|-------|-------------|
| **MCP** | 6 files | 866 lines | **0% coverage** |
| CLI (partial) | 15 commands | ~1200 lines | 67% coverage (5 untested) |

### Missing CLI Command Tests
- `config` - No tests
- `diff` - No tests
- `rollback` - No tests
- `sync` - No tests
- `versions` - No tests

### Missing Test Scenarios

1. **Concurrency & Race Conditions**
   - Parallel skill modifications
   - Concurrent sync operations
   - Simultaneous metric updates

2. **Error Handling**
   - Network failures in sync
   - Storage permission errors
   - Malformed data recovery

3. **Boundary Conditions**
   - Very long skill names (10KB+)
   - Extreme version numbers
   - Empty trajectories
   - 1000+ skills stress test

### Test Quality Issues
- Some tests use loose assertions (`assertTrue(true)`)
- Shared state between tests
- Missing cleanup in filesystem/database tests

---

## Disconnected Systems

The codebase has several systems that exist but aren't wired together:

### 1. Hooks System (`src/hooks/`)
- HookRegistry defined but not used by extractors
- ActivationManager standalone, not integrated with SkillBank
- No automatic skill extraction on session completion

### 2. Composition System (`src/composer/`)
- SkillComposer exists but not integrated
- DependencyGraph separately managed
- No auto-composition during extraction

### 3. Validation System (`src/validation/`)
- SkillValidator exists
- Not called by extractors (only optional quality gates)
- Separate from learning pipeline

### 4. MCP Integration (`src/mcp/`)
- Tools defined but server not integrated
- Dynamic tool registration not tested
- Handler framework incomplete

---

## Recommended Prioritization

### P0 - Critical (Fix First)
1. Add `.catch()` for unhandled promise in `config.ts`
2. Add bounds checking in `embeddings.ts`
3. Implement handlers for non-skill learning kinds
4. Persist anti-patterns to storage

### P1 - High Priority
1. Wire ActivationManager into SkillBank
2. Populate serving metadata during extraction
3. Implement fork tracking in source skills
4. Add MCP module tests

### P2 - Medium Priority
1. Replace `as any` casts with proper types
2. Consolidate matching APIs
3. Unify extraction and learning pipelines
4. Complete CLI command tests

### P3 - Lower Priority
1. Add concurrency tests
2. Implement storage migration
3. Add stress tests
4. Document configuration precedence

---

## Architecture Improvement Recommendations

### 1. Unify Learning and Extraction

```typescript
// Current: Two paths
extractManual(trajectory) → ExtractionResult → saveSkill()
learnFrom(trajectory) → AnalyzeResult → processAnalyzeResult() → promoteToSkill()

// Proposed: Single pipeline
extractSkills(trajectory) → LearningCandidate[] → promote() → Skill → saveSkill()
```

### 2. Formalize Provider Contracts

```typescript
interface ImmediateProvider extends LearningProvider {
  analyze(trajectory): AnalyzeResult;  // Always non-empty
}

interface AccumulatingProvider extends LearningProvider {
  analyze(trajectory): AnalyzeResult;  // May be empty
  flush(): AnalyzeResult;  // Returns accumulated
  readonly pendingCount: number;
}
```

### 3. Extend StorageAdapter for Optional Features

```typescript
interface StorageAdapter {
  // Required methods
  saveSkill(): Promise<void>;
  getSkill(): Promise<Skill | null>;
  // ...
}

interface ExtendedStorageAdapter extends StorageAdapter {
  // Optional capabilities
  placeInTaxonomy?(skillId: string, taxonomy: SkillTaxonomy): Promise<void>;
  saveAntiPatterns?(skillId: string, patterns: AntiPattern[]): Promise<void>;
  getAntiPatterns?(skillId: string): Promise<AntiPattern[]>;
}
```

### 4. Integrate Activation with SkillBank

```typescript
class SkillBank {
  private activationManager: ActivationManager;

  constructor(config: SkillBankConfig) {
    this.activationManager = new ActivationManager(this);
    this.on('skill:created', (skill) => {
      this.activationManager.registerSkill(skill);
    });
  }
}
```

---

## Conclusion

The skill-tree codebase has solid foundations with good modular architecture. The main issues stem from **parallel development of systems that haven't been integrated**. The extraction, learning, serving, and activation systems each work independently but lack the "last mile" connectors that would make them a coherent whole.

Priority should be given to:
1. Fixing the critical bugs (promise handling, array bounds, type safety)
2. Implementing the TODO for non-skill learning kinds
3. Persisting anti-patterns
4. Wiring activation into the main flow
5. Adding tests for MCP and remaining CLI commands

Estimated effort to address all P0+P1 issues: Would require systematic refactoring of the learning pipeline and activation integration.
