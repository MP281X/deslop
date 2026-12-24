#!/usr/bin/env bash
# T3's settle script calls this in the worktree of a thread that ends: deletes the containers and volumes made there.
set -euo pipefail
w=${T3CODE_WORKTREE_PATH:-$(git rev-parse --show-toplevel)}
case "$w" in "$HOME"/.t3/worktrees/*/*) ;; *) exit 0 ;; esac
# Ours, by agents/docker's label, or Compose's own.
docker ps -a --format '{{.ID}}|{{.Label "worktree"}}|{{.Label "com.docker.compose.project.working_dir"}}/' |
  awk -F'|' -v w="$w" '$2 == w || index($3, w "/") == 1 { print $1 }' | xargs -r docker rm -fv
docker volume ls -q --filter "label=worktree=$w" | xargs -r docker volume rm
