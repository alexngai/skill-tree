# Skill-Tree Integration Implementation Plan

This document tracks the implementation of system integrations identified in the codebase review.

## Overview

The skill-tree codebase has several well-designed systems that were never integrated:
- Hooks/Activation system
- Serving layer (SkillGraphServer, LoadoutCompiler)
- Learning pipeline (vs Extraction)
- Validation system
- Composition system

This plan addresses these gaps systematically.

---

## Progress Summary

| Phase | Description | Status | Progress |
|-------|-------------|--------|----------|
| 1 | Event System Unification | 🟡 In Progress | 3/5 |
| 2 | Session/Agent Model | 🟡 In Progress | 3/5 |
| 3 | Learning Candidate Storage | 🟢 Complete | 7/7 |
| 4 | Validation Integration | 🔴 Not Started | 0/5 |
| 5 | Serving Layer Decoupling | 🔴 Not Started | 0/7 |
| 6 | Composition Integration | 🔴 Not Started | 0/5 |
| 7 | Bug Fixes | 🟢 Mostly Complete | 3/4 |

---

## Phase 1: Event System Unification

**Goal:** Migrate from EventEmitter to HookRegistry as single event system

**Decision:** HookRegistry has more features (async, priorities, cancellation, filtering, metrics) and should be the unified system.

### Tasks

- [x] **1.1** Add missing event types to `HookEvent`
  - File: `src/hooks/types.ts`
  - Added: `skill:created`, `skill:updated`, `skill:deprecated`, `skill:deleted`, `validation:*`, `composition:*`

- [x] **1.2** Add `HookRegistry` to SkillBank constructor
  - File: `src/skill-bank.ts`
  - Added optional `hookRegistry` to config, creates default if not provided

- [x] **1.3** Bridge `emit()` to also execute `hookRegistry.execute()`
  - File: `src/skill-bank.ts`
  - Kept legacy `emit()` for backward compatibility, also fires hooks asynchronously
  - Added `mapEventToHook()` and `buildHookContext()` helper methods

- [ ] **1.4** Create `on()`/`off()` wrappers that register hooks internally
  - File: `src/skill-bank.ts`
  - Maintain backward compatibility for existing consumers
  - Note: Current implementation keeps both systems; wrappers would unify them

- [ ] **1.5** Update tests to use hook-based event listening
  - File: `test/skillbank-events.test.ts`

**Dependencies:** None (foundational)

---

## Phase 2: Session/Agent Model

**Goal:** Associate sessions with agents for attribution and tracking

**Decision:** Sessions should be associated with the agent using them at the time.

### Tasks

- [x] **2.1** Add `SessionConfig` interface with `agentId`
  - File: `src/hooks/types.ts`
  - Fields: `sessionId?`, `agentId` (required), `agentName?`, `agentMetadata?`

- [x] **2.2** Update `ActivationManager.startSession()` signature
  - File: `src/hooks/activation.ts`
  - Accept `SessionConfig` or string for backward compatibility

- [x] **2.3** Add agent context to `ActivationState`
  - File: `src/hooks/activation.ts`
  - Track `currentAgentId`, `agentMetadata`
  - Added `getCurrentAgentId()` and `getAgentMetadata()` methods

- [ ] **2.4** Flow agent context through to extracted skills
  - File: `src/skill-bank.ts`
  - Add agent attribution to skill metadata

- [ ] **2.5** Add agent-level metrics tracking
  - File: `src/metrics/tracker.ts`
  - Track usage per agent

**Dependencies:** Phase 1 (uses unified events)

---

## Phase 3: Learning Candidate Storage

**Goal:** Persist all 4 learning kinds with lifecycle management

**Decision:** Store candidates as their own data structure, separate from skills until promoted.

### Tasks

- [x] **3.1** Add persistence fields to `LearningCandidate`
  - File: `src/learning/types.ts`
  - Added: `createdAt`, `updatedAt`, `status`, `promotedToSkillId?`, `rejectionReason?`

- [x] **3.2** Add candidate methods to `StorageAdapter` interface
  - File: `src/types.ts`
  - Added: `saveCandidate()`, `getCandidate()`, `listCandidates()`, `updateCandidateStatus()`, `deleteCandidate()`
  - Added: `LearningCandidateRecord`, `CandidateFilter`, `AntiPatternRecord` types

- [x] **3.3** Implement in `MemoryStorageAdapter`
  - File: `src/storage/base.ts`
  - Implemented all candidate and anti-pattern methods

- [x] **3.4** Implement in `FilesystemStorageAdapter`
  - File: `src/storage/filesystem.ts`
  - Structure: `.skilltree/candidates/{id}.json`, `.skilltree/anti-patterns/{skillId}.json`

- [x] **3.5** Implement handlers for `strategy`, `pattern`, `error-fix` in `processAnalyzeResult()`
  - File: `src/skill-bank.ts`
  - Non-skill kinds stored as candidates via `storeCandidateForReview()`

- [x] **3.6** Add `reviewCandidates()`, `promoteCandidate()`, `rejectCandidate()` to SkillBank
  - File: `src/skill-bank.ts`
  - Added: `listCandidates()`, `getCandidate()`, `promoteCandidate()`, `rejectCandidate()`, `deleteCandidate()`

- [x] **3.7** Add anti-pattern persistence
  - Files: `src/skill-bank.ts`, `src/storage/*.ts`
  - Anti-patterns now persisted via `saveAntiPatterns()` when storage supports it

**Dependencies:** None (can parallel with Phase 1-2)

---

## Phase 4: Validation Integration

**Goal:** Wire SkillValidator into extraction pipeline (advisory mode)

