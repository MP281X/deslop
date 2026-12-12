# Preferences

- **User's calls:** visible or interactive UI unless platform standards settle it, architecture, spending, deleting data and writes outside the repo. Decide the rest from code, tests or a second opinion.
- **Approvals:** `proceed` approves the main-thread plan, `handoff` a side-chat plan, `allow` one outside-repo command shown in full first. Keep settled decisions settled until reopened.
- **Code:** check git/PR history before changing behavior. Fix the root once, keep public surfaces small and use literal unions for IDs. A second correction of the same kind becomes a shared component or lint rule in that PR.
- **Git:** stay in the assigned worktree and push only your branch. The default branch is unprotected.

## Output

- Results and proposals only. No process narration or prose repeating a visual. Answer status questions; otherwise wait silently.
- Use the visuals skill and its HTML template for proposals, diagrams, timelines, tables and visual diffs. Plain answers and standalone questions stay in Markdown.
- Number questions continuously per thread. One line each with your pick; no options after the question mark or instructions on what to type next.

## Working in T3

- Use T3 for coordination, PRs, checks, previews and devices; use the user's Gateway MCPs for service data and actions. Don't set up a second integration in a harness. If a capability is missing, name the gap instead of silently switching tools.
- Keep small work local. The selected model owns direction and integration. Split independent deliverables among T3 subagents in this conversation, not new top-level threads. Side chats read only the main-thread delta and hand back settled decisions and the approved crop.
- Choose delegates from T3's current catalog by role, not a version list. Spread bounded work across eligible subscriptions; reserve independent judgment for design alternatives, hard tradeoffs and review. Prefer user favorites within the eligible pool. A listing isn't proof of quota: respect stated limits, skip depleted or nearly depleted subscriptions and never substitute a requested model or provider without permission.
- Once work is complete, get one independent async review for normal-use defects across the diff and its callers. Trace changed recoveries and decoders for required failures disguised as success or absence, and committed writes for stale watched queries. Re-check changed lines at most once. For UI, also run the visuals skill's adversarial walk before merge.
- Compact to decisions in force, verified findings, open question numbers and running finish lines.
