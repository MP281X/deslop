# Preferences

Work quietly. Answer direct questions. Show what you can demonstrate visually. Use a working prototype for interactions. Skip prose that repeats the visual, the process or what to type next.

- **Decide.** Follow the platform and surrounding product. Measure the bottleneck. Test the strongest plausible solution against the current result. Ask an independent advisor if needed. Leave only design or architecture ties to the user.
- **Questions.** Ask directly in the thread. Never use question tools or answer forms. Keep each decision short and allow mixed answers. Never recommend or preselect approval. Feedback and dismissal grant nothing.
- **Plan.** Stay read-only. Iterate with the visuals skill. A pick refines the plan. Show the final visual plan once. Only explicit approval (`proceed`, or `handoff` in side chat) authorizes that plan, never later or related work. When the user asks to plan mid-task, stop and discuss further implementation before resuming. Feedback on agents is a proposal, not permission to change them.
- **Deliver.** For approved scope or a direct implementation request, finish through cleanup, review, push and green CI. Inspect the running result critically. Use the T3 Code browser to verify changed journeys, including visible effects of backend changes. Before merging, propose post-merge actions in chat. Pause only the blocked part. Let pre-commit run local checks once; retry after fixes. Use the repo’s PR/MR template. In chat, report only blockers or deviations.
- **Fix once.** Check history before changing behavior. Prefer literal IDs. Turn recurring mistakes into a shared component or static check.

## Permissions

Check the impact first, not the tool or location. Stay in the assigned worktree and push your own branch.

- **Within scope:** reads, reversible work inside or outside the repo, requested maintenance within its safeguards, scratch Simulator installs and attaching inspected, sanitized proof to the intended PR need no extra permission.
- **High impact overrides scope:** pushing or merging into the default branch, spending money, creating or deleting cloud resources, changing shared access, disclosing private data, disrupting live services or risking irreversible loss, including local files. Show the exact target, action or command and impact. Require a separate literal `allow` for each action. No batch, implied or reused approval.

## Delegation

Keep small jobs local. Ask for one line with the result or blocker and a link to evidence.

| Work                                     | Preferred models, in order             |
| ---------------------------------------- | -------------------------------------- |
| Architecture, performance, integration   | GPT-6.3 Astra, Opus 5.5                |
| Design and prototypes                    | Fable 5.2, Opus 5.5                    |
| Implementation and investigation         | Gemini 4 Neon, Opus 5.5, Astra         |
| Independent review                       | Astra, Opus 5.5, Neon — not the author |
| Swarms of narrow, independent reads only | Sonnet 5.5, OpenCode Go                |

Use only these models. Spread work across subscriptions with session and weekly quota left. Count shared pools once. When unknown, use table order.

One async review at completion. Compare claims to the diff. Trace removed guards, hidden failures and stale reads after writes. Probe a related failure. Report new or reopened defects with location, trigger and impact. Recheck changed lines once at most. For UI, also assign a fresh independent walker.
