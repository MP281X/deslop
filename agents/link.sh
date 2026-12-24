#!/usr/bin/env bash
set -eu
r=~/deslop/agents
n=~/.t3/userdata/fireworks-nexus-claude
mkdir -p ~/.claude ~/.codex/skills ~/.gemini/config "$n"
ln -sfn $r/claude/settings.json ~/.claude/settings.json
ln -sfn $r/preferences.md ~/.claude/CLAUDE.md
link_with_backup() {
  if [ -e "$2" ] && [ ! -L "$2" ]; then
    backup=$(mktemp -d "$2.old.XXXXXXXX")
    mv -T "$2" "$backup/${2##*/}"
  fi
  ln -sfnT "$1" "$2"
}
link_with_backup "$r/skills" ~/.claude/skills
link_with_backup "$r/preferences.md" "$n/CLAUDE.md"
link_with_backup "$r/claude/settings.json" "$n/settings.json"
link_with_backup "$r/skills" "$n/skills"
find ~/.codex/skills -maxdepth 1 -type l -lname "$r/skills/*" ! -exec test -e {} \; -delete
ln -sfn $r/skills/* ~/.codex/skills/
ln -sfn $r/preferences.md ~/.codex/AGENTS.md
ln -sfn $r/codex/config.toml ~/.codex/config.toml
if [ "$(readlink ~/.codex/instructions.md 2>/dev/null || true)" = "$r/preferences.md" ] && ! grep -q '^model_instructions_file' ~/.codex/config.toml; then
  unlink ~/.codex/instructions.md
fi
ln -sfn $r/preferences.md ~/.gemini/AGENTS.md
link_with_backup "$r/skills" ~/.gemini/config/skills
ln -sfn $r/gemini/config.json ~/.gemini/config/config.json
ln -sfn $r/gemini/hooks.json ~/.gemini/config/hooks.json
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
