#!/usr/bin/env bash
# Disclosure-grid status: clean cells, k=3 completeness, incomplete tasks, liveness.
# Reads results off disk so it's accurate regardless of which session launched the grid.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
cd "$ROOT"
LOGDIR="${LOGDIR:-$ROOT/test/eval/disclosure/.grid-logs}"

node -e "
const fs=require('fs');const d='test/eval/disclosure/results';
const str=['S0','S1','S2','S3','S6','S7','S8'];
const order=['fizzbuzz-ts','stack-impl','lru-cache','promise-pool','event-emitter','trie-autocomplete','dependency-resolver','json-patch','skip-list','cron-parser','interval-tree','semver-resolver','glob-matcher','reactive-signals','wire-protocol','rate-limited-client','cached-dependency-resolver','reactive-form-validator'];
const cells={};let clean=0,infra=0,to=0;
try{for(const f of fs.readdirSync(d).filter(x=>x.endsWith('.json'))){for(const r of JSON.parse(fs.readFileSync(d+'/'+f))){const inf=!r.passed&&r.error&&!r.timedOut&&r.tokenCost<=r.skillContextTokens+500;if(inf){infra++;continue}clean++;if(r.timedOut)to++;const k=r.taskId+'::'+r.strategyId;cells[k]=(cells[k]||0)+1;}}}catch(e){}
const K=Number(process.env.EVAL_REPEATS||3);
let full=0;for(const t of order)for(const s of str)if((cells[t+'::'+s]||0)>=K)full++;
console.log('clean: '+clean+'/'+(order.length*str.length*K)+' ('+Math.round(clean/(order.length*str.length*K)*100)+'%) | cells@k='+K+': '+full+'/'+(order.length*str.length)+' | infra-excluded: '+infra+' | timeouts: '+to);
const inc=[];order.forEach((t,i)=>{const miss=str.filter(s=>(cells[t+'::'+s]||0)<K);if(miss.length)inc.push('['+i+'] '+t+' ('+str.map(s=>(cells[t+'::'+s]||0)).join('/')+')');});
if(inc.length){console.log('incomplete tasks:');inc.forEach(x=>console.log('  '+x));}else console.log('ALL CELLS COMPLETE — ready for: batch-runner.ts summary');
"
running=$(pgrep -f "test/eval/disclosure/batch-runner.ts" | wc -l | tr -d ' ')
echo "live batch procs: $running"
if [ -f "$LOGDIR/grid.pids" ]; then
  alive=0; for p in $(cat "$LOGDIR/grid.pids"); do kill -0 "$p" 2>/dev/null && alive=$(( alive + 1 )); done
  echo "daemonized batches alive: $alive (pids in $LOGDIR/grid.pids)"
fi
