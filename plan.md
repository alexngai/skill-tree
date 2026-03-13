# Materialization Gaps — Implementation Plan

## Gap 1: `skill-tree materialize` CLI command
**File:** `src/cli/commands/materialize.ts`

Add a standalone CLI command for one-shot materialization:
```
skill-tree materialize [--paths .claude/skills,.agent/skills] [--agents-md ./AGENTS.md] [--format xml]
```
- Creates a temporary SkillBank, runs `Materializer.initialize()`, then shuts down
- Useful for CI, scripting, and manual invocation outside the programmatic API

## Gap 2: Config file integration
**Files:** `src/config/types.ts`

Add `materialization` section to `SkillTreeConfig` and `DEFAULT_CONFIG`:
```yaml
materialization:
  enabled: false
  symlink_paths: []
  agents_md_path: ""
  agents_md_format: xml
  debounce_ms: 500
```
Add to `PartialSkillTreeConfig` as well.

## Gap 3: CLI `createSkillBankFromOptions` reads materialization config
**File:** `src/cli/utils/skillbank.ts`

Update `createSkillBankFromOptions` to:
- Load the global config (already loaded in cli/index.ts)
- If `config.materialization.enabled`, pass `MaterializationConfig` to the SkillBank constructor
- This makes all CLI commands (save, import, delete) trigger materialization automatically

## Gap 4: AGENTS.md sync coordination
**File:** `src/materialization/materializer.ts`

The existing `sync` command writes full AGENTS.md. Materializer uses markers. These already don't conflict because:
- Materializer writes within `<!-- SKILLTREE_START/END -->` markers
- If no markers exist, it appends

But we should add a check: if `sync` command is used, warn if materialization is also enabled for the same path. Add a note in the `materialize` command help text.

## Gap 5: Copy mode (alternative to symlinks)
**Files:** `src/types.ts`, `src/materialization/materializer.ts`

Add `mode: 'symlink' | 'copy'` to `MaterializationConfig` (default: `'symlink'`).
- `'symlink'`: current behavior
- `'copy'`: copies the skill directory instead of symlinking. On changes, copies are refreshed. On delete, copies are removed.

## Gap 6: File watcher mode
**File:** `src/materialization/materializer.ts`

Add `watch()` / `unwatch()` methods to Materializer:
- Uses `fs.watch()` on `.skilltree/skills/` to detect file changes
- On change, re-reads the skill from storage and updates symlinks/copies + AGENTS.md
- Debounced to avoid rapid-fire events

## Gap 7: Fuzzy `read` command
**File:** `src/cli/commands/read.ts`

Enhance `read` to fall back to search when exact ID match fails:
- First try `getSkill(name)` (exact)
- If not found, try `searchSkills(name)` and use first result
- Print a note like `(matched: actual-skill-id)` so the agent knows what was resolved

## File Summary

| Action | File |
|--------|------|
| New    | `src/cli/commands/materialize.ts` |
| Edit   | `src/config/types.ts` — add materialization section |
| Edit   | `src/cli/utils/skillbank.ts` — read materialization config |
| Edit   | `src/cli/index.ts` — register materialize command |
| Edit   | `src/types.ts` — add `mode` field to MaterializationConfig |
| Edit   | `src/materialization/materializer.ts` — copy mode + watcher |
| Edit   | `src/cli/commands/read.ts` — fuzzy search fallback |
| Edit   | `test/materialization.test.ts` — new tests for copy, watcher, fuzzy |
