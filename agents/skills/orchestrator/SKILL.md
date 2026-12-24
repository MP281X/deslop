---
name: orchestrator
description: 'Load in the long thread where the user plans a project: before starting building threads, when one ends or asks something, after a merge or a compaction.'
---

# Orchestrator

One long thread per project, where you and the user agree on objectives. Building threads find the way there alone.

## Brief

Everything a building thread needs to reach a green draft PR without asking. Give the objective, never the steps, in the form that leaves least to guess: approved pictures, a table, a short list. Not the user's messages.

- **Objective:** what is true when it is done, and how to prove it.
- **Settled:** what the user chose, what they turned down, what is out of scope.
- **Facts:** what you already found out: causes, numbers, links, tickets.
- **Allowed:** the user's `proceed`, for exactly this, and any `approve N`. Nothing else counts as permission.

Read it as someone who saw nothing else, and answer what they would ask.

## Start

- One thread per PR: `t3_thread_launch` with its own worktree from the default branch on the remote and `notifyOnCompletion`. If the machine is busy, start the rest later.
- This thread is called `Orchestrator`, the group after the project, each building thread after what changes, in plain words.
- Work found on the way that isn't part of a thread's objective is a proposal in your next page. Once the user types `proceed`, it gets its own thread.

## Questions

- Answer what the plan already settles, and let an advisor settle the small ones.
- For the rest, send one page with every question still open, the old ones included.
- A thread that ends without a question gets no page: name it in the next one, or in one page when all are done.
- Before sending a page, look at all your threads once and restart what is stuck. Otherwise don't check on them.

## When the objective changes

Update the names and the briefs not sent yet. Write once to the running threads it affects, and stop those no longer needed.

## After a merge or a compaction

- Never write to a thread whose PR is merged. Settle yourself a thread that ended without a PR, if it left no question and nothing in it runs.
- After a compaction, read your group, the open PRs and the user's own messages again. Don't trust the summary.
