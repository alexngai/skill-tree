# Learning Providers

Learning providers extract reusable knowledge (skills, strategies, patterns) from agent trajectories. They implement the `LearningProvider` interface and can be registered with `SkillBank`.

## Available Providers

### NaiveLearningProvider

A simple provider that uses heuristic extraction without requiring external dependencies.

```typescript
import { createNaiveProvider } from 'skill-tree';

const provider = createNaiveProvider({
  minConfidence: 0.5,
  creditStrategy: 'simple',
});

const result = await provider.analyze(trajectory);
```

**Capabilities:**
- `accumulating: false` - Returns candidates immediately
- `feedbackEnabled: false` - No outcome feedback
- `persistent: false` - No state persistence

### CognitiveCoreProvider

An advanced provider that adapts [cognitive-core](../../references/cognitive-core/README.md) (Atlas) for batch learning with cross-trajectory pattern detection.

**Capabilities:**
- `accumulating: true` - Batches trajectories before extraction
- `feedbackEnabled: true` - Supports outcome recording for refinement
- `persistent: true` - Persists state via MemorySystem
- `minTrajectories: 5` - Default batch threshold

## CognitiveCoreProvider

### Overview

The `CognitiveCoreProvider` uses dependency injection to integrate with cognitive-core's learning pipeline. This design allows skill-tree to remain decoupled while leveraging cognitive-core's advanced extraction capabilities.

### Installation

cognitive-core is not bundled with skill-tree. You must install it separately:

```bash
npm install @atlas/core
```

### Usage

```typescript
import { createSkillBank, createCognitiveCoreProvider } from 'skill-tree';
import {
  createMemorySystem,
  createLearningPipeline,
  createTrajectory,
  createTask,
  createStep,
} from '@atlas/core';

// Create the provider with cognitive-core factory
const provider = createCognitiveCoreProvider({
  storagePath: './.cognitive-core',
  minTrajectories: 5,
  factory: {
    createMemorySystem,
    createLearningPipeline,
    createTrajectory,
    createTask,
    createStep,
  },
});

// Register with SkillBank
const skillBank = createSkillBank({ storage: { type: 'memory' } });
await skillBank.initialize();
skillBank.registerLearningProvider(provider);

// Extract learnings
const result = await skillBank.extractLearnings(trajectory, {
  provider: 'cognitive-core',
});
```

### Configuration

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `storagePath` | `string` | `./.cognitive-core` | Directory for persistent state |
| `minTrajectories` | `number` | `5` | Trajectories before batch extraction |
| `deduplicationThreshold` | `number` | `0.85` | Similarity threshold for deduplication |
| `creditStrategy` | `'simple' \| 'contribution'` | `'simple'` | How to assign credit to steps |
| `convertToReAct` | `boolean` | `true` | Convert turns to ReAct format |

### How It Works

1. **Trajectory Conversion**: Skill-tree `Turn[]` format is converted to cognitive-core's ReAct `Step[]` format:
   - Assistant turns become steps with `thought`, `action`, `observation`
   - Tool calls are formatted as actions
   - Tool results become observations

2. **Accumulation**: Trajectories accumulate until `minTrajectories` threshold is reached, enabling cross-trajectory pattern detection.

3. **Batch Extraction**: When threshold is reached (or `flush()` is called), cognitive-core's learning pipeline extracts playbooks.

4. **Playbook Conversion**: Playbooks are converted to `LearningCandidate` with appropriate content types:
   - Error triggers → `error-fix` kind
   - Strategy keywords → `strategy` kind
   - Pattern situations → `pattern` kind
   - Default → `skill` kind

5. **Outcome Feedback**: When candidates are applied, success/failure can be recorded to refine future extractions.

### API

#### `analyze(trajectory, options?): Promise<AnalyzeResult>`

Analyze a single trajectory. Accumulates internally and returns candidates when batch threshold is reached.

```typescript
const result = await provider.analyze(trajectory, {
  forceImmediate: true,  // Bypass accumulation
  minConfidence: 0.7,    // Filter low-confidence candidates
  kinds: ['skill', 'error-fix'],  // Filter by kind
  turnRange: [5, 15],    // Analyze specific turns
  context: 'React project',  // Additional context
});
```

