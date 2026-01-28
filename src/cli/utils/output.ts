/**
 * Output formatting utilities for CLI
 */

import chalk from 'chalk';
import type { Skill, SkillVersion, SkillBankStats } from '../../index.js';

/**
 * Format a skill for list display (one line)
 */
export function formatSkillLine(skill: Skill): string {
  const status = formatStatus(skill.status);
  const version = chalk.dim(`v${skill.version}`);
  const id = chalk.bold(skill.id);
  const name = skill.name !== skill.id ? chalk.dim(` (${skill.name})`) : '';
  const tags = skill.tags.length > 0 ? chalk.dim(` [${skill.tags.join(', ')}]`) : '';

  return `${status} ${id}${name} ${version}${tags}`;
}

/**
 * Format status with color
 */
export function formatStatus(status: Skill['status']): string {
  switch (status) {
    case 'active':
      return chalk.green('●');
    case 'draft':
      return chalk.yellow('○');
    case 'deprecated':
      return chalk.red('✗');
    case 'experimental':
      return chalk.blue('◐');
    default:
      return chalk.gray('?');
  }
}

/**
 * Format full skill details
 */
export function formatSkillDetail(skill: Skill): string {
  const lines: string[] = [];

  // Header
  lines.push(chalk.bold(`${skill.name} v${skill.version}`));
  lines.push(chalk.dim('─'.repeat(50)));

  // Status & metadata
  lines.push(`${chalk.dim('Status:')}    ${formatStatusLabel(skill.status)}`);
  lines.push(`${chalk.dim('Author:')}    ${skill.author}`);
  if (skill.tags.length > 0) {
    lines.push(`${chalk.dim('Tags:')}      ${skill.tags.join(', ')}`);
  }
  if (skill.parentVersion) {
    lines.push(`${chalk.dim('Parent:')}    v${skill.parentVersion}`);
  }
  if (skill.derivedFrom && skill.derivedFrom.length > 0) {
    lines.push(`${chalk.dim('Derived:')}   ${skill.derivedFrom.join(', ')}`);
  }

  // Metrics
  const { usageCount, successRate } = skill.metrics;
  if (usageCount > 0) {
    lines.push(`${chalk.dim('Usage:')}     ${usageCount} times, ${Math.round(successRate * 100)}% success`);
  }

  lines.push('');

  // Description
  lines.push(chalk.dim('Description'));
  lines.push(chalk.dim('─'.repeat(50)));
  lines.push(skill.description);
  lines.push('');

  // Problem
  lines.push(chalk.dim('Problem'));
  lines.push(chalk.dim('─'.repeat(50)));
  lines.push(skill.problem);
  lines.push('');

  // Trigger conditions
  if (skill.triggerConditions.length > 0) {
    lines.push(chalk.dim('Trigger Conditions'));
    lines.push(chalk.dim('─'.repeat(50)));
    for (const trigger of skill.triggerConditions) {
      const desc = trigger.description ? ` - ${trigger.description}` : '';
      lines.push(`  ${chalk.cyan(trigger.type)}: ${trigger.value}${chalk.dim(desc)}`);
    }
    lines.push('');
  }

  // Solution
  lines.push(chalk.dim('Solution'));
  lines.push(chalk.dim('─'.repeat(50)));
  lines.push(skill.solution);
  lines.push('');

  // Verification
  if (skill.verification) {
    lines.push(chalk.dim('Verification'));
    lines.push(chalk.dim('─'.repeat(50)));
    lines.push(skill.verification);
    lines.push('');
  }

  // Notes
  if (skill.notes) {
    lines.push(chalk.dim('Notes'));
    lines.push(chalk.dim('─'.repeat(50)));
    lines.push(skill.notes);
  }

  return lines.join('\n');
}

/**
 * Format status as full label
 */
function formatStatusLabel(status: Skill['status']): string {
  switch (status) {
    case 'active':
      return chalk.green('active');
    case 'draft':
      return chalk.yellow('draft');
    case 'deprecated':
      return chalk.red('deprecated');
    case 'experimental':
      return chalk.blue('experimental');
    default:
      return chalk.gray(status);
  }
}

/**
 * Format version history
 */
