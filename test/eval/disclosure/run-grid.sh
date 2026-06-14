#!/usr/bin/env bash
# Hardened, DETACHED disclosure-grid runner — survives Claude Code session restarts.
#
# The Bash-tool `run_in_background` tasks are tied to the agent session and get
# killed when it restarts. This launcher daemonizes each batch (double-fork +
# setsid via python3, portable to macOS which lacks the `setsid` binary) so the
# tsx process is reparented to launchd/init and is NOT in the session's process
# group — it keeps running across restarts. Resume is automatic (batch-runner
# skips cells already at k=EVAL_REPEATS), so re-running this is idempotent.
#
# Usage:
#   bash test/eval/disclosure/run-grid.sh            # 4 batches over all 18 tasks
#   NBATCHES=6 bash .../run-grid.sh                  # more parallelism
#   EVAL_MODEL=sonnet CLAUDE_CODE_USE_BEDROCK= AWS_REGION= bash .../run-grid.sh   # Max plan
# Defaults: Bedrock Sonnet 4.6, k=3, OMC-off (forced by runner.ts).
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
cd "$ROOT"

: "${EVAL_REPEATS:=3}"
: "${EVAL_MODEL:=us.anthropic.claude-sonnet-4-6}"
: "${AWS_REGION:=us-west-1}"
: "${CLAUDE_CODE_USE_BEDROCK:=1}"
: "${EVAL_TIMEOUT:=300000}"
: "${NTASKS:=18}"
: "${NBATCHES:=4}"
# Region multiplexing: when on Bedrock, rotate batches across geo inference
# profiles. Each geo (us./eu./apac.) is a SEPARATE daily-token + RPM/TPM quota
# bucket, so spreading batches across them multiplies the daily budget AND eases
# the per-minute rate limit. Same claude-sonnet-4-6 model in every geo → results
# are poolable. Pairs are "region|model-id", ';'-separated. Set REGION_POOL=""
# to disable (single region from EVAL_MODEL/AWS_REGION, e.g. for Max plan).
if [ -n "${CLAUDE_CODE_USE_BEDROCK}" ]; then
  : "${REGION_POOL:=us-west-1|us.anthropic.claude-sonnet-4-6;eu-central-1|eu.anthropic.claude-sonnet-4-6}"
else
  : "${REGION_POOL:=}"   # Max plan / non-Bedrock: no multiplexing
fi
LOGDIR="${LOGDIR:-$ROOT/test/eval/disclosure/.grid-logs}"
export EVAL_REPEATS EVAL_MODEL AWS_REGION CLAUDE_CODE_USE_BEDROCK EVAL_TIMEOUT
mkdir -p "$LOGDIR"
PIDFILE="$LOGDIR/grid.pids"

if pgrep -f "test/eval/disclosure/batch-runner.ts" >/dev/null 2>&1; then
  echo "Grid batches already running. Stop them first: bash test/eval/disclosure/stop-grid.sh"
  exit 1
fi
: > "$PIDFILE"

# Daemonize: double-fork + setsid so the command outlives this shell and the
# agent session. Writes the final pid to <log>.pid. $1=logfile, rest=command.
daemon() {
  local log="$1"; shift
  python3 - "$log" "$@" <<'PY'
import os, sys
log, cmd = sys.argv[1], sys.argv[2:]
if os.fork() > 0: os._exit(0)      # parent returns
os.setsid()                         # new session — detach from controlling tty/pgrp
if os.fork() > 0: os._exit(0)      # ensure not a session leader (can't reacquire tty)
with open(log + ".pid", "w") as f: f.write(str(os.getpid()) + "\n")
fd = os.open(log, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o644)
os.dup2(fd, 1); os.dup2(fd, 2)
os.dup2(os.open(os.devnull, os.O_RDONLY), 0)
os.execvp(cmd[0], cmd)              # become the actual batch process
PY
}

# Distribute exactly the INCOMPLETE tasks across batches (round-robin), instead
# of contiguous ranges — a contiguous split clumps the remaining hard tasks into
# one batch and wastes parallelism on resume. NBATCHES is capped at 4: that is
# the empirical Bedrock rate-limit ceiling (50 RPM / 6M TPM cross-region for
# Sonnet 4.6); 5+ concurrent multi-turn cells burst over it and cascade 429s.
INCOMPLETE="$(npx tsx test/eval/disclosure/batch-runner.ts incomplete 2>/dev/null | tail -1)"
if [ -z "$INCOMPLETE" ]; then
  echo "All cells already complete — nothing to run. (status: bash test/eval/disclosure/grid-status.sh)"
  exit 0
fi
IFS=',' read -ra IDX <<< "$INCOMPLETE"
n=${#IDX[@]}
B=$(( NBATCHES < n ? NBATCHES : n ))
echo "incomplete tasks: $n → $B detached batch(es) (NBATCHES cap=$NBATCHES; 4-way is the Bedrock rate-limit ceiling)"
declare -a groups
for (( i=0; i<n; i++ )); do g=$(( i % B )); groups[$g]="${groups[$g]:+${groups[$g]},}${IDX[$i]}"; done

# Region/model pool to rotate batches across (multiplex); single entry if disabled.
if [ -n "$REGION_POOL" ]; then IFS=';' read -ra POOL <<< "$REGION_POOL"; else POOL=("${AWS_REGION}|${EVAL_MODEL}"); fi
[ ${#POOL[@]} -gt 1 ] && echo "multiplexing across ${#POOL[@]} geos: ${REGION_POOL//;/, }"

launched=0
for (( g=0; g<B; g++ )); do
  entry="${POOL[$(( g % ${#POOL[@]} ))]}"
  export AWS_REGION="${entry%%|*}"
  export EVAL_MODEL="${entry##*|}"
  export EVAL_TASK_INDICES="${groups[$g]}"
  log="$LOGDIR/batch-g${g}.log"
  daemon "$log" npx tsx test/eval/disclosure/batch-runner.ts
  sleep 0.4
  [ -f "$log.pid" ] && cat "$log.pid" >> "$PIDFILE"
  echo "  launched detached batch g$g → tasks [${groups[$g]}] @ $AWS_REGION"
  launched=$(( launched + 1 ))
done
unset EVAL_TASK_INDICES

echo ""
echo "Grid running DETACHED across $launched batches (survives session restart)."
echo "  model: $EVAL_MODEL | bedrock: ${CLAUDE_CODE_USE_BEDROCK:-off} | k=$EVAL_REPEATS"
echo "  pids:   $(tr '\n' ' ' < "$PIDFILE")"
echo "  status: bash test/eval/disclosure/grid-status.sh"
echo "  stop:   bash test/eval/disclosure/stop-grid.sh"
