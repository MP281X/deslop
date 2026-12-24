#!/usr/bin/env bash
set -eu
r=~/deslop/agents
n=~/.t3/userdata/fireworks-nexus-claude
# A real file or folder in a link's place moves out of every harness's reach first, under its path from home.
link() {
  if [ "$1" -ef "$2" ]; then return; fi
  if [ -e "$2" ] && [ ! -L "$2" ]; then
    kept=${kept:-$(mktemp -d ~/.agents-replaced.XXXXXXXX)}
    mkdir -p "$kept/$(dirname "${2#"$HOME"/}")"
    mv -T "$2" "$kept/${2#"$HOME"/}"
    echo "Kept $2 in $kept" >&2
  fi
  mkdir -p "$(dirname "$2")"
  ln -sfnT "$1" "$2"
}
for home in ~/.claude "$n"; do
  link "$r/claude/settings.json" "$home/settings.json"
  link "$r/preferences.md" "$home/CLAUDE.md"
  link "$r/skills" "$home/skills"
done
mkdir -p ~/.codex/skills
find ~/.codex/skills -maxdepth 1 -type l -lname "$r/skills/*" ! -exec test -e {} \; -delete
for skill in "$r"/skills/*; do link "$skill" ~/.codex/skills/"${skill##*/}"; done
link "$r/preferences.md" ~/.codex/AGENTS.md
link "$r/codex/config.toml" ~/.codex/config.toml
if [ "$(readlink ~/.codex/instructions.md 2>/dev/null || true)" = "$r/preferences.md" ] && ! grep -q '^model_instructions_file' ~/.codex/config.toml; then
  unlink ~/.codex/instructions.md
fi
link "$r/preferences.md" ~/.gemini/AGENTS.md
link "$r/skills" ~/.gemini/config/skills
link "$r/gemini/config.json" ~/.gemini/config/config.json
link "$r/gemini/hooks.json" ~/.gemini/config/hooks.json
for d in ~/.t3/userdata/providers/antigravity/*; do
  [ -d "$d/config" ] || continue
  for file in config.json hooks.json; do
    target="$d/config/$file"
    if [ -e "$target" ] && [ ! -L "$target" ]; then
      echo "Preserved unexpected settings at $target" >&2
      continue
    fi
    ln -sfnT "$HOME/.gemini/config/$file" "$target"
  done
done
