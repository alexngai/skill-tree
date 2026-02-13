# Skill Examples

Complete examples demonstrating different skill categories and patterns.

---

## Example 1: Document Creation Skill (Category 1)

A standalone skill for generating API documentation.

```
api-docs-generator/
├── SKILL.md
├── references/
│   └── style-guide.md
└── assets/
    └── doc-template.md
```

### SKILL.md

```yaml
---
name: api-docs-generator
description: >-
  Generates consistent API documentation from code and OpenAPI specs.
  Use when user asks to "document this API", "generate API docs",
  "create endpoint documentation", or uploads .yaml/.json OpenAPI files.
metadata:
  author: api-team
  version: 1.2.0
  tags: [documentation, api, openapi]
---
```

```markdown
# API Documentation Generator

## Instructions

### Step 1: Identify API Source
Determine the documentation source:
- OpenAPI/Swagger spec file (.yaml or .json)
- Source code with route definitions
- Existing partial documentation to extend

### Step 2: Extract Endpoints
For each endpoint, capture:
- HTTP method and path
- Request parameters (path, query, body)
- Response schema and status codes
- Authentication requirements

### Step 3: Generate Documentation
Apply the style guide from `references/style-guide.md`.

For each endpoint, produce:
1. One-line description
2. Full URL with base path
3. Request example with curl
4. Response example with JSON
5. Error responses table

### Step 4: Validate
- All endpoints from source are documented
- Examples are syntactically valid
- Cross-references between related endpoints exist

## Examples

### Example: REST API with OpenAPI spec
User says: "Generate docs for this API"
Given: openapi.yaml with 5 endpoints
Result: Markdown documentation with curl examples for each endpoint

## Troubleshooting

### Missing endpoints
Cause: Spec uses $ref to external files
Solution: Resolve all $ref references before processing
```

---

## Example 2: Workflow Automation Skill (Category 2)

A skill for standardized code review workflows.

```
code-review/
├── SKILL.md
├── scripts/
│   └── check-coverage.sh
└── references/
    └── review-standards.md
```

### SKILL.md

```yaml
---
name: code-review
description: >-
  Conducts structured code reviews with consistent methodology.
  Use when user asks to "review this PR", "review my code",
  "check this for issues", or "do a code review". Covers security,
  performance, maintainability, and test coverage.
metadata:
  author: engineering
  version: 2.0.0
  tags: [code-review, quality, security]
---
```

```markdown
# Code Review

## Instructions

### Step 1: Understand the Change
1. Read the PR description or user's explanation of the change
2. Identify the affected files and their roles
3. Determine the change category: feature, bugfix, refactor, or config

### Step 2: Security Review
Check for OWASP Top 10 vulnerabilities:
- SQL injection in database queries
- XSS in user-facing output
- Authentication/authorization gaps
- Secrets or credentials in code
- Input validation at system boundaries

### Step 3: Code Quality Review
Consult `references/review-standards.md` for project-specific standards.

Check:
- Functions under 50 lines
- Clear naming conventions
- Error handling for external calls
- No dead code or commented-out blocks
- DRY violations (3+ repetitions)

### Step 4: Test Coverage
Run `scripts/check-coverage.sh` if available.

Verify:
- New code has corresponding tests
- Edge cases are covered
- Tests are meaningful (not just coverage padding)

### Step 5: Produce Review Summary
Structure the review as:
1. **Summary**: One paragraph on overall assessment
2. **Critical Issues**: Must fix before merge (security, correctness)
3. **Suggestions**: Improvements that can be addressed later
4. **Positive Notes**: What was done well

## Examples

### Example: Feature PR with 3 files changed
User says: "Review this PR"
Actions:
1. Read diff for all 3 files
2. Check for security issues in new endpoint
3. Verify test coverage for new functionality
4. Flag missing input validation
Result: Structured review with 1 critical issue and 2 suggestions
```

---

## Example 3: MCP Enhancement Skill (Category 3)

A skill that enhances a project management MCP with workflow expertise.

```
linear-sprint-planner/
├── SKILL.md
└── references/
    └── velocity-formulas.md
```

### SKILL.md

