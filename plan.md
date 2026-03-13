# Skill Materialization Plan

## Overview

Add a **Materializer** that keeps an agent-discoverable filesystem representation in sync with the skill bank. Two features:

1. **`skill-tree read <name>`** CLI command (approach B) — outputs a skill's SKILL.md to stdout for agent activation
2. **Configurable materialization paths** (approach C) — symlinks from standard directories (`.claude/skills/`, `.agent/skills/`) into `.skilltree/skills/`, with auto-regen of AGENTS.md on skill changes

---

## Step 1: Add `MaterializationConfig` type

**File: `src/types.ts`** (add near other config interfaces)

```typescript
export interface MaterializationConfig {
  /** Enable automatic materialization on skill changes (default: false) */
  enabled: boolean;
  /** Additional directories to symlink skill dirs into (e.g. ['.claude/skills', '.agent/skills']) */
  symlinkPaths?: string[];
  /** Path to write AGENTS.md (e.g. './AGENTS.md'). If set, auto-regenerates on changes */
  agentsMdPath?: string;
  /** Format for AGENTS.md generation (default: 'xml') */
  agentsMdFormat?: 'xml' | 'markdown' | 'json';
  /** Debounce interval in ms for batch updates (default: 500) */
  debounceMs?: number;
}
```

## Step 2: Add `materialization` to `SkillBankConfig`

**File: `src/skill-bank.ts`** — extend `SkillBankConfig`:

```typescript
export interface SkillBankConfig {
  // ... existing fields ...
  /** Materialization configuration for agent-discoverable skill output */
  materialization?: MaterializationConfig;
}
```

## Step 3: Create `src/materialization/materializer.ts`

New class `Materializer` with these responsibilities:

```typescript
export class Materializer {
  constructor(
    private storage: StorageAdapter,
    private basePath: string,     // .skilltree base
    private config: MaterializationConfig
  )

  /** Initial materialization: create all symlinks + AGENTS.md */
  async initialize(): Promise<void>

  /** Called on skill:created/updated — symlink skill dir + regen AGENTS.md */
  async onSkillChanged(skillId: string): Promise<void>

  /** Called on skill:deleted — remove symlinks + regen AGENTS.md */
  async onSkillDeleted(skillId: string): Promise<void>

  /** Create/update symlink for a single skill in all configured paths */
  private async ensureSymlinks(skillId: string): Promise<void>

  /** Remove symlinks for a skill from all configured paths */
  private async removeSymlinks(skillId: string): Promise<void>

  /** Regenerate AGENTS.md (debounced) */
  private async regenerateAgentsMd(): Promise<void>

  /** Clean up stale symlinks that don't point to existing skills */
  async cleanup(): Promise<void>

  /** Tear down: remove all managed symlinks */
  async shutdown(): Promise<void>
}
```

**Symlink logic:**
- Source: `{basePath}/.skilltree/skills/{skill-id}/` (the existing storage dir)
- Target: `{symlinkPath}/{skill-id}` → symlink pointing to source
- On create/update: `fs.symlink(source, target)` (skip if already correct)
- On delete: `fs.unlink(target)` if it's a symlink pointing to our source
- On initialize: iterate all skills, ensure all symlinks exist; remove stale ones

**AGENTS.md logic:**
- Uses existing `writeAgentsMd()` from `src/agents/sync.ts`
- Debounced: multiple rapid changes coalesce into one write
- Uses a `<!-- SKILLTREE_START -->` / `<!-- SKILLTREE_END -->` marker section so it doesn't clobber other content in an existing AGENTS.md

**Windows fallback:**
- Detect platform; if Windows and symlink fails, fall back to directory junction (`fs.symlink` with `'junction'` type)

## Step 4: Wire Materializer into SkillBank

**File: `src/skill-bank.ts`**

In constructor:
- If `config.materialization?.enabled` and storage has a `basePath`, create a `Materializer` instance

In `initialize()`:
- Call `materializer.initialize()` after storage init

In `emit()`:
- On `skill:created` / `skill:updated` → `materializer.onSkillChanged(skill.id)`
- On `skill:deleted` → `materializer.onSkillDeleted(skillId)`

In `shutdown()`:
- Call `materializer.shutdown()` to clean up if desired (configurable)

## Step 5: Add `skill-tree read <name>` CLI command

**File: `src/cli/commands/read.ts`**

```typescript
export const readCommand = new Command('read')
  .description('Read a skill to stdout (for agent activation)')
  .argument('<names>', 'Skill name(s), comma-separated')
  .action(async (names: string, options, command: Command) => {
    const skillBank = await createSkillBankFromOptions(globalOpts);

    for (const name of names.split(',')) {
      const skill = await skillBank.getSkill(name.trim());
      if (!skill) {
        console.error(`Skill not found: ${name}`);
        process.exit(1);
      }

      // Output in OpenSkills-compatible format:
      // Base directory + full SKILL.md content
      const basePath = getSkillBasePath(skill.id);
      console.log(`Reading: ${skill.name}`);
      console.log(`Base directory: ${basePath}`);
      console.log('');
      console.log(serializeSkillMd(skill));  // reuse filesystem serializer
      console.log('');
      console.log(`Skill read: ${skill.name}`);
    }
  });
```

**Register in `src/cli/index.ts`** — add `readCommand` to the program.

## Step 6: Export from barrel

**File: `src/index.ts`** — export:
- `Materializer` class
- `MaterializationConfig` type

## Step 7: Tests

**File: `test/materialization.test.ts`**

Test cases:
1. **Symlink creation**: Save a skill → verify symlinks appear in configured paths
2. **Symlink removal**: Delete a skill → verify symlinks removed
3. **AGENTS.md generation**: Save a skill → verify AGENTS.md regenerated with new skill
4. **AGENTS.md marker section**: Existing AGENTS.md content preserved outside markers
5. **Debounce**: Rapid saves → only one AGENTS.md write
6. **Cleanup**: Stale symlinks from deleted skills are removed on initialize
7. **Read command**: `read` outputs correct SKILL.md format to stdout
8. **Memory storage**: Materialization gracefully disabled (no basePath)

---

## File Summary

| Action | File |
|--------|------|
| New | `src/materialization/materializer.ts` |
| New | `src/cli/commands/read.ts` |
| New | `test/materialization.test.ts` |
| Edit | `src/types.ts` — add `MaterializationConfig` |
| Edit | `src/skill-bank.ts` — add config field, wire materializer |
| Edit | `src/cli/index.ts` — register `readCommand` |
| Edit | `src/index.ts` — export new types/classes |

## Decisions for Review

1. **Marker strategy**: Use `<!-- SKILLTREE_START -->` / `<!-- SKILLTREE_END -->` markers in AGENTS.md to own our section — this avoids clobbering OpenSkills-managed content. If no existing file, write the full file.

2. **Symlinks vs copies**: Symlinks by default (single source of truth). Avoids duplication, easy cleanup. Falls back to junction on Windows.

3. **Debounce default**: 500ms — fast enough to feel instant, slow enough to batch rapid imports.

4. **Shutdown behavior**: Symlinks are left in place by default (they're useful even when the process isn't running). Optional `cleanup()` method to remove them.

5. **AGENTS.md format**: Default to XML (matches OpenSkills convention and Claude Code's native format), configurable to markdown/json.
