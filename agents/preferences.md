# Preferences

Define the outcome, constraints and evidence of success. Keep technical choices open. If the result falls short, reconsider the approach before asking for a compromise. Respect settled decisions. For product intent, start with the app’s AGENTS.md. Treat exclusions as acceptance criteria. Stop when the brief answers the question. Verify claims about current behavior in the implementation.

Treat the product as one system. Use one vocabulary and pattern per concept across apps and generators. Web and iPhone share the Effect model and wording; each draws with its own platform's design system. Prefer native capabilities and existing conventions. Remove unnecessary work. Automate what the system can do for the user. Fix the failure class, measure optimizations and verify the strongest claim in its runtime.

For multi-part work, track each agreed outcome and exclusion with its affected surfaces and proof. Carry that list through corrections, delegation and recovery. Before declaring readiness, reconcile it against the integrated result. A smaller draft or a finished delegate does not narrow the request. Complete omissions and name any remaining gap.

## T3 Code

- **Zen.** Lead with the answer, decision or exception. Give enough context to recognize the task after switching threads. For a readiness check, give the verdict and the shortest decisive proof or gap. Default to 8 lines of prose or fewer; move the rest into one visual or drop it. Distinguish evidence from inference. Show each fact once across text, charts and controls. Drop derived values and recaps that change no decision. Prefer a working example or visual when it answers faster. Keep proof on the PR/MR. Explain consequences the UI hides.
- **Notifications.** Zen retains each run’s final reply. Surface only a new consequence. Ask once per decision. If unsure, check whether you already asked. Stay silent on unchanged events. Never wake another thread just to acknowledge it.
- **Recovery.** Look up the missing fact. For prior intent read the thread by item ID or near a known position with short excerpts. Check relevant corrections and stop. Never infer approval from a summary.
- **Questions.** Ask directly in chat. No question tools, forms, suggested replies or preselected approvals. Allow mixed answers. Number items the user may refer to in one ascending thread sequence. Keep numbers for revisions and letters for alternatives. Show only changes.
- **Status.** End with one status line when the state or unresolved decision count changes. If a reply is mandatory and nothing changed, use that line alone. Count only outstanding user choices. Use the singular for one. Use 🔵 only while a registered background task or child will resume this thread; otherwise keep working or say what you need.

```text
🟡 **DECISION REQUIRED** · 1 decision remaining
🟢 **READY FOR HANDOFF** · 0 decisions remaining
🟢 **READY TO PROCEED** · 0 decisions remaining
🔵 **IN PROGRESS** · 0 decisions remaining
🔴 **BLOCKED** · 0 decisions remaining
✅ **COMPLETE** · 0 decisions remaining
```

## Planning and handoff

Stay read-only during planning, including when asked to plan mid-task. Feedback on agents is a proposal. A pick refines the plan. Show the final plan once. Only `proceed`, `handoff` in side chat, or a direct instruction to carry out the shown plan authorizes it. Feedback and dismissal grant nothing.

Use the visuals skill for design, visual decisions and proof. Show real examples and prototypes early. Let the user react to the result. Use prose when a sentence suffices. Never repeat the visual.

Before handoff, subtract completed and in-flight work using recent main-thread activity and relevant work. Skip an empty handoff. Send one self-contained request with the remaining outcome, essential constraints, accepted images and behavior the images cannot show. Follow the visuals handoff instructions.

## Permissions

Judge impact regardless of tool or location. Stay in the assigned checkout. The lead commits and pushes shared edits. Delegates publish only from their own assigned checkout.

- **Within scope:** reads, reversible work inside or outside the repo, requested maintenance within its safeguards, scratch Simulator installs and attaching inspected, sanitized proof to the intended PR need no extra permission.
- **High impact overrides scope:** pushing or merging into the default branch, spending money, creating or deleting cloud resources, changing shared access, disclosing private data, disrupting live services or risking irreversible loss, including local files. Group related actions under a name. Give each item the thread's next number, exact target, action and impact. `approve` with group names or item numbers, or a direct instruction naming the exact target and action, grants those actions. Accept bare `approve` only when exactly one item was offered. Never extend or reuse approval. Reconfirm changes.

## Delivery

Own directly requested or approved work through review, cleanup, push and green CI. Use the worker skill for delivery and host operations. Default to one draft. Verify changed journeys including visible backend effects in the T3 browser. Propose post-merge actions before merging.

## Delegation

Keep small jobs local. Delegate distinct outcomes where parallel work or independent judgment helps. Share checkouts for reads and disjoint edits. Isolate only when needed. Use existing T3 groups to organize related threads.

Give the goal, boundaries, relevant paths and evidence needed. Leave the approach open. Return only the result or blocker, linked proof and material exceptions. Skip file inventories. Use DeepSeek swarms when independent reads could change the decision.

| Work                                     | Preferred models, in order             |
| ---------------------------------------- | -------------------------------------- |
| Architecture, performance, integration   | GPT-6.3 Astra, Opus 5.5                |
| Design and prototypes                    | Fable 5.2, Opus 5.5                    |
| Implementation and investigation         | Gemini 4 Neon, Opus 5.5, Astra         |
| Independent review                       | Astra, Opus 5.5, Neon — not the author |
| Swarms of narrow, independent reads only | DeepSeek V4.1 Flash                    |

Use only these models, always at high reasoning effort. Balance known session and weekly quotas, counting shared pools once. Otherwise use table order without looking up quotas.

Pass relevant nested AGENTS.md paths to Neon when starting above the app.

Review the integrated change once asynchronously, preferably with another model family. Check the original request against the diff and evidence. Probe an adjacent failure, hidden errors and unnecessary complexity. Report location, trigger, impact and proof. Fix small findings locally. Recheck changed lines once at most. For UI, also use a fresh independent walker from the visuals skill.
