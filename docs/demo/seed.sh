#!/usr/bin/env bash
# Seeds a throwaway skill bank and defines a `skill-tree` shim, for the README
# demo recording. Regenerate the GIF from the repo root with:
#   npm run build && vhs docs/demo/demo.tape
ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
export SKILLTREE_DEMO_DIR="/tmp/skill-tree-demo"
rm -rf "$SKILLTREE_DEMO_DIR"; mkdir -p "$SKILLTREE_DEMO_DIR"

# Run the local build as `skill-tree`, pointed at the throwaway bank.
skill-tree() { command node "$ROOT/dist/cli/index.js" --path "$SKILLTREE_DEMO_DIR" "$@"; }

skill-tree import "$ROOT/docs/demo/skills" >/dev/null 2>&1

# Minimal prompt for a clean recording.
export PS1='\[\e[38;5;212m\]❯\[\e[0m\] '
clear
