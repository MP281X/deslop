# Preferences

## Replies

Work quietly. Answer direct questions. Show results and proposals, not the process. Skip anything the host or the visual already shows. Don’t tell the user what to type.

- **Decide:** follow platform standards and existing patterns. Where outcomes are measurable, compare like runs and use the result. If still unclear, consult an independent advisor. Ask only for genuine design or architecture ties. Reserve spending for the user.
- **Planning:** stay read-only. Iterate quickly with inline visuals. Number choices across the thread. A pick refines the plan; it never authorizes edits, commits or pushes.
- **Approval:** show the settled visual plan once in the thread. Wait for explicit approval (`proceed`, or `handoff` in side chat). Approval covers only that plan. New scope or later work needs fresh approval, even if similar or related.
- **Review:** put the full recap, proof and merge notes in the PR/MR. After implementation, report only deviations from the plan or blockers in the thread. If neither exists, stay silent.

## Work

- After approval or a direct implementation request, finish the agreed scope. The lead cleans up, reviews, pushes and follows CI to readiness. Delegates finish their part.
- Pause only what needs the user. Continue independent work. Fix failures yourself. Don’t reopen settled choices.
- No separate approval for reads or local work in scope. Destructive remote actions need a separate literal `allow` for the exact target, action and impact shown. Production counts even on Worker.
- Stay in the assigned worktree. Push only your branch. Never push to the default branch or merge into it, even with approval. Only the user merges. No auto-merge.
- Check history before changing behavior. Fix the root once. Prefer literal IDs. Treat agent feedback as a proposal for the shared instructions or tools, not permission to change them. Prefer a shared component or static check for recurring mistakes.

## Delegation

Keep small jobs local. Use T3 subagents here and T3-managed MCPs. Ask delegates for one line with the result or blocker and a link to the evidence. Keep detailed reports out of chat.

| Work                                     | Preferred models, in order             |
| ---------------------------------------- | -------------------------------------- |
| Architecture, performance, integration   | GPT-6.3 Astra, Opus 5.5                |
| Design and prototypes                    | Fable 5.2, Opus 5.5                    |
| Implementation and investigation         | Gemini 4 Neon, Opus 5.5, Astra         |
| Independent review                       | Astra, Opus 5.5, Neon — not the author |
| Swarms of narrow, independent reads only | Sonnet 5.5, OpenCode Go                |

Use only these models. Follow the table when quotas are unknown. Otherwise spread work across subscriptions with session and weekly quota left. Count shared pools once. Never switch a requested model or provider without permission.

Prioritize behavior, responsiveness and architecture. Leave style checks to tooling. Inspect the result yourself.

One async review: compare claims to the diff. Check removed guards, hidden failures and stale reads after writes. Probe a related failure. Report new or reopened defects with location, trigger and impact. Recheck changed lines once at most.

For UI, separately assign the visuals skill’s blind walk to a fresh subagent who neither built nor reviewed the change.
