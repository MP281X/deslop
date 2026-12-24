import {Array, DateTime, Order, Schema, pipe} from 'effect'

import {ageOf} from '@deslop/components/format'

// How strongly each trail is inked, the newest commit first.
const STRENGTHS: readonly number[] = [0.75, 0.55, 0.4, 0.35, 0.3]

// The apps whose work the page shows, by their public names.
export type CommitApp = typeof CommitApp.Type
export const CommitApp = Schema.Literals(['Deploy', 'OPM', 'Scope', 'Stash', 'Trips'])

// When an app last changed, and nothing else of the commit: its message, author and hash stay on GitHub.
export class Commit extends Schema.Class<Commit, {readonly brand: unique symbol}>('portfolio/Commit')({
	app: CommitApp,
	at: Schema.DateTimeUtcFromString
}) {}

// The newest commit of each app, as the build writes them into the page.
export const Commits = Schema.fromJsonString(Schema.Array(Commit))

// One app's trail: its name and age, and its ink.
export class CommitTrail extends Schema.Class<CommitTrail, {readonly brand: unique symbol}>('portfolio/CommitTrail')({
	age: Schema.String,
	app: CommitApp,
	strength: Schema.Finite
}) {}

// Every app keeps its place on the grid, whatever changed last; only its ink and its age move.
export function commitTrails(commits: typeof Commits.Type, now: DateTime.Utc) {
	return pipe(
		commits,
		Array.sort(Order.flip(Order.mapInput(DateTime.Order, (commit: Commit) => commit.at))),
		Array.zip(STRENGTHS),
		Array.map(entry => CommitTrail.make({age: ageOf(entry[0].at, now), app: entry[0].app, strength: entry[1]}))
	)
}
