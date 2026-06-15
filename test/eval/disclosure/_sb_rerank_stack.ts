// Combined pipeline: BM25 + Titan dense (fused) -> top-20 shortlist -> Cohere
// Rerank v3.5 -> top-3. Tests whether dense fusion + reranking stack.
import * as fs from 'fs';
import * as path from 'path';
import { execFileSync } from 'child_process';
import { bm25Scores, cosineSimilarity, BedrockEmbeddingProvider, CachingEmbeddingProvider } from '/Users/alexngai/GitHub/skill-tree/src/index.js';
import { skillFromSkillMd } from '/Users/alexngai/GitHub/skill-tree/src/import/skill-from-md.js';

const SB = '/Users/alexngai/GitHub/skill-tree/references/skillsbench/tasks';
const REGION = 'us-east-1', N = 20, SAT = 8;
const ARN = 'arn:aws:bedrock:us-east-1::foundation-model/cohere.rerank-v3-5:0';
const lexAbsOf = (r: number) => r / (r + SAT);
const txt = (s: any) => `${s.name}\n${s.description}\n${s.instructions || ''}`;
const trunc = (s: string, n = 2000) => (s || '').slice(0, n);

function rerank(query: string, docs: string[]): number[] {
  const req = { queries: [{ type: 'TEXT', textQuery: { text: trunc(query) } }],
    sources: docs.map(d => ({ type: 'INLINE', inlineDocumentSource: { type: 'TEXT', textDocument: { text: trunc(d) } } })),
    rerankingConfiguration: { type: 'BEDROCK_RERANKING_MODEL', bedrockRerankingConfiguration: { numberOfResults: docs.length, modelConfiguration: { modelArn: ARN } } } };
  fs.writeFileSync('/tmp/rr.json', JSON.stringify(req));
  const out = execFileSync('aws', ['bedrock-agent-runtime', 'rerank', '--region', REGION, '--cli-input-json', 'file:///tmp/rr.json'], { encoding: 'utf8', maxBuffer: 1 << 24 });
  return JSON.parse(out).results.map((r: any) => r.index);
}

async function main() {
  const TEXT = fs.readFileSync('/tmp/sb-tasks.txt', 'utf8').trim().split('\n');
  const skills: any[] = []; const seen = new Set<string>();
  for (const t of fs.readdirSync(SB)) {
    const sdir = path.join(SB, t, 'environment', 'skills'); if (!fs.existsSync(sdir)) continue;
    for (const id of fs.readdirSync(sdir)) { const md = path.join(sdir, id, 'SKILL.md');
      if (!fs.existsSync(md) || seen.has(id)) continue; seen.add(id);
      const r: any = skillFromSkillMd(fs.readFileSync(md, 'utf8'), { id }); skills.push(r.skill ?? r); } }
  const tasks = TEXT.map(t => ({ t, md: fs.readFileSync(path.join(SB, t, 'task.md'), 'utf8'),
    curated: fs.existsSync(path.join(SB, t, 'environment/skills')) ? fs.readdirSync(path.join(SB, t, 'environment/skills')) : [] })).filter(x => x.curated.length);
  console.log(`pool ${skills.length}; ${tasks.length} tasks; shortlist N=${N}`);

  const emb = new CachingEmbeddingProvider(new BedrockEmbeddingProvider({ region: REGION, modelId: 'amazon.titan-embed-text-v2:0', dimensions: 1024 }));
  const svecs = await emb.embed(skills.map(txt));

  let r3 = 0, r5 = 0, rD = 0, p3 = 0, errs = 0;
  for (const tk of tasks) {
    const raw = bm25Scores(tk.md, skills);
    const [qv] = await emb.embed([tk.md]);
    const fused = skills.map((s, i) => ({ id: s.id, s: 0.5 * lexAbsOf(raw.get(s.id) ?? 0) + 0.5 * Math.max(0, cosineSimilarity(qv, svecs[i])), i }));
    fused.sort((a, b) => b.s - a.s);
    const shortlist = fused.slice(0, N);
    rD += tk.curated.length;
    try {
      const order = rerank(tk.md, shortlist.map(x => txt(skills[x.i])));
      const reranked = order.map(o => shortlist[o].id);
      r3 += tk.curated.filter(id => reranked.slice(0, 3).includes(id)).length;
      r5 += tk.curated.filter(id => reranked.slice(0, 5).includes(id)).length;
      p3 += reranked.slice(0, 3).filter(id => tk.curated.includes(id)).length;
    } catch { errs++; }
  }
  const pct = (n: number) => `${n}/${rD} (${Math.round(n / rD * 100)}%)`;
  console.log(`STACK (BM25+Titan-dense -> top${N} -> Cohere rerank):`);
  console.log(`  recall@3: ${pct(r3)} | recall@5: ${pct(r5)} | prec@3: ${Math.round(p3/(tasks.length*3)*100)}% | errors: ${errs}`);
}
main().catch(e => { console.error(e); process.exit(1); });
