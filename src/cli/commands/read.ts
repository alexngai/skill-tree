/**
 * read command - Output skill SKILL.md to stdout for agent activation
 *
 * Follows the OpenSkills/Agent Skills convention:
 *   npx skill-tree read <name>
 * Outputs the skill's base directory and full SKILL.md content.
 */

import { Command } from 'commander';
import { createSkillBankFromOptions, type GlobalOptions } from '../utils/skillbank.js';
import { printError } from '../utils/output.js';
import type { Skill } from '../../types.js';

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

export const readCommand = new Command('read')
  .description('Read skill(s) to stdout (for agent activation)')
  .argument('<names>', 'Skill name(s), comma-separated')
  .action(async (names: string, _options: Record<string, unknown>, command: Command) => {
    const globalOpts = command.optsWithGlobals() as GlobalOptions;

    try {
      const skillBank = await createSkillBankFromOptions(globalOpts);

      const nameList = names.split(',').map((n: string) => n.trim()).filter(Boolean);

      for (const name of nameList) {
        const skill = await skillBank.getSkill(name);

        if (!skill) {
          printError(`Skill not found: ${name}`);
          process.exit(1);
        }

        // Output in OpenSkills-compatible format
        console.log(`Reading: ${skill.name}`);

        // Show base directory if filesystem storage is in use
        const skillPath = globalOpts.path;
        if (skillPath) {
          const basePath = `${skillPath}/.skilltree/skills/${skill.id}`;
          console.log(`Base directory: ${basePath}`);
        }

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
