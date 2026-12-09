#!/usr/bin/env bash
set -euo pipefail

r="${DESLOP_ROOT:-$HOME/deslop}"
mkdir -p "$HOME/.claude" "$HOME/.codex/rules" "$HOME/.codex/skills" "$HOME/.gemini/config"

ln -sfn "$r/.claude/settings.json" "$HOME/.claude/settings.json"
ln -sfn "$r/.claude/preferences.md" "$HOME/.claude/CLAUDE.md"
rm -f "$HOME/.claude/agents/pair.md"

[ -L "$HOME/.claude/skills" ] || mv "$HOME/.claude/skills" "$HOME/.claude/skills.old" 2>/dev/null || true
ln -sfn "$r/.claude/skills" "$HOME/.claude/skills"

find "$HOME/.codex/skills" -maxdepth 1 -type l -delete
ln -sfn "$HOME/.claude/skills/"* "$HOME/.codex/skills/"
ln -sfn "$r/.codex/global-config.toml" "$HOME/.codex/config.toml"
ln -sfn "$r/.claude/preferences.md" "$HOME/.codex/instructions.md"
ln -sfn "$r/.codex/rules/deny.rules" "$HOME/.codex/rules/deny.rules"
command -v codex >/dev/null && codex execpolicy check --rules "$HOME/.codex/rules/deny.rules" true

ln -sfn "$r/.claude/preferences.md" "$HOME/.gemini/AGENTS.md"
[ -L "$HOME/.gemini/config/skills" ] || mv "$HOME/.gemini/config/skills" "$HOME/.gemini/config/skills.old" 2>/dev/null || true
ln -sfn "$r/.claude/skills" "$HOME/.gemini/config/skills"
ln -sfn "$r/.gemini/config.json" "$HOME/.gemini/config/config.json"
ln -sfn "$r/.gemini/hooks.json" "$HOME/.gemini/config/hooks.json"

for d in "$HOME/.t3/userdata/providers/antigravity/"*/config; do
	[ -d "$d" ] || continue
	ln -sfn "$HOME/.gemini/config/config.json" "$d/config.json"
	ln -sfn "$HOME/.gemini/config/hooks.json" "$d/hooks.json"
done
