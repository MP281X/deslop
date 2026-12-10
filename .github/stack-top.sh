#!/usr/bin/env bash
# Prints true when HEAD tops its stack: no other branch builds on it, and it is still its branch's newest push.
# A stack's top holds every lower layer's commits, so only it builds. Git ancestry decides, not pull request bases: a stack push lands before GitHub moves the bases.
set -eo pipefail
head=$(git rev-parse HEAD)
newest=$(git rev-parse "origin/$GITHUB_REF_NAME")
above=$(git branch -r --contains HEAD --format='%(objectname)' | grep -vx "$head" || true)
if [[ $newest == "$head" && -z $above ]]; then echo true; else echo false; fi
