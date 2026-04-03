/**
 * read command - Output skill SKILL.md to stdout for agent activation
 *
 * Follows the OpenSkills/Agent Skills convention:
 *   npx skill-tree read <name>
 * Outputs the skill's base directory and full SKILL.md content.
 *
 * Falls back to fuzzy search when exact ID match fails.
 */

import { Command } from 'commander';
import { createSkillBankFromOptions, getSkillPath, type GlobalOptions } from '../utils/skillbank.js';
import * as path from 'path';
import { printError } from '../utils/output.js';
import type { Skill, SkillBank } from '../../index.js';

/**
 * Serialize a skill to YAML frontmatter + Markdown body (SKILL.md format)
 */
function serializeSkillMd(skill: Skill): string {
  const lines: string[] = [];

  lines.push('---');
  lines.push(`name: ${skill.name}`);
  lines.push(`description: |`);
  lines.push(`  ${skill.description}`);
  lines.push(`version: ${skill.version}`);
  if (skill.tags.length > 0) {
    lines.push(`tags:`);
    for (const tag of skill.tags) {
      lines.push(`  - ${tag}`);
    }
  }
  lines.push('---');
  lines.push('');
  lines.push(skill.instructions);

  return lines.join('\n');
}

/**
 * Resolve a skill by exact ID, then fall back to search
 */
async function resolveSkill(
  bank: SkillBank,
  query: string
): Promise<{ skill: Skill; fuzzy: boolean } | null> {
  // 1. Exact ID match
  const exact = await bank.getSkill(query);
  if (exact) return { skill: exact, fuzzy: false };

  // 2. Search fallback — use first result
  const results = await bank.searchSkills(query);
  if (results.length > 0) {
    return { skill: results[0], fuzzy: true };
  }

  return null;
}

export const readCommand = new Command('read')
  .description('Read skill(s) to stdout (for agent activation)')
  .argument('<names>', 'Skill name(s), comma-separated')
  .action(async (names: string, _options: Record<string, unknown>, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    try {
      const skillBank = await createSkillBankFromOptions(globalOpts);
      const basePath = getSkillPath(globalOpts);

      const nameList = names.split(',').map((n: string) => n.trim()).filter(Boolean);

      for (const name of nameList) {
        const result = await resolveSkill(skillBank, name);

        if (!result) {
          printError(`Skill not found: ${name}`);
          process.exit(1);
        }

        const { skill, fuzzy } = result;

        // Output in OpenSkills-compatible format
        if (fuzzy) {
          console.log(`Reading: ${skill.name} (matched: ${skill.id})`);
        } else {
          console.log(`Reading: ${skill.name}`);
        }

        const skillDir = path.join(basePath, '.skilltree', 'skills', skill.id);
        console.log(`Base directory: ${skillDir}`);

        console.log('');
        console.log(serializeSkillMd(skill));
        console.log('');
        console.log(`Skill read: ${skill.name}`);

        // Separator between multiple skills
        if (nameList.length > 1 && name !== nameList[nameList.length - 1]) {
          console.log('---');
        }
      }
    } catch (error) {
      printError((error as Error).message);
      process.exit(1);
    }
  });
