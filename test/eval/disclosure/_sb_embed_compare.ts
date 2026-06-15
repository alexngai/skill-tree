// Embedder comparison on SkillsBench selection (80 text tasks, 195-skill pool).
// Fuses BM25(+body) with dense cosine (0.5/0.5, lexAbs=raw/(raw+8)) — faithful to
// scoreSkillsHybrid defaults — but embeds Cohere asymmetrically (docs vs query).
// Reports recall@3/@5 + precision@3 per embedder. No LLM execution.
import * as fs from 'fs';
import * as path from 'path';
import { MemoryStorageAdapter, bm25Scores, cosineSimilarity,
  BedrockEmbeddingProvider, CachingEmbeddingProvider } from '/Users/alexngai/GitHub/skill-tree/src/index.js';
import { skillFromSkillMd } from '/Users/alexngai/GitHub/skill-tree/src/import/skill-from-md.js';

const SB = '/Users/alexngai/GitHub/skill-tree/references/skillsbench/tasks';
const REGION = 'us-east-1';
const SAT = 8;
const lexAbsOf = (r: number) => r / (r + SAT);

function skillText(s: any): string {
  // mirror what the retriever indexes: name + description + body
  return `${s.name}\n${s.description}\n${s.instructions || ''}`;
}

async function main() {
  const TEXT = fs.readFileSync('/tmp/sb-tasks.txt', 'utf8').trim().split('\n');
  const storage = new MemoryStorageAdapter(); await storage.initialize();
  const skills: any[] = []; const seen = new Set<string>();
  for (const t of fs.readdirSync(SB)) {
    const sdir = path.join(SB, t, 'environment', 'skills');
    if (!fs.existsSync(sdir)) continue;
    for (const id of fs.readdirSync(sdir)) {
      const md = path.join(sdir, id, 'SKILL.md');
      if (!fs.existsSync(md) || seen.has(id)) continue;
      seen.add(id);
      const r: any = skillFromSkillMd(fs.readFileSync(md, 'utf8'), { id });
      skills.push(r.skill ?? r);
    }
  }
  const tasks = TEXT.map(t => ({
    t, md: fs.readFileSync(path.join(SB, t, 'task.md'), 'utf8'),
    curated: fs.existsSync(path.join(SB, t, 'environment/skills')) ? fs.readdirSync(path.join(SB, t, 'environment/skills')) : [],
  })).filter(x => x.curated.length);
  console.log(`pool ${skills.length} skills; ${tasks.length} tasks`);

  // Precompute BM25 lexAbs per task.
  const lex = new Map<string, Map<string, number>>();
  for (const tk of tasks) {
    const raw = bm25Scores(tk.md, skills);
    const m = new Map<string, number>();
    for (const s of skills) m.set(s.id, lexAbsOf(raw.get(s.id) ?? 0));
    lex.set(tk.t, m);
  }

  const skillTexts = skills.map(skillText);

  async function evalEmbedder(label: string, docEmb: any, qryEmb: any) {
    let r3 = 0, r5 = 0, rD = 0, p3 = 0;
    let svecs: number[][] | null = null;
    if (docEmb) svecs = await docEmb.embed(skillTexts);
    for (const tk of tasks) {
      const L = lex.get(tk.t)!;
      let scored: { id: string; s: number }[];
      if (docEmb && qryEmb && svecs) {
        const [qv] = await qryEmb.embed([tk.md]);
        scored = skills.map((s, i) => {
          const dense = Math.max(0, cosineSimilarity(qv, svecs![i]));
          return { id: s.id, s: 0.5 * L.get(s.id)! + 0.5 * dense };
        });
      } else {
        scored = skills.map(s => ({ id: s.id, s: L.get(s.id)! }));
      }
      scored.sort((a, b) => b.s - a.s);
      const top3 = scored.slice(0, 3).map(x => x.id);
      const top5 = scored.slice(0, 5).map(x => x.id);
      rD += tk.curated.length;
      r3 += tk.curated.filter(id => top3.includes(id)).length;
      r5 += tk.curated.filter(id => top5.includes(id)).length;
      p3 += top3.filter(id => tk.curated.includes(id)).length;
    }
    console.log(`${label.padEnd(26)} | recall@3 ${r3}/${rD} (${Math.round(r3/rD*100)}%) | recall@5 ${r5}/${rD} (${Math.round(r5/rD*100)}%) | prec@3 ${Math.round(p3/(tasks.length*3)*100)}%`);
  }

  const cache = (p: any) => new CachingEmbeddingProvider(p);
  await evalEmbedder('BM25 + body (no dense)', null, null);
  await evalEmbedder('+ Titan v2 (1024)',
    cache(new BedrockEmbeddingProvider({ region: REGION, modelId: 'amazon.titan-embed-text-v2:0', dimensions: 1024 })),
    cache(new BedrockEmbeddingProvider({ region: REGION, modelId: 'amazon.titan-embed-text-v2:0', dimensions: 1024 })));
  await evalEmbedder('+ Cohere embed-v3 (asym)',
    cache(new BedrockEmbeddingProvider({ region: REGION, modelId: 'cohere.embed-english-v3', inputType: 'search_document' })),
    cache(new BedrockEmbeddingProvider({ region: REGION, modelId: 'cohere.embed-english-v3', inputType: 'search_query' })));
}
main().catch(e => { console.error(e); process.exit(1); });
