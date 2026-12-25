// A part that would stand in a door or in the ground steps aside, the shortest way, and stays with the way it took.
import {Array, Function, MutableHashMap, Number, Option, Schema, pipe} from 'effect'

import {add, dot, len, mul, sub} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import {placeBy} from '#shape/pile.ts'
import type {Frame} from '#shape/pile.ts'

const NONE: Vec3 = [0, 0, 0]

// What is in the way: its own frame, and half its size each way with some room.
export type Board = {readonly frame: Frame; readonly half: Vec3}

// Ahead and back, right and left, up and down.
const Way = Schema.Literals([0, 1, 2, 3, 4, 5])
type Took = {readonly at: Vec3; readonly way: Option.Option<typeof Way.Type>}

function along(board: Board, way: typeof Way.Type) {
	if (way < 2) return board.frame.z
	return way < 4 ? board.frame.x : board.frame.y
}

// How far it has to go to be out, on each of the six ways; nothing if it is not in at all.
function depths(points: readonly Vec3[], board: Board, by: Vec3) {
	const need = [0, 0, 0, 0, 0, 0]
	function deepen(at: number, room: number, off: number) {
		need[at] = Number.max(need[at] ?? 0, room - off)
		need[Number.increment(at)] = Number.max(need[Number.increment(at)] ?? 0, room + off)
	}
	return Array.reduce(points, false, (any: boolean, p) => {
		const v = add(sub(p, board.frame.at), by)
		const u = dot(v, board.frame.x)
		const h = dot(v, board.frame.y)
		const w = dot(v, board.frame.z)
		const isWide = Math.abs(u) < board.half[0]
		const isHigh = Math.abs(h) < board.half[1]
		const isDeep = Math.abs(w) < board.half[2]
		if (isWide && isHigh) deepen(0, board.half[2], w)
		if (isHigh && isDeep) deepen(2, board.half[0], u)
		if (isWide && isDeep) deepen(4, board.half[1], h)
		return any || (isWide && isHigh && isDeep)
	})
		? Option.some(need)
		: Option.none()
}

export class Aside {
	private readonly took = MutableHashMap.empty<string, Took>()

	reset() {
		MutableHashMap.clear(this.took)
	}

	// Without a floor it only keeps out of the board. `fade`: how much of an old step is taken back by now.
	step(
		key: string,
		corners: readonly Vec3[],
		frame: Frame,
		room: {readonly board: Board; readonly fade: number; readonly floor: number}
	) {
		const points = Array.map(corners, p => placeBy(frame, p))
		const before = this.took.pipe(
			MutableHashMap.get(key),
			Option.getOrElse(() => ({at: NONE, way: Option.none()}) satisfies Took)
		)
		const now = Option.match(depths(points, room.board, NONE), {
			onNone: () => {
				const back = mul(before.at, 1 - room.fade)
				return {
					at: len(before.at) > 1e-3 && Option.isNone(depths(points, room.board, back)) ? back : NONE,
					way: Option.none()
				} satisfies Took
			},
			onSome: need => {
				const best = Array.reduce(Way.literals, Way.literals[0], (a: typeof Way.Type, b) =>
					(need[b] ?? 0) < (need[a] ?? 0) ? b : a
				)
				const way = pipe(
					before.way,
					Option.filter(w => (need[w] ?? 0) < (need[best] ?? 0) + 0.06),
					Option.getOrElse(Function.constant(best))
				)
				return {
					at: mul(along(room.board, way), (way % 2 === 0 ? 1 : -1) * (need[way] ?? 0)),
					way: Option.some(way)
				} satisfies Took
			}
		})
		const low = Array.reduce(points, 0, (most: number, p) => Number.max(most, room.floor + 0.02 - p[1] - now.at[1]))
		const at = add(now.at, [0, low, 0])
		MutableHashMap.set(this.took, key, {...now, at})
		return {...frame, at: add(frame.at, at)}
	}
}
