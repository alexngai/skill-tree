/**
 * Basic usage example for skill-tree
 *
 * This example demonstrates:
 * - Creating a SkillBank
 * - Saving and managing skills
 * - Version management
 * - Serving layer with loadouts
 * - Event handling
 */

import {
  createSkillBank,
  type Skill,
} from '../src/index.js';

// Helper to create a skill object
function makeSkill(overrides: Partial<Skill> & { id: string; name: string }): Skill {
  return {
    version: '1.0.0',
    description: '',
    problem: '',
    triggerConditions: [],
    solution: '',
    verification: '',
    examples: [],
    author: 'example',
    tags: [],
    createdAt: new Date(),
    updatedAt: new Date(),
    status: 'active',
    metrics: { usageCount: 0, successRate: 0, feedbackScores: [] },
    ...overrides,
  };
}

async function main() {
  // ==========================================================================
  // 1. Initialize SkillBank with filesystem storage
  // ==========================================================================
  console.log('1. Creating SkillBank...');

  const skillBank = createSkillBank({
    storage: { basePath: './skills' },
  });

  await skillBank.initialize();
  console.log('   SkillBank initialized!\n');

  // ==========================================================================
  // 2. Save skills
  // ==========================================================================
  console.log('2. Saving skills...');

  await skillBank.saveSkill(makeSkill({
    id: 'typescript-esm-import-fix',
    name: 'TypeScript ESM Import Fix',
    description: 'Fix TypeScript ES module import errors by adding .js extension',
    problem: 'TypeScript with ES modules requires explicit .js extensions in imports',
    solution: 'Add .js extension to all relative imports, even for .ts files.',
    verification: 'Run tsc --noEmit to verify no import errors',
    tags: ['typescript', 'esm', 'imports'],
  }));

  await skillBank.saveSkill(makeSkill({
    id: 'git-rebase-conflict',
    name: 'Git Rebase Conflict Resolution',
    description: 'Resolve conflicts during git rebase',
    problem: 'Merge conflicts during rebase',
    solution: 'Fix conflicts file by file, then git add and git rebase --continue.',
    tags: ['git', 'rebase'],
  }));

  console.log('   Saved 2 skills\n');

  // ==========================================================================
  // 3. List and search skills
  // ==========================================================================
  console.log('3. Listing skills...');

  const allSkills = await skillBank.listSkills();
  console.log(`   Total skills: ${allSkills.length}`);

  const tsSkills = await skillBank.searchSkills('typescript');
  console.log(`   TypeScript skills: ${tsSkills.length}\n`);

  // ==========================================================================
  // 4. Version management
  // ==========================================================================
  console.log('4. Creating new version...');

  const updatedSkill = await skillBank.createVersion(
    'typescript-esm-import-fix',
    {
      solution: 'Add .js extension to relative imports.\n\nAlternatively, configure tsconfig.json with "moduleResolution": "bundler".',
    },
    {
      bumpType: 'minor',
      changelog: 'Added alternative solution using bundler module resolution',
    }
  );

  console.log(`   New version: ${updatedSkill.version}`);
  console.log(`   Parent version: ${updatedSkill.parentVersion}`);

  const history = await skillBank.getVersionHistory('typescript-esm-import-fix');
  console.log(`   Version history: ${history.map((v) => v.version).join(', ')}\n`);

  // ==========================================================================
  // 5. Fork a skill
  // ==========================================================================
  console.log('5. Forking skill for React projects...');

  const forkedSkill = await skillBank.forkSkill('typescript-esm-import-fix', {
    newId: 'react-typescript-esm-import-fix',
    newName: 'React TypeScript ESM Import Fix',
    reason: 'Specialized version for React/Next.js projects',
  });

  console.log(`   Forked: ${forkedSkill.name}`);
  console.log(`   Derived from: ${forkedSkill.derivedFrom?.join(', ')}\n`);

  // ==========================================================================
  // 6. Serving layer
  // ==========================================================================
  console.log('6. Creating serving layer...');

  const { server } = await skillBank.createServingLayer({
    maxExpanded: 5,
  });

  await server.setLoadoutForTask('Fix TypeScript import error in ESM project');
  const view = server.agentListLoadout();
  console.log(`   Loadout skills: ${view.available.length}`);
  console.log(`   System prompt length: ${server.renderSystemPrompt().length} chars\n`);

  // ==========================================================================
  // 7. Event handling
  // ==========================================================================
  console.log('7. Setting up event handlers...');

  const unsubscribe = skillBank.on((event) => {
    console.log(`   Event: ${event.type}`);
  });

  await skillBank.deprecateSkill('git-rebase-conflict');
  unsubscribe();

  // ==========================================================================
  // 8. Statistics
  // ==========================================================================
  console.log('\n8. Skill bank statistics...');

  const stats = await skillBank.getStats();
  console.log(`   Total skills: ${stats.totalSkills}`);
  console.log(`   Active: ${stats.byStatus.active}`);
  console.log(`   Deprecated: ${stats.byStatus.deprecated}`);
  console.log(`   Tags: ${Object.keys(stats.byTag).join(', ')}`);

  await skillBank.shutdown();
  console.log('\nDone!');
}

main().catch(console.error);
