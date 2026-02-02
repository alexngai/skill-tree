# Multi-Agent Skill Synchronization Design

## Overview

This document explores how skill-tree can support synchronization across multiple agents and compute environments, enabling collaborative skill sharing and evolution.

## Current Architecture (What We Have)

### Existing Strengths
- **StorageAdapter interface** - Clean abstraction (Memory, Filesystem, SQLite)
- **FilesystemStorageAdapter** - YAML frontmatter + Markdown (git-friendly)
- **SkillMerger** - Field-level conflict detection with multiple strategies
- **LineageTracker** - Version history, forks, parentVersion, derivedFrom
- **Content hashing** - Change detection via contentHash
- **SyncService** - Basic GitHub pull-based sync with ETag tracking

### Current Limitations
- No push capability (pull-only from GitHub)
- No agent-to-agent sync
- No distributed conflict resolution
- No agent identity/provenance tracking
- Version history stored in `.versions/` folders (redundant with git)

---

## Proposed Architecture

### Repository Structure

```
skills-repo/
├── .git/
├── skills/
│   ├── error-handling-python/
│   │   └── SKILL.md              # YAML frontmatter + markdown
│   ├── api-rate-limiting/
│   │   └── SKILL.md
│   └── ...
├── .skillbank/
│   ├── config.yaml               # Sync settings, remote URLs
│   ├── agents/                   # Agent manifests
│   │   ├── agent-alpha.yaml
│   │   └── agent-beta.yaml
│   ├── sync-state.yaml           # Track what's synced where
│   └── conflicts/                # Unresolved conflicts
│       └── {skillId}-{timestamp}.yaml
├── taxonomy/
│   └── tree.yaml                 # Shared taxonomy
└── README.md
```

**Key insight**: Git history IS version history. No need for `.versions/` folders—each skill version is a commit.

---

## Core Interfaces

### SyncConfig

```typescript
interface SyncConfig {
  // Remote repository configuration
  remote: {
    type: 'git' | 'http' | 'custom';
    url: string;                    // git@github.com:org/skills.git
    branch?: string;                // default: 'main'
    skillsPath?: string;            // default: 'skills/'
    auth?: {
      type: 'ssh' | 'token' | 'oauth';
      // ... credentials
    };
  };

  // Agent identity
  agent: {
    id: string;                     // unique identifier (uuid or slug)
    name?: string;                  // human-readable
    environment?: string;           // 'production', 'dev', 'agent-cluster-1'
    capabilities?: string[];        // what this agent specializes in
  };

  // Sync behavior
  sync: {
    mode: 'manual' | 'on-change' | 'periodic';
    intervalMs?: number;            // for periodic mode
    pushStrategy: 'immediate' | 'batch' | 'validated-only';
    pullStrategy: 'auto-merge' | 'manual' | 'preview-first';
    branchStrategy: 'shared-main' | 'agent-branches' | 'promotion';
  };

  // Conflict resolution
  conflicts: {
    defaultStrategy: ConflictStrategy;
    fieldStrategies?: Record<keyof Skill, ConflictStrategy>;
    autoResolveThreshold?: number;  // confidence level for auto-resolve
  };
}

type ConflictStrategy =
  | 'prefer-local'
  | 'prefer-remote'
  | 'prefer-newer'
  | 'prefer-higher-version'
  | 'prefer-higher-validation'
  | 'union'           // for arrays: combine unique items
  | 'combine'         // for strings: concatenate
  | 'fork'            // create local variant
  | 'manual';         // require human intervention
```

### SyncService Interface

