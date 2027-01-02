import {Array, Number, Option, pipe} from 'effect'

import {exactCos, exactSin} from '#rules/exact.ts'
import type {Game} from '#rules/game.ts'
import {codeOf, holdsAt} from '#rules/holds.ts'
import {EIGHTHS} from '#rules/math.ts'
import type {Solid} from '#rules/solid.ts'
import {Vec} from '#rules/vector.ts'

// Solids on a flat floor, as a part of a land.
export function standing(solids: readonly Solid[]) {
	return {
		floor: (x: number, z: number, y: number) =>
			Array.reduce(solids, 0, (top, solid) =>
				solid.stand && solid.y1 <= y + 0.35 && solid.covers(x, z) ? Number.max(top, solid.y1) : top
			),
		near: (x: number, z: number, r: number) =>
			Array.filter(solids, solid => Math.hypot(solid.centre.x - x, solid.centre.z - z) < solid.far + r)
	}
}

// Round a place on top of something, and a little under that.
const ROUND = Array.flatMap([0, 0.5, 1], deep =>
	Array.map(EIGHTHS, turn => ({deep, x: exactSin(turn), z: exactCos(turn)}))
)

// What the phone sends for a hold near a place that his rope gets to from where he is.
export function holdBy(game: Game, slot: number, at: Vec, within = 1) {
	return Option.flatMap(game.m.fighter(slot), me =>
		pipe(
			ROUND,
			Array.map(by => new Vec(at.x + by.x * within, at.y - by.deep * within, at.z + by.z * within)),
			Array.prepend(at),
			Array.flatMap(spot => holdsAt(game.land, spot, within)),
			Array.sortWith(hold => hold.distance(at), Number.Order),
			Array.map(codeOf),
			Array.findFirst(code => Option.isSome(me.hook.finds(code)))
		)
	)
}
