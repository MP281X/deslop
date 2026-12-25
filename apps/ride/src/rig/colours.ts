import {Array, Function, Number, Option, String, pipe} from 'effect'

import {mix} from './space.ts'
import type {Vector} from './space.ts'

// Up to sixteen colours (`#a08060 #ffffff`) as the graphics chip takes them: three numbers each, 0 to 1.
export function colours(list: string) {
	const rgb = new Float32Array(48)
	rgb.set(
		pipe(
			String.split(list, ' '),
			Array.flatMap(colour => Array.map([1, 3, 5], from => `0x${String.slice(colour, from, from + 2)}`)),
			Array.map(pair => Option.getOrElse(Number.parse(pair), Function.constant(0)) / 255)
		)
	)
	return rgb
}

// By a rider's place: skin, hair, coat, trim, belt, legs, boots, wrap, glove, board, edge, scarf, white, ink, iris, lips.
export const CLOTHES = Array.map(
	[
		// oxlint-disable-next-line @deslop/lint/no-blue -- cloth and hair in a painting, not a colour of the interface
		'#f3a886 #262842 #f3e8d2 #efd9b0 #a2532b #3a3b62 #a3482b #efdfc0 #a3482b #d9a03a #7d3a26 #ee3a2a #fffaf0 #17141f #c9701f #a8443a',
		'#c98660 #f3e2b4 #f4b62e #fff0c8 #5b3a2a #544a43 #5a4236 #f1e4c6 #5a4236 #c3ccd0 #5b6a78 #f08a1d #fffaf0 #17141f #3f8f5a #94402f',
		// oxlint-disable-next-line @deslop/lint/no-blue -- cloth and hair in a painting, not a colour of the interface
		'#8f5a3c #8a3423 #35a897 #e9d08c #d8b45e #ece0c6 #33525a #e9d08c #33525a #a5683c #4a2f22 #1fb7a6 #fffaf0 #17141f #b98a2b #6e2c26',
		'#f0b89a #d8543c #5f7d3a #f1e0b8 #7a4a28 #4a3a34 #8c5a34 #f1e0b8 #8c5a34 #efe3c8 #8a5a3a #f3efe2 #fffaf0 #17141f #5a7a35 #a8443a'
	],
	colours
)

// The colour of clothes where number `n` belongs.
function colourAt(clothes: Float32Array, n: number) {
	const from = n - (n % 3)
	return [clothes[from] ?? 0, clothes[Number.increment(from)] ?? 0, clothes[from + 2] ?? 0] satisfies Vector
}

// The riders' scarves, by place: whose is whose, in the air and in the menu.
export const SCARVES = Array.map(CLOTHES, clothes => colourAt(clothes, 33))

// The computer's riders are the same figures before somebody woke them: stone, light where their clothes are light.
export const STONE = Array.map(CLOTHES, clothes =>
	clothes.map(
		(_, n) => ([0.66, 0.68, 0.7][n % 3] ?? 0) * (0.3 + 0.7 * Array.reduce(colourAt(clothes, n), 0, Number.max))
	)
)
const STONE_SCARVES = Array.map(STONE, clothes => colourAt(clothes, 33))

// What a rider has of its own, scarf, wings, ribbon and all, on the way from stone, 0, to a person's, 1: its red, green or blue.
export function dyeOf(rider: {readonly person: number; readonly place: number}, channel: number) {
	return mix(STONE_SCARVES[rider.place]?.[channel] ?? 1, SCARVES[rider.place]?.[channel] ?? 1, rider.person)
}

export function scarfOf(rider: {readonly person: number; readonly place: number}): Vector {
	return [dyeOf(rider, 0), dyeOf(rider, 1), dyeOf(rider, 2)]
}