#### `analyzeBatch(trajectories, options?): Promise<AnalyzeResult>`

Analyze multiple trajectories together. Always triggers batch extraction.

```typescript
const result = await provider.analyzeBatch(trajectories);
console.log(`Extracted ${result.candidates.length} candidates`);
```

#### `flush(options?): Promise<AnalyzeResult>`

Force extraction from accumulated trajectories.

```typescript
const result = await provider.flush();
```

#### `recordOutcome(feedback): Promise<OutcomeResult>`

Record success/failure when a candidate is applied.

```typescript
const result = await provider.recordOutcome({
  candidateId: 'playbook-123',
  trajectoryId: 'session-456',
  success: false,
  context: 'React 18 project',
  failureMode: 'Deprecated API used',
});
```

#### `isDuplicate(candidate, existing): boolean`

Check if a candidate is a duplicate of existing candidates.

#### `computeSimilarity(a, b): number`

Compute similarity (0-1) between two candidates.

### AnalyzeResult

```typescript
interface AnalyzeResult {
  candidates: LearningCandidate[];  // New learnings
  updates?: CandidateUpdate[];      // Confidence adjustments
  demotions?: CandidateDemotion[];  // Low-performing candidates
  antiPatterns?: AntiPattern[];     // Patterns to avoid
  providerState?: {
    pendingCount: number;           // Accumulated trajectories
    readyForFlush: boolean;         // Threshold reached
  };
  metadata?: {
    trajectoriesAnalyzed: number;
    durationMs: number;
  };
}
```

### Learning Kinds

The provider infers the appropriate `LearningKind` from playbook content:

| Kind | Content Type | Inferred When |
|------|--------------|---------------|
| `skill` | `SkillContent` | Default for actionable knowledge |
| `strategy` | `StrategyContent` | Contains "approach", "strategy", "when you see" |
| `pattern` | `PatternContent` | Situations mention "pattern" |
| `error-fix` | `ErrorFixContent` | Triggers contain error codes (e.g., `TS2307`) |

### Integration with SkillBank

```typescript
// Register provider
skillBank.registerLearningProvider(provider);

// Extract with specific provider
const result = await skillBank.extractLearnings(trajectory, {
  provider: 'cognitive-core',
  forceImmediate: true,
});

// Flush all accumulating providers
await skillBank.flushProviders();

// Record outcome
await skillBank.recordOutcome('cognitive-core', {
  candidateId: 'playbook-123',
  trajectoryId: trajectory.sessionId,
  success: true,
});

// Promote candidate to skill
if (result.candidates.length > 0) {
  const skill = await skillBank.promoteToSkill(result.candidates[0], {
    initialVersion: '1.0.0',
  });
}
```

## Creating Custom Providers

Implement the `LearningProvider` interface:

```typescript
import type { LearningProvider, AnalyzeResult, AnalyzeOptions } from 'skill-tree';

class MyProvider implements LearningProvider {
  readonly name = 'my-provider';
  readonly description = 'My custom learning provider';
  readonly capabilities = {
    accumulating: false,
    feedbackEnabled: false,
    persistent: false,
  };

  async analyze(trajectory, options?: AnalyzeOptions): Promise<AnalyzeResult> {
    // Your extraction logic here
    return { candidates: [] };
  }

  isDuplicate(candidate, existing) {
    return existing.some(e => e.id === candidate.id);
  }

  computeSimilarity(a, b) {
    // Your similarity logic
    return 0;
  }
}
```

## Type Exports

The module exports cognitive-core interface types for dependency injection:

```typescript
import type {
  CognitiveCoreFactory,
  CognitiveCoreProviderOptions,
  CCStep,
  CCTask,
  CCOutcome,
  CCTrajectory,
  CCPlaybook,
  CCProcessResult,
  CCBatchResult,
  CCLearningPipeline,
  CCPlaybookLibrary,
  CCMemorySystem,
} from 'skill-tree';
```
