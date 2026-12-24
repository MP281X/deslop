#!/usr/bin/env bash
set -eu
r=~/deslop/agents
n=~/.t3/userdata/fireworks-nexus-claude
# What stands in a link's place moves out of every agent's reach, under its path from home.
keep() {
  kept=${kept:-$(mktemp -d ~/.agents-replaced.XXXXXXXX)}
  mkdir -p "$kept/$(dirname "${1#"$HOME"/}")"
  mv -T "$1" "$kept/${1#"$HOME"/}"
  echo "Kept $1 in $kept" >&2
}
link() {
  if [ -e "$2" ] && [ ! -L "$2" ]; then keep "$2"; fi
  parent=$(dirname "$2")
  if [ -f "$parent" ]; then keep "$parent"; fi
  mkdir -p "$parent"
  ln -sfT "$1" "$2"
}
for home in ~/.claude "$n"; do
  link "$r/claude/settings.json" "$home/settings.json"
  link "$r/preferences.md" "$home/CLAUDE.md"
  link "$r/skills" "$home/skills"
done
# Codex writes its own skills here, so never through a link into the repository.
if [ -L ~/.codex/skills ]; then keep ~/.codex/skills; fi
for skill in "$r"/skills/*; do link "$skill" ~/.codex/skills/"${skill##*/}"; done
find ~/.codex/skills -maxdepth 1 -type l -lname "$r/skills/*" ! -exec test -e {} \; -delete
link "$r/preferences.md" ~/.codex/AGENTS.md
link "$r/codex/config.toml" ~/.codex/config.toml
if [ "$(readlink ~/.codex/instructions.md 2>/dev/null || true)" = "$r/preferences.md" ] && ! grep -q '^model_instructions_file' ~/.codex/config.toml; then
  unlink ~/.codex/instructions.md
fi
link "$r/quota" ~/.local/bin/quota
link "$r/docker" ~/.local/bin/docker
link "$r/gitignore" ~/.config/git/ignore
link "$r/preferences.md" ~/.gemini/AGENTS.md
link "$r/skills" ~/.gemini/config/skills
link "$r/gemini/config.json" ~/.gemini/config/config.json
link "$r/gemini/hooks.json" ~/.gemini/config/hooks.json
for d in ~/.t3/userdata/providers/antigravity/*; do
  if [ ! -d "$d/config" ] || [ ~/.gemini/config -ef "$d/config" ]; then continue; fi
  for file in config.json hooks.json; do
    target="$d/config/$file"
    if [ -e "$target" ] && [ ! -L "$target" ]; then
      echo "Preserved unexpected settings at $target" >&2
      continue
    fi
    ln -sfT "$HOME/.gemini/config/$file" "$target"
  done
done
