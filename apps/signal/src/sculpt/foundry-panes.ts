// More lit windows: small panes on bare walls that can be seen from the road, never where something stands before them.
import {Array, HashSet, Number, Order, Tuple, pipe} from 'effect'

import {CLOTH, WEAR} from './foundry-clay.ts'
import type {Ask} from './foundry-crew.ts'
import {chosen, endsOf, nearest, sizeOf} from './foundry-faces.ts'
import type {Line} from './foundry-line.ts'
import {PIECE} from './foundry-mass.ts'
import {NO_LIGHT} from './foundry-skin.ts'
import type {Skin} from './foundry-skin.ts'
import {KIND, chance} from './foundry-wear.ts'
import type {Worn} from './foundry-wear.ts'
import {distance, scaled} from './vectors.ts'

import {add, dot} from '#hero/frames.ts'
import {between} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// The page draws no more lit windows than this.
const MOST = 150
const SQUARE = [
	[-1, -1],
	[1, -1],
	[1, 1],
	[-1, 1]
] as const
const BARE = HashSet.make(
	WEAR.iron,
	WEAR.rock,
	WEAR.timber,
	WEAR.river,
	WEAR.glow,
	CLOTH.long,
	CLOTH.short,
	WEAR.cinder
)

type Pane = {
	readonly across: Vec3
	readonly at: Vec3
	readonly far: number
	readonly high: number
	readonly normal: Vec3
	// The way to the eye that sees it best.
	readonly toEye: Vec3
	readonly wide: number
}

function onPane(pane: Pane, x: number, y: number, off: number) {
	return add(add(add(pane.at, pane.across, pane.wide * x), [0, pane.high * y, 0]), pane.normal, off)
}

// Places on a face to try, by dice numbered from `first` on.
function triesOn(face: Worn, first: number) {
	const [wide, high] = sizeOf(face.places)
	const [a, b, c, d] = endsOf(face.places)
	const isFour = face.places.length === 4
	const area = wide * high * (isFour ? 1 : 0.5)
	if (
		face.piece === PIECE.wheel ||
		face.piece === PIECE.hoist ||
		Math.abs(face.normal[1]) > 0.12 ||
		HashSet.has(BARE, face.wear) ||
		area < 1.2
	) {
		return Array.empty<Vec3>()
	}
	return Array.makeBy(Math.ceil(Number.min(12, area / 3)), index => {
		const x = chance(first + index * 2)
		const y = chance(Number.increment(first + index * 2))
		if (isFour) return between(between(a, b, x), between(d, c, x), y)
		const isOver = x + y > 1
		return add(add(a, add(b, a, -1), isOver ? 1 - x : x), add(c, a, -1), isOver ? 1 - y : y)
	})
}

// A pane at a place on a wall, if one of the eyes on the road sees it well enough.
function paneAt(at: Vec3, normal: Vec3, eyes: readonly Vec3[]) {
	const seen = Array.reduce(eyes, {facing: 0.3, long: 0, way: normal}, (best, eye) => {
		const long = distance(at, eye)
		const way = scaled(add(eye, at, -1), 1 / long)
		const facing = dot(way, normal)
		return long < 78 && facing > best.facing ? {facing, long, way} : best
	})
	if (seen.long === 0) return []
	const flat = Math.hypot(normal[0], normal[2])
	const high = 0.3 + 0.01 * seen.long
	return [
		{
			across: [normal[2] / flat, 0, -normal[0] / flat],
			at,
			far: Number.decrement(seen.long),
			high,
			normal,
			toEye: seen.way,
			wide: high * 0.62
		} satisfies Pane
	]
}

export function lightPanes(skin: Skin, faces: readonly Worn[], line: Line, ask: Ask) {
	const eyes = Array.map([2, 12, 23, 30], far => add(line.bent(far, 0).at, [0, 1.9, 0]))
	const [, tries] = Array.mapAccum(faces, 5000, (first, face) => {
		const places = triesOn(face, first)
		return [first + places.length * 2, Array.map(places, at => ({at, normal: face.normal}))]
	})
	const panes = pipe(
		tries,
		Array.flatten,
		Array.filter(one => {
			const near = line.near(one.at[0], one.at[2], 9)
			return near.away >= 7 && one.at[1] >= -9 && near.far >= 0
		}),
		Array.flatMap(one => paneAt(one.at, one.normal, eyes))
	)
	// Close before a wall all round, and open to where it is seen from.
	const spots = [[0, 0], ...Array.map(SQUARE, one => Tuple.make(one[0] * 1.3, one[1] * 1.2))] as const
	const gaps = ask(
		'gap',
		Float32Array.from(Array.flatMap(panes, pane => Array.flatMap(spots, one => onPane(pane, one[0], one[1], 0.07))))
	)
	const open = ask(
		'free',
		Float32Array.from(Array.flatMap(panes, pane => [...add(pane.at, pane.normal, 0.09), ...pane.toEye, pane.far]))
	)
	const good = pipe(
		panes,
		Array.filter(
			(_pane, index) =>
				open[index] === 1 && gaps.subarray(index * 5, index * 5 + 5).every(gap => gap > 0.045 && gap < 0.095)
		),
		Array.sortWith(pane => chance(nearest(pane.at[0] * 91 + pane.at[2] * 37)), Order.Number)
	)
	Array.forEach(
		chosen(good, MOST, (one, pane) => distance(one.at, pane.at) < 1.1 + pane.far * 0.035),
		(pane, index) => {
			const corners = Array.map(SQUARE, pair =>
				skin.put({
					at: onPane(pane, pair[0], pair[1], 0.05),
					how: [Math.floor(chance(Number.increment(index) * 31) * 8), KIND.pane, 0, 0],
					light: NO_LIGHT,
					normal: pane.normal,
					rims: [1, 1, 1, 1],
					spot: [pair[0], pair[1]]
				})
			)
			skin.triangles[0].add(...Array.map([0, 1, 2, 0, 2, 3], corner => corners[0] + corner))
		}
	)
}
