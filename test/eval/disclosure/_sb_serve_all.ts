// Materialize skill-tree's Tier-1 selection (BM25+body, top-K) for EVERY
// text-tractable SkillsBench task into /tmp/sb-served2/<task>/skills, and report
// aggregate selection recall@K vs the curated ground truth. No LLM — fast.
import * as fs from 'fs';
import * as path from 'path';
import { MemoryStorageAdapter, scoreSkillsHybrid } from '../../../src/index.js';
import { skillFromSkillMd } from '../../../src/import/skill-from-md.js';

async function main() {
const SB = '/Users/alexngai/GitHub/skill-tree/references/skillsbench/tasks';
const OUT = '/tmp/sb-served2';
const K = Number(process.env.SERVE_K ?? 3);

// Text-tractable subset (GLM-5 is text-only); excludes visual/multimodal tasks.
const TASKS = (process.env.SERVE_TASKS ?? '').trim()
  ? process.env.SERVE_TASKS!.trim().split(/\s+/)
  : fs.readdirSync(SB).filter(t => fs.existsSync(path.join(SB, t, 'task.md')));

// Load the full pooled library (dedup by id).
const storage = new MemoryStorageAdapter();
await storage.initialize();
const srcFolder = new Map<string, string>();
const allSkills: any[] = [];
for (const t of fs.readdirSync(SB)) {
  const sdir = path.join(SB, t, 'environment', 'skills');
  if (!fs.existsSync(sdir)) continue;
  for (const id of fs.readdirSync(sdir)) {
    const md = path.join(sdir, id, 'SKILL.md');
    if (!fs.existsSync(md) || srcFolder.has(id)) continue;
    srcFolder.set(id, path.join(sdir, id));
    const res: any = skillFromSkillMd(fs.readFileSync(md, 'utf8'), { id });
    const sk = res.skill ?? res;
    await storage.saveSkill(sk);
    allSkills.push(sk);
  }
}
console.error(`pool: ${allSkills.length} skills; tasks: ${TASKS.length}; K=${K}`);

let rNum = 0, rDen = 0, pNum = 0, pDen = 0, tasksWithCurated = 0;
for (const t of TASKS) {
  const taskFile = path.join(SB, t, 'task.md');
  if (!fs.existsSync(taskFile)) continue;
  const taskMd = fs.readFileSync(taskFile, 'utf8');
  const sdir = path.join(SB, t, 'environment', 'skills');
  const curated = fs.existsSync(sdir) ? fs.readdirSync(sdir) : [];

  const ranked = await scoreSkillsHybrid(taskMd, allSkills);
  const selected = ranked.slice(0, K).map(s => s.skill.id);

  // materialize selected skill folders
  const dest = path.join(OUT, t, 'skills');
  fs.rmSync(path.join(OUT, t), { recursive: true, force: true });
  fs.mkdirSync(dest, { recursive: true });
  for (const id of selected) {
    const src = srcFolder.get(id);
    if (src) fs.cpSync(src, path.join(dest, id), { recursive: true });
  }

  if (curated.length) {
    tasksWithCurated++;
    const hit = selected.filter(id => curated.includes(id));
    rNum += curated.filter(id => selected.includes(id)).length; rDen += curated.length;
    pNum += hit.length; pDen += selected.length;
  }
}
console.error(`\nAGGREGATE over ${tasksWithCurated} tasks: recall@${K}=${rNum}/${rDen} (${rDen ? Math.round(rNum / rDen * 100) : 0}%) ` +
  `precision@${K}=${pNum}/${pDen} (${pDen ? Math.round(pNum / pDen * 100) : 0}%)`);
console.error(`served dirs under ${OUT}/<task>/skills`);
}
main().catch(e => { console.error(e); process.exit(1); });