**Decision:** Validation should be advisory (not blocking) by default, with optional blocking mode.

### Tasks

- [ ] **4.1** Add `SkillValidator` to SkillBank constructor (optional)
  - File: `src/skill-bank.ts`
  - Add to config, create if validation enabled

- [ ] **4.2** Call `validateSkill()` after extraction (non-blocking)
  - File: `src/skill-bank.ts`
  - Run validation, store result, don't block save

- [ ] **4.3** Store `ValidationResult` in skill metadata
  - Files: `src/types.ts`, `src/skill-bank.ts`
  - Add `lastValidation?: ValidationResult` to skill

- [ ] **4.4** Emit `validation:completed` event via hooks
  - File: `src/skill-bank.ts`
  - Use unified hook system from Phase 1

- [ ] **4.5** Add blocking mode config option
  - File: `src/types.ts`
  - `validationMode: 'advisory' | 'blocking'`

**Dependencies:** Phase 1 (uses unified events)

---

## Phase 5: Serving Layer Decoupling

**Goal:** Clean interface between SkillBank and SkillGraphServer

**Decision:** SkillGraphServer should be standalone with clean coupling points via interfaces.

### Tasks

- [ ] **5.1** Create `SkillStorageView` interface
  - File: `src/serving/storage-view.ts` (new)
  - Minimal read-only view for serving layer

- [ ] **5.2** Create `ServingEventBridge` interface
  - File: `src/serving/event-bridge.ts` (new)
  - Bidirectional event flow

- [ ] **5.3** Update `SkillGraphServer` constructor
  - File: `src/serving/graph-server.ts`
  - Accept view + bridge instead of full storage

- [ ] **5.4** Update `LoadoutCompiler` to use `SkillStorageView`
  - File: `src/serving/loadout-compiler.ts`

- [ ] **5.5** Add `createServingLayer()` factory to SkillBank
  - File: `src/skill-bank.ts`
  - Creates properly wired SkillGraphServer

- [ ] **5.6** Wire events bidirectionally
  - File: `src/skill-bank.ts`
  - SkillBank events → Serving, Serving events → SkillBank

- [ ] **5.7** Populate `SkillServingMetadata` during extraction
  - Files: `src/extraction/*.ts`
  - Currently defined but never populated

**Dependencies:** Phase 1 (uses unified events)

---

## Phase 6: Composition Integration

**Goal:** Suggest (not auto-create) skill compositions

**Decision:** Composition should be suggested for user review, not automatic.

### Tasks

- [ ] **6.1** Add `SkillComposer` to SkillBank (optional)
  - File: `src/skill-bank.ts`
  - Add to config, create if composition enabled

- [ ] **6.2** Call `suggestCompositions()` after skill creation
  - File: `src/skill-bank.ts`
  - Generate suggestions, don't auto-create

- [ ] **6.3** Add `composition:suggested` event type
  - File: `src/hooks/types.ts`
  - Include suggestions in event payload

- [ ] **6.4** Store suggestions (not auto-create)
  - File: `src/skill-bank.ts`
  - Persist for later review

- [ ] **6.5** Add `approveComposition()` method
  - File: `src/skill-bank.ts`
  - User explicitly approves to create compound skill

**Dependencies:** Phase 1 (uses unified events), Phase 5 (clean interfaces)

---

## Phase 7: Bug Fixes

**Goal:** Fix critical bugs identified in review

**Note:** Can be done in parallel with other phases.

### Tasks

- [x] **7.1** Add `.catch()` to dynamic import
  - File: `src/cli/commands/config.ts:113`
  - Unhandled promise rejection

- [x] **7.2** Add bounds check for `embeddings[0]`
  - File: `src/matching/embeddings.ts:122,174`
  - Could return undefined

- [ ] **7.3** Replace `as any` casts with proper types
  - Files: `src/services/indexer.ts`, `src/services/sync.ts`, `src/skill-bank.ts`, `src/sync/git-sync-adapter.ts`, `src/adapters/generic.ts`
  - 11 locations total

- [x] **7.4** Fix `null as unknown as LLMProvider`
  - File: `src/learning/providers/naive.ts:62`
  - Unsafe type assertion

**Dependencies:** None

---

## Dependency Graph

```
Phase 7 (Bug Fixes) ─────────────────────────────────────────┐
                                                             │
Phase 1 (Events) ─────┬──────────────────────────────────────┤
                      │                                      │
                      ├─→ Phase 2 (Sessions)                 │
                      │                                      │
                      ├─→ Phase 4 (Validation)               │
                      │                                      │
                      └─→ Phase 5 (Serving) ─→ Phase 6 (Composition)
                                                             │
Phase 3 (Candidates) ────────────────────────────────────────┘
```

**Recommended execution order:**
1. Start Phase 1, Phase 3, Phase 7 in parallel
2. Phase 2 after Phase 1 completes
3. Phase 4 and Phase 5 after Phase 1 completes (can parallel)
4. Phase 6 after Phase 5 completes

---

## Design Decisions Log

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Event system | HookRegistry | More features (async, priorities, cancellation, filtering) |
| Session ownership | Agent-associated | Sessions need attribution for tracking and serving |
| Candidate storage | Separate from skills | Candidates have lifecycle (pending/promoted/rejected) |
| Validation mode | Advisory default | Don't block skill creation, surface recommendations |
| SkillGraphServer | Standalone | Clean separation, own config and state |
| Composition | Suggested | Avoid noise from auto-composition |

---

## Notes

- All phases should include appropriate test updates
- Backward compatibility should be maintained where possible
- Each phase should be independently deployable
