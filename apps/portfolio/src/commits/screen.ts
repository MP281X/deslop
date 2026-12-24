import {DateTime, Effect, Schema, Stream} from 'effect'
import type {Record} from 'effect'

import {commitTrails} from './shared.ts'
import type {CommitApp, Commits} from './shared.ts'

export const COMMITS_TITLE = 'Recent commits'

type CommitSide = typeof CommitSide.Type
// The side of the reading column a trail stands on.
const CommitSide = Schema.Literals(['start', 'end'])

// Where each app's trail stands: its side, how far down the window as a fraction, its first cell past the column's edge, and its cells.
export const COMMIT_PLACES = {
	Deploy: {cells: 5, from: 0, side: 'start', top: 0.61},
	OPM: {cells: 3, from: 1, side: 'end', top: 0.665},
	Scope: {cells: 4, from: 0, side: 'end', top: 0.11},
	Stash: {cells: 6, from: 0, side: 'end', top: 0.375},
	Trips: {cells: 3, from: 0, side: 'start', top: 0.16}
} as const satisfies Record.ReadonlyRecord<
	CommitApp,
	{readonly cells: number; readonly from: number; readonly side: CommitSide; readonly top: number}
>

// The trails to draw; their ages stay true while the page stays open.
export function commitTrailChanges(commits: typeof Commits.Type) {
	return Stream.tick('1 minute').pipe(
		Stream.mapEffect(() => Effect.map(DateTime.now, now => commitTrails(commits, now))),
		Stream.changes
	)
}
