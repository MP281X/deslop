// Who lives in a place, and what waking them takes. A plan never changes: who is up and about is in the game.
import {Array, Option, Schema, pipe} from 'effect'

import {enemyAt, numberOfEnemy} from './kinds.ts'
import type {EnemyName} from './kinds.ts'
import type {SpawnPoint} from './land.ts'
import type {Spot} from './math.ts'
import type {Tape} from './tape.ts'
import type {Site} from './watershed.ts'

// Every boss fights in two.
export const BossHalf = Schema.Literals(['first', 'second'])

// The ground of a great fight: a dry spot at its edge that looks at the middle, and the stones to run round.
export type Arena = {readonly approach: SpawnPoint; readonly fins: readonly SpawnPoint[]}
export type Encounter = {
	// For the one who fights alone on ground made for it.
	readonly arena: Option.Option<Arena>
	// Where the first of them stands. All keep within `radius` metres of it.
	readonly at: SpawnPoint
	// The stretch of road they walk to and fro. Empty for whoever keeps to one spot.
	readonly beat: readonly Spot[]
	// Metres within which nobody may stand when they appear.
	readonly clear: number
	// Metres above or below at which somebody is no longer there.
	readonly height: number
	// The same in every copy of the world. A land made by hand counts from 0, the country has the key of the field.
	readonly key: number
	readonly population: readonly [typeof EnemyName.Type, ...(typeof EnemyName.Type)[]]
	readonly radius: number
	readonly site: Option.Option<Site>
	// Metres at which they wake.
	readonly wakes: number
}

// Who stands in the middle, and alone if he is a boss.
export function leaderOf(fight: Encounter) {
	return enemyAt(numberOfEnemy(fight.population[0]))
}

export function isBoss(fight: Encounter) {
	return leaderOf(fight).role === 'boss'
}

// Which bosses are away, and until which tick. A ninth takes the place of the one who is back first.
export class Absences {
	private readonly rows = Array.makeBy(8, () => ({key: -1, until: 0}))

	has(key: number, tick: number) {
		return Array.some(this.rows, row => row.key === key && tick < row.until)
	}

	put(key: number, until: number) {
		const row = pipe(
			this.rows,
			Array.findFirst(one => one.key === key),
			Option.getOrElse(() => Array.reduce(this.rows, this.rows[0], (a, b) => (b.until < a.until ? b : a)))
		)
		row.key = key
		row.until = until
	}

	keep(tape: Tape) {
		for (const row of this.rows) {
			tape.keep(row, 'key', 'until')
		}
	}
}
