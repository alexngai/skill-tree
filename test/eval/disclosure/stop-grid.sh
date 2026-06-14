#!/usr/bin/env bash
# Stop a detached disclosure grid: kill recorded daemon pids + any stray batch /
# eval-claude processes. Results on disk are preserved (resume-safe).
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
LOGDIR="${LOGDIR:-$ROOT/test/eval/disclosure/.grid-logs}"

if [ -f "$LOGDIR/grid.pids" ]; then
  for p in $(cat "$LOGDIR/grid.pids"); do kill "$p" 2>/dev/null && echo "killed daemon $p"; done
  : > "$LOGDIR/grid.pids"
fi
# Sweep stragglers (the tsx runners and their headless eval claude children).
pkill -f "test/eval/disclosure/batch-runner.ts" 2>/dev/null && echo "killed stray batch-runner procs"
pkill -f "claude -p Create a file" 2>/dev/null && echo "killed stray eval claude procs"
sleep 1
echo "remaining batch procs: $(pgrep -f 'test/eval/disclosure/batch-runner.ts' | wc -l | tr -d ' ')"