```yaml
---
name: linear-sprint-planner
description: >-
  Plans and creates sprints in Linear with best practices for agile
  teams. Use when user says "plan this sprint", "create sprint tasks",
  "set up next sprint", or "help me with sprint planning". Requires
  Linear MCP server connection.
compatibility: Requires Linear MCP server
metadata:
  author: agile-team
  version: 1.0.0
  mcp-server: linear
  tags: [linear, sprint, agile, project-management]
---
```

```markdown
# Linear Sprint Planner

## Instructions

### Step 1: Gather Sprint Context
Call Linear MCP to fetch:
1. Current project status: `linear_get_projects`
2. Backlog items: `linear_list_issues` with status "Backlog"
3. Team members: `linear_get_team_members`
4. Previous sprint velocity (see `references/velocity-formulas.md`)

### Step 2: Analyze Capacity
Calculate available capacity:
- Team members x working days x focus factor (0.7)
- Subtract known PTO or meetings
- Compare against historical velocity

### Step 3: Prioritize and Select Items
From the backlog, recommend items for the sprint:
1. Priority items first (P0, P1)
2. Dependencies resolved (blocked items excluded)
3. Total story points within capacity
4. Mix of feature work and tech debt (80/20 suggested)

Present the recommended sprint plan to the user for approval.

### Step 4: Create Sprint in Linear
After user approval:
1. Create sprint: `linear_create_cycle` with start/end dates
2. Move selected issues: `linear_update_issue` for each item
3. Assign owners based on expertise and load balancing
4. Add labels: `linear_add_label` for sprint tracking

### Step 5: Generate Sprint Summary
Create a summary with:
- Sprint goal (one sentence)
- Total story points committed
- Team member assignments
- Key risks or dependencies
- Definition of done

## Troubleshooting

### Linear MCP not connected
If "Connection refused" or tool calls fail:
1. Verify Linear MCP is connected: Settings > Extensions
2. Check API key permissions (needs read/write)
3. Test independently: "Use Linear MCP to list my projects"

### No backlog items found
Cause: Filter too restrictive or wrong project selected
Solution: List all projects first, confirm the correct one
```

---

## Example 4: Skill-Tree Programmatic Skill

For the skill-tree library, skills are structured as TypeScript objects:

```typescript
const typescriptImportFix: Skill = {
  id: "typescript-import-fix",
  name: "TypeScript ES Module Import Fix",
  version: "1.0.0",
  description: "Fix TypeScript ES module import errors by adding .js extensions",

  problem: "When using ES modules with TypeScript, relative imports fail without explicit .js extensions. The TypeScript compiler does not add extensions during compilation, causing 'Cannot find module' errors at runtime.",

  triggerConditions: [
    {
      type: "error",
      value: "Cannot find module",
      description: "Node.js module resolution failure"
    },
    {
      type: "error",
      value: "ERR_MODULE_NOT_FOUND",
      description: "ES module not found error"
    },
    {
      type: "keyword",
      value: "typescript, import, esm, module",
      description: "TypeScript module-related discussion"
    },
    {
      type: "pattern",
      value: "from ['\"]\\./.*['\"]",
      description: "Relative import without .js extension"
    }
  ],

  solution: `1. Identify all relative imports in TypeScript files
2. Add .js extension to each relative import path:
   - import { foo } from './bar'  →  import { foo } from './bar.js'
   - import { baz } from '../utils'  →  import { baz } from '../utils.js'
3. Ensure tsconfig.json has "module": "ESNext" or "Node16"
4. Ensure package.json has "type": "module"
5. Rebuild the project: npx tsc --noEmit to verify`,

  verification: "Run the application. All imports resolve without 'Cannot find module' errors. TypeScript compilation succeeds with no module-related diagnostics.",

  examples: [
    {
      scenario: "Fixing imports in a utility file",
      before: `import { helper } from './utils'\nimport { Config } from '../types'`,
      after: `import { helper } from './utils.js'\nimport { Config } from '../types.js'`
    }
  ],

  notes: "This only applies to relative imports. Package imports (from 'lodash') do not need extensions. Index files should use './dir/index.js' explicitly.",

  author: "skill-tree",
  tags: ["typescript", "esm", "modules", "imports"],
  status: "active",
  createdAt: new Date(),
  updatedAt: new Date(),
  metrics: {
    usageCount: 0,
    successRate: 0,
    feedbackScores: []
  }
};
```