```typescript
interface SyncService {
  // Initialize sync (clone or configure existing repo)
  initialize(config: SyncConfig): Promise<void>;

  // Fetch remote state without applying
  fetch(): Promise<RemoteState>;

  // Pull and merge remote changes
  pull(options?: PullOptions): Promise<SyncResult>;

  // Push local changes to remote
  push(options?: PushOptions): Promise<SyncResult>;

  // Get current sync status
  status(): Promise<SyncStatus>;

  // Resolve a pending conflict
  resolveConflict(skillId: string, resolution: ConflictResolution): Promise<void>;

  // List pending conflicts
  listConflicts(): Promise<SkillConflict[]>;
}

interface PullOptions {
  skillIds?: string[];          // specific skills, or all
  force?: boolean;              // overwrite local changes
  dryRun?: boolean;             // preview only
}

interface PushOptions {
  skillIds?: string[];          // specific skills, or all
  message?: string;             // commit message
  force?: boolean;              // overwrite remote (dangerous)
  minValidationScore?: number;  // only push validated skills
}

interface SyncResult {
  pulled: SkillChange[];
  pushed: SkillChange[];
  conflicts: SkillConflict[];
  autoMerged: SkillMerge[];
  errors: SyncError[];
}

interface SyncStatus {
  lastSync: Date;
  localAhead: number;           // commits ahead of remote
  localBehind: number;          // commits behind remote
  pendingConflicts: number;
  modifiedSkills: string[];     // locally modified
  stagedSkills: string[];       // ready to push
}
```

### Skill Conflict Model

```typescript
interface SkillConflict {
  skillId: string;
  localVersion: Skill;
  remoteVersion: Skill;
  baseVersion?: Skill;          // common ancestor (3-way merge)
  conflictingFields: (keyof Skill)[];
  suggestedResolution?: Skill;  // auto-merged where possible
  confidence: number;           // 0-1, how confident in suggestion
}

interface ConflictResolution {
  strategy: 'accept-local' | 'accept-remote' | 'accept-merged' | 'custom';
  customSkill?: Skill;          // for 'custom' strategy
  fieldOverrides?: Partial<Record<keyof Skill, 'local' | 'remote'>>;
}
```

### Agent Provenance

```typescript
// Added to Skill interface
interface SkillProvenance {
  createdBy: AgentRef;
  modifiedBy: AgentRef[];
  validatedBy: AgentValidation[];
}

interface AgentRef {
  agentId: string;
  environment?: string;
  timestamp: Date;
}

interface AgentValidation {
  agentId: string;
  timestamp: Date;
  outcome: 'success' | 'failure' | 'partial';
  context?: string;             // what task was this used for
  score?: number;               // 0-1 effectiveness rating
}
```

---

## Sync Models

### Model A: Shared Main Branch

```
main ─────●─────●─────●─────●─────●
          ↑     ↑     ↑     ↑     ↑
        agent1 agent2 agent1 agent3 agent2
```

**How it works:**
- All agents push directly to main
- Conflicts resolved at push time
- First to push wins; others must pull and merge

**Pros:**
- Simple mental model
- Always up-to-date
- Single source of truth

**Cons:**
- Contention with many agents
- Fast-moving skills may conflict often
- Requires good auto-merge or frequent manual resolution

**Best for:** Small teams, low-frequency updates, high-trust environments

---

### Model B: Agent Branches + Periodic Merge

```
main ────────●───────────────●───────────────●
             │               │               │
agent-alpha ─┴──●──●──●──────┴──●──●──●──────┴──
             │
agent-beta ──┴──●──●─────●──────●──●─────●─────
```

**How it works:**
- Each agent works on their own branch
- Periodic sync to/from main (manual or scheduled)
- Agents can cherry-pick from each other

**Pros:**
- Isolation—agents don't block each other
- Can work offline for extended periods
- Review before merging to main

**Cons:**
- Merge complexity increases over time
- Divergence risk
- More branches to manage

**Best for:** Distributed teams, agents with different specializations, environments needing review gates

---

### Model C: Validation-Based Promotion

```
                                    ┌─────────────┐
                                    │   active    │  (validated by 3+ agents)
                                    └──────▲──────┘
                                           │ promote
                                    ┌──────┴──────┐
                                    │ experimental │  (validated by 1+ agent)
                                    └──────▲──────┘
                                           │ promote
┌─────────┐  ┌─────────┐  ┌─────────┐      │
│ Agent 1 │  │ Agent 2 │  │ Agent 3 │──────┘
│ (draft) │  │ (draft) │  │ (draft) │
└─────────┘  └─────────┘  └─────────┘
```

**How it works:**
- Skills created locally as `draft`
- After N successful uses → pushed as `experimental`
- After M validations across agents → promoted to `active`
- Conflicts resolved by validation score

