# skill-tree — README demo recording.
# Regenerate from the repo root with:  npm run build && vhs docs/demo/demo.tape
Output docs/demo/skill-tree.gif

Set Shell "bash"
Set FontSize 18
Set Width 1360
Set Height 820
Set Padding 24
Set Theme "Catppuccin Mocha"
Set TypingSpeed 45ms
Set BorderRadius 10

# --- hidden setup: seed a throwaway bank + `skill-tree` shim ---
Hide
Type "source docs/demo/seed.sh" Enter
Sleep 1.5s
Show

# Browse the library
Type "skill-tree list" Sleep 400ms Enter
Sleep 2.4s
Ctrl+L

# Discover skills by search
Type "skill-tree search test" Sleep 400ms Enter
Sleep 2.2s
Ctrl+L

# Load a skill on demand (progressive disclosure)
Type "skill-tree read react-component-testing" Sleep 400ms Enter
Sleep 3.2s
Ctrl+L

# Evolve it — fork with lineage
Type `skill-tree fork react-component-testing --new-id rtl-with-vitest --name "RTL + Vitest" --reason "Vitest variant"` Sleep 400ms Enter
Sleep 1.8s

# The library grew, with history intact
Type "skill-tree stats" Sleep 400ms Enter
Sleep 3s
