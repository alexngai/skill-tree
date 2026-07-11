# skill-tree — REAL Claude Code agent discovering + using a skill.
# Regenerate from the repo root with:  npm run build && vhs docs/demo/agent-live.tape
# (Requires an authenticated `claude` CLI. The run is live, so output varies.)
# Note: the committed GIF is post-cropped to drop the shell command line + empty
# margins:  ffmpeg -i agent-live.gif -vf "crop=1360:490:0:50" agent-live.gif
Output docs/demo/agent-live.gif

Set Shell "bash"
Set FontSize 18
Set Width 1360
Set Height 900
Set Padding 24
Set Theme "Catppuccin Mocha"
Set TypingSpeed 45ms
Set BorderRadius 10

Hide
Type "source docs/demo/seed.sh" Enter
Sleep 1s
Type "export LIVE_AGENT_MODEL=haiku" Enter
Type "clear" Enter
Show

Type "node docs/demo/agent-live.mjs" Sleep 500ms Enter
Sleep 40s