export function formatVersionHistory(versions: SkillVersion[]): string {
  const lines: string[] = [];

  lines.push(chalk.bold('Version History'));
  lines.push(chalk.dim('─'.repeat(50)));

  for (const v of versions.reverse()) {
    const date = v.createdAt.toISOString().split('T')[0];
    const hash = chalk.dim(`#${v.contentHash.slice(0, 7)}`);
    const changelog = v.changelog ? ` - ${v.changelog}` : '';

    lines.push(`  ${chalk.cyan(`v${v.version}`)} ${chalk.dim(date)} ${hash}${changelog}`);
  }

  return lines.join('\n');
}

/**
 * Format version diff
 */
export function formatDiff(
  versionA: string,
  versionB: string,
  changes: {
    modified: Array<{ field: string; oldValue: string; newValue: string }>;
    added: Array<{ type: string; value: string }>;
    removed: Array<{ type: string; value: string }>;
  }
): string {
  const lines: string[] = [];

  lines.push(chalk.bold(`Diff: v${versionA} → v${versionB}`));
  lines.push(chalk.dim('─'.repeat(50)));

  if (changes.modified.length === 0 && changes.added.length === 0 && changes.removed.length === 0) {
    lines.push(chalk.dim('No changes'));
    return lines.join('\n');
  }

  for (const mod of changes.modified) {
    lines.push(chalk.yellow(`~ ${mod.field}`));
    lines.push(chalk.red(`  - ${truncate(mod.oldValue, 60)}`));
    lines.push(chalk.green(`  + ${truncate(mod.newValue, 60)}`));
  }

  for (const add of changes.added) {
    lines.push(chalk.green(`+ ${add.type}: ${add.value}`));
  }

  for (const rem of changes.removed) {
    lines.push(chalk.red(`- ${rem.type}: ${rem.value}`));
  }

  return lines.join('\n');
}

/**
 * Format statistics
 */
export function formatStats(stats: SkillBankStats): string {
  const lines: string[] = [];

  lines.push(chalk.bold('Skill Bank Statistics'));
  lines.push(chalk.dim('─'.repeat(50)));

  lines.push(`${chalk.dim('Total skills:')}  ${stats.totalSkills}`);
  lines.push('');

  lines.push(chalk.dim('By Status:'));
  lines.push(`  ${chalk.green('●')} Active:       ${stats.byStatus.active}`);
  lines.push(`  ${chalk.yellow('○')} Draft:        ${stats.byStatus.draft}`);
  lines.push(`  ${chalk.blue('◐')} Experimental: ${stats.byStatus.experimental}`);
  lines.push(`  ${chalk.red('✗')} Deprecated:   ${stats.byStatus.deprecated}`);
  lines.push('');

  if (Object.keys(stats.byTag).length > 0) {
    lines.push(chalk.dim('By Tag:'));
    const sortedTags = Object.entries(stats.byTag).sort((a, b) => b[1] - a[1]);
    for (const [tag, count] of sortedTags.slice(0, 10)) {
      lines.push(`  ${tag}: ${count}`);
    }
    lines.push('');
  }

  if (stats.totalUsage > 0) {
    lines.push(chalk.dim('Usage:'));
    lines.push(`  Total uses:      ${stats.totalUsage}`);
    lines.push(`  Avg success:     ${Math.round(stats.avgSuccessRate * 100)}%`);
  }

  return lines.join('\n');
}

/**
 * Print error message
 */
export function printError(message: string): void {
  console.error(chalk.red(`Error: ${message}`));
}

/**
 * Print success message
 */
export function printSuccess(message: string): void {
  console.log(chalk.green(`✓ ${message}`));
}

/**
 * Print warning message
 */
export function printWarning(message: string): void {
  console.log(chalk.yellow(`⚠ ${message}`));
}

/**
 * Print info message
 */
export function printInfo(message: string): void {
  console.log(chalk.dim(message));
}

/**
 * Truncate text
 */
function truncate(text: string, maxLength: number): string {
  const oneLine = text.replace(/\n/g, ' ');
  if (oneLine.length <= maxLength) return oneLine;
  return oneLine.slice(0, maxLength - 3) + '...';
}