**Promotion rules:**
```typescript
interface PromotionRules {
  draftToExperimental: {
    minLocalSuccesses: number;      // e.g., 3
    minSuccessRate: number;         // e.g., 0.7
  };
  experimentalToActive: {
    minAgentValidations: number;    // e.g., 3 different agents
    minTotalSuccesses: number;      // e.g., 10
    minSuccessRate: number;         // e.g., 0.8
  };
  deprecation: {
    maxConsecutiveFailures: number; // e.g., 5
    minFailureRate: number;         // e.g., 0.5 over last 20 uses
  };
}
```

**Pros:**
- Quality gate—only validated skills propagate
- Conflict resolution is data-driven
- Natural curation without human review

**Cons:**
- Slower propagation of new skills
- Cold-start problem for new skills
- Needs robust validation tracking

**Best for:** Production systems, quality-critical environments, large agent fleets

---

## Field-Level Merge Strategies

When two agents modify the same skill, use semantic merging instead of line-by-line:

| Field | Default Strategy | Rationale |
|-------|------------------|-----------|
| `triggerConditions` | `union` | Both agents discovered valid triggers |
| `examples` | `union` | More examples = better coverage |
| `tags` | `union` | Additive metadata |
| `solution` | `combine` or `manual` | Core content, may need review |
| `verification` | `prefer-newer` | Usually improvements |
| `metrics` | `merge-stats` | Combine usage statistics |
| `notes` | `combine` | Accumulate learnings |
| `status` | `prefer-higher` | draft < experimental < active |
| `version` | `bump` | Auto-increment on merge |

```typescript
const defaultFieldStrategies: Record<keyof Skill, ConflictStrategy> = {
  id: 'error',                    // should never conflict
  version: 'bump',                // auto-increment
  problem: 'prefer-longer',       // more detailed is better
  triggerConditions: 'union',
  solution: 'manual',             // too important to auto-merge
  verification: 'prefer-newer',
  examples: 'union',
  notes: 'combine',
  tags: 'union',
  status: 'prefer-higher',
  metrics: 'merge-stats',
  // ...
};
```

---

## Implementation Phases

### Phase 1: Git Sync Foundation
- [ ] `GitSyncAdapter` extending filesystem storage
- [ ] Basic pull/push with simple conflict detection
- [ ] Agent identity in config
- [ ] Commit message format with agent attribution

### Phase 2: Conflict Resolution
- [ ] 3-way merge using git base detection
- [ ] Field-level merge strategies
- [ ] Conflict storage and resolution workflow
- [ ] Manual conflict resolution UI/CLI

### Phase 3: Multi-Agent Coordination
- [ ] Agent branch support (Model B)
- [ ] Validation tracking and provenance
- [ ] Promotion rules (Model C)
- [ ] Cross-agent skill discovery

### Phase 4: Advanced Features
- [ ] Real-time sync via webhooks
- [ ] Peer-to-peer sync (no central repo)
- [ ] Skill request/broadcast protocol
- [ ] Distributed consensus for promotions

---

## Open Questions

1. **Git vs HTTP API**: Git gives us versioning for free but requires git client. HTTP API is more flexible but needs server infrastructure. Hybrid?

2. **Agent Identity**: UUID (guaranteed unique) vs slug (human-readable) vs cryptographic (verifiable)?

3. **Conflict Authority**: Who decides when auto-merge fails?
   - First agent to resolve wins?
   - Validation score decides?
   - Designated "curator" agents?
   - Human review queue?

4. **Fork vs Merge**: When should conflicting skills become variants vs merged?
   - Same problem, different approach → fork?
   - Incremental improvement → merge?
   - How to detect the difference?

5. **Sync Frequency**:
   - On-demand (explicit push/pull)
   - Periodic background sync
   - Event-driven (webhooks, file watchers)

6. **Offline Support**: How long can agents work offline? How to handle large divergence?

7. **Security**:
   - Should skills be signed by agents?
   - Access control (who can push to main)?
   - Audit trail requirements?

---

## Recommended Starting Point

**Phase 1 with Model A (Shared Main)** seems like the right starting point:

1. Simple mental model
2. Leverages existing FilesystemStorageAdapter
3. Git handles versioning (remove .versions/ overhead)
4. Can evolve to Model B or C later

Key first deliverables:
- `GitSyncAdapter` class
- `sync pull` / `sync push` CLI commands
- Basic field-level merge using existing `SkillMerger`
- Agent identity in skill provenance
