import {Array, Number, Option, Struct, pipe} from 'effect'

import type {Game} from '#rules/game.ts'
import {codeOf, holdsNear} from '#rules/holds.ts'
import {ROPE} from '#rules/passage.ts'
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

// What the phone sends for the hold nearest to a place that his rope gets to from where he is.
export function holdBy(game: Game, slot: number, at: Vec, within = 1) {
	return Option.flatMap(game.m.fighter(slot), me =>
		pipe(
			holdsNear(game.land, new Vec(me.place.x, me.place.y + me.alt, me.place.z), ROPE.hold),
			Array.map(Struct.get('at')),
			Array.filter(one => one.distance(at) < within),
			Array.sortWith(one => one.distance(at), Number.Order),
			Array.findFirst(one => Option.isSome(me.hook.finds(codeOf(one)))),
			Option.map(codeOf)
		)
	)
}
