/**
 * Compatibility layer for skill-tree integration
 *
 * Converts RawSkill/IndexedSkill from scraper format
 * to the main skill-tree Skill format
 */

export {
  convertToSkillTree,
  convertManyToSkillTree,
  parseMarkdownSections,
  extractTriggerConditions,
  type ConversionOptions,
  type ConversionResult,
  type MarkdownSections,
} from './converter.js';

export {
  exportSkills,
  exportSkillsToJson,
  exportSkillsToYaml,
  exportSkillsToDirectory,
  type ExportOptions,
  type ExportResult,
} from './export.js';
