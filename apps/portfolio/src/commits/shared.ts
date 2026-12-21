import {Array, DateTime, Order, Schema, pipe} from 'effect'

import {ageOf} from '@deslop/components/format'

import type {Commit} from './contract.ts'
import {CommitApp} from './contract.ts'

// How strongly each trail is inked, the newest commit first.
const STRENGTHS: readonly number[] = [0.75, 0.55, 0.4, 0.35, 0.3]

// One app's trail: its name and age, and its ink.
export class CommitTrail extends Schema.Class<CommitTrail, {readonly brand: unique symbol}>('portfolio/CommitTrail')({
	age: Schema.String,
	app: CommitApp,
	strength: Schema.Finite
}) {}

// Every app keeps its place on the grid, whatever changed last; only its ink and its age move.
export function commitTrails(commits: readonly Commit[], now: DateTime.Utc) {
	return pipe(
		commits,
		Array.sort(Order.flip(Order.mapInput(DateTime.Order, (commit: Commit) => commit.at))),
		Array.zip(STRENGTHS),
		Array.map(entry => CommitTrail.make({age: ageOf(entry[0].at, now), app: entry[0].app, strength: entry[1]}))
	)
}
