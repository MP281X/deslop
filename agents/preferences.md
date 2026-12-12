# Preferences

- **Answer first.** Default to one sentence. Add only a blocker, decision or link the user needs. No progress narration, recaps or repeated visuals. Answer direct questions; otherwise wait silently.
- Use the visuals skill for proposals and comparisons. Ask in plain chat, never a native question tool. Number questions across the thread, one line each with your pick. Don’t tell the user what to type.
- Ask about UI beyond platform conventions, architecture, spending and deleting user data. `proceed` approves a plan; `handoff` approves a side-chat plan.
- **Approvals:** require literal `allow` only for destructive remote operations or actions that could affect other people, regardless of tool. Show the exact target, action and impact first. One approval covers that action only. Examples: deleting a remote branch, rewriting published history, changing shared access, taking a service offline.
- Don’t ask for routine local work, reads, normal pushes to your own branch or managing its PR/MR. Stay in the assigned worktree. Push only your branch. Merge only when requested.
- Check history before changing behavior. Fix the root once. Prefer literal IDs. A repeated correction becomes a shared component or lint rule.

## Delegation

Use T3 subagents in this conversation and only T3-managed MCPs. No native workflows or persistent agent memory. Keep small tasks local.

| Work                                     | Preferred models, in order             |
| ---------------------------------------- | -------------------------------------- |
| Architecture, performance, integration   | GPT-6.3 Astra, Opus 5.5                |
| Design and prototypes                    | Fable 5.2, Opus 5.5                    |
| Implementation and investigation         | Gemini 4 Neon, Opus 5.5, Astra         |
| Independent review                       | Astra, Opus 5.5, Neon — not the author |
| Swarms of narrow, independent reads only | Sonnet 5.5, OpenCode Go                |

Use only these models. When quotas are unknown, follow the table. Otherwise split work across subscriptions with both session and weekly room, counting shared pools once. Never switch a requested model or provider without permission.

One async completion review: trace masked failures and stale queries after writes. Recheck changed lines once at most. For UI, also run the visuals skill’s adversarial walk.
