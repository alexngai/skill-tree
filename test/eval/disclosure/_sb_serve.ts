// Materialize skill-tree's SELECTION for each SkillsBench task: load the pooled
// skill library, let SkillGraphServer pick skills for the task prompt, copy the
// selected skill folders into a per-task skills-dir, and report selection
// precision/recall vs the task's ground-truth curated skills.
import * as fs from 'fs';
import * as path from 'path';
import { MemoryStorageAdapter, SkillGraphServer } from '../../../src/index.js';
import { skillFromSkillMd } from '../../../src/import/skill-from-md.js';

async function main() {

const SB = '/Users/alexngai/GitHub/skill-tree/references/skillsbench/tasks';
const OUT = '/tmp/sb-served';
const TASKS = ['3d-scan-calc','citation-check','dialogue-parser','weighted-gdp-calc','powerlifting-coef-calc','econ-detrending-correlation','lab-unit-harmonization'];

// 1. Build id -> source folder (first occurrence) across ALL tasks; load pool into storage.
const srcFolder = new Map<string,string>();
const storage = new MemoryStorageAdapter();
await storage.initialize();
let loaded = 0;
for (const t of fs.readdirSync(SB)) {
  const sdir = path.join(SB, t, 'environment', 'skills');
  if (!fs.existsSync(sdir)) continue;
  for (const id of fs.readdirSync(sdir)) {
    const md = path.join(sdir, id, 'SKILL.md');
    if (!fs.existsSync(md)) continue;
    if (srcFolder.has(id)) continue;            // dedup by id (first wins)
    srcFolder.set(id, path.join(sdir, id));
    const res: any = skillFromSkillMd(fs.readFileSync(md, 'utf8'), { id });
    const skill = res.skill ?? res;
    await storage.saveSkill(skill);
    loaded++;
  }
}
console.error(`pool loaded: ${loaded} unique skills`);

// 2. SkillGraphServer over the pool — confidence-thresholded selection, cap 5.
const server = new SkillGraphServer(storage, {
  maxExpanded: 5, autoExpandRelated: false, evictionStrategy: 'relevance',
  confidenceThresholds: { expandAbove: 0.3, includeAbove: 0.15 },
});

let recallNum = 0, recallDen = 0, precNum = 0, precDen = 0;
for (const t of TASKS) {
  const taskMd = fs.readFileSync(path.join(SB, t, 'task.md'), 'utf8');
  const curated = fs.existsSync(path.join(SB, t, 'environment', 'skills'))
    ? fs.readdirSync(path.join(SB, t, 'environment', 'skills'))
    : [];
  await server.setLoadoutForTask(taskMd);
  const selected = [...server.getState().expanded];
  // materialize selected skill folders (SKILL.md + scripts/) into the served dir
  const dest = path.join(OUT, t, 'skills');
  fs.rmSync(path.join(OUT, t), { recursive: true, force: true });
  fs.mkdirSync(dest, { recursive: true });
  for (const id of selected) {
    const src = srcFolder.get(id);
    if (src) fs.cpSync(src, path.join(dest, id), { recursive: true });
  }
  // precision/recall vs curated ground truth
  const hit = selected.filter(id => curated.includes(id));
  recallNum += curated.filter(id => selected.includes(id)).length; recallDen += curated.length;
  precNum += hit.length; precDen += selected.length;
  console.error(`${t}: selected=[${selected.join(',')}] curated=[${curated.join(',')}] ` +
    `recall=${curated.length?hit.length+'/'+curated.length:'n/a'}`);
  // reset for next task
  for (const id of selected) try { await server.collapseSkill(id); } catch {}
}
console.error(`\nAGGREGATE selection: recall=${recallNum}/${recallDen} (${recallDen?Math.round(recallNum/recallDen*100):0}%) ` +
  `precision=${precNum}/${precDen} (${precDen?Math.round(precNum/precDen*100):0}%)`);
console.error(`served dirs written under ${OUT}/<task>/skills`);

}
main().catch(e=>{console.error(e);process.exit(1)});
