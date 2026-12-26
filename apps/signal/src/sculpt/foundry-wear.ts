// What each face wears: a painting of its own by the road, a picture of a door or a house front, or a sheet that repeats.
import {Array, HashSet, Number, Option, Order, Struct, pipe} from 'effect'

import {WEAR} from './foundry-clay.ts'
import type {Ask} from './foundry-crew.ts'
import {dot} from './foundry-faces.ts'
import type {Face} from './foundry-faces.ts'
import type {Line} from './foundry-line.ts'
import {PIECE} from './foundry-mass.ts'
import {UP, add} from './vectors.ts'

import type {Vec3} from '#rules/math.ts'

// The paintings of the road: which piece of it each covers, how far to either side, and whether the road runs up it.
const ROADS: readonly Road[] = [
	{from: 0, half: 5.4, isUpright: true, to: 7.2},
	{from: 6.8, half: 5.4, isUpright: true, to: 14},
	{from: 13.6, half: 5.9, isUpright: true, to: 21.47},
	{from: 21.1, half: 7, isUpright: true, to: 30.43},
	{from: 30, half: 6.4, isUpright: true, to: 38.53},
	{from: 38.1, half: 3.8, isUpright: false, to: 49.5},
	{from: 49.1, half: 3.9, isUpright: false, to: 60.8},
	{from: 60.4, half: 4.3, isUpright: false, to: 73.3}
]
// The paintings of the walls: the middle of the foot of each, which way it looks, how large it is, and how deep things in it lie.
const WALLS: readonly Wall[] = [
	{at: [13.163, 0.17, -34.853], high: 12, reach: 5, wide: 18, yaw: -0.65},
	{at: [21.987, 0.64, -63.528], high: 11, reach: 4, wide: 16.5, yaw: 0.2194}
]
// The sheet each thing is made of wears; what burns by a pour has one of its own, as the forecourt does.
const SHEETS = [
	[WEAR.brick, 0],
	[WEAR.kerb, 0],
	[WEAR.iron, 1],
	[WEAR.rock, 2],
	[WEAR.timber, 3],
	[WEAR.river, 4],
	[WEAR.glow, 6],
	[WEAR.road, 0]
] as const
// What burns by a pour.
const POUR_SHEET = 4
// The slabs of the forecourt.
const YARD_SHEET = 7
// Pictures with real windows and fires in them.
const BURNING = HashSet.make(5, 6, 8, 9, 12, 13, 14, 15, 22, 23)

type Road = {readonly from: number; readonly half: number; readonly isUpright: boolean; readonly to: number}
type Wall = {
	readonly at: Vec3
	readonly high: number
	readonly reach: number
	readonly wide: number
	readonly yaw: number
}

type Flat = readonly [number, number]

// How a face is drawn: `painted` has a painting of its own, `sheet` repeats, `plate` is a picture, and a `pane` is a lit window.
export const KIND = {glow: 4, painted: 0, pane: 5, plate: 2, river: 3, sheet: 1} as const

export type Worn = Face & {
	readonly kind: number
	// Which painting it wears, if any.
	readonly paint: Option.Option<number>
}

export function isRoad(paint: number) {
	return paint < ROADS.length
}

// Where on a wall a place lies: to its right, above its foot, and behind it.
function onWall(wall: Wall, at: Vec3) {
	const off = add(at, wall.at, -1)
	const sin = Math.sin(wall.yaw)
	const cos = Math.cos(wall.yaw)
	return {behind: -(off[0] * sin + off[2] * cos), right: off[0] * cos - off[2] * sin, up: off[1]}
}

export function paintSpot(line: Line, paint: number, at: Vec3) {
	return pipe(
		Array.get(ROADS, paint),
		Option.map(piece => {
			const unrolled = line.unrolled(at[0], at[2])
			const along = (unrolled.far - piece.from) / (piece.to - piece.from)
			const across = (unrolled.aside + piece.half) / (2 * piece.half)
			return (piece.isUpright ? [across, 1 - along] : [along, across]) satisfies Flat
		}),
		Option.orElse(() =>
			pipe(
				WALLS,
				Array.get(paint - ROADS.length),
				Option.map(wall => {
					const off = onWall(wall, at)
					return [off.right / wall.wide + 0.5, 1 - off.up / wall.high] satisfies Flat
				})
			)
		),
		Option.getOrElse(() => [0, 0] satisfies Flat)
	)
}

// The bright bar under a shut door is iron.
function wearOf(face: Face) {
	if (face.wear !== WEAR.glow || face.piece !== PIECE.kit) return face.wear
	function spread(axis: number) {
		const values = Array.map(face.places, at => at[axis] ?? 0)
		return Array.max(values, Order.Number) - Array.min(values, Order.Number)
	}
	const long = Math.hypot(spread(0), spread(2))
	return spread(1) < 0.3 && long > 4.4 && long < 5.4 ? WEAR.iron : face.wear
}

function kindOf(wear: number) {
	if (wear >= 10) return KIND.plate
	if (wear === WEAR.river) return KIND.river
	return wear === WEAR.glow ? KIND.glow : KIND.sheet
}

type Wish = {readonly far: number; readonly paint: number; readonly way: Vec3}

function roadWish(line: Line, face: Face) {
	const [x, y, z] = face.middle
	const near = line.near(x, z, 9)
	if (Math.abs(face.normal[1]) <= 0.5 || near.far <= -1 || near.away >= 8 || face.wear === WEAR.river) {
		return Option.none()
	}
	const unrolled = line.unrolled(x, z)
	const above = y - unrolled.height
	if (above <= -0.5 || above >= 1.5) return Option.none()
	return pipe(
		ROADS,
		Array.findFirstIndex((road, index) => {
			const end = pipe(
				ROADS,
				Array.get(Number.increment(index)),
				Option.match({onNone: () => road.to, onSome: next => (next.from + road.to) / 2})
			)
			return unrolled.far >= road.from && unrolled.far < end && Math.abs(unrolled.aside) < road.half
		}),
		Option.map(paint => ({far: 1.6 - above, paint, way: UP}) satisfies Wish)
	)
}

// A face wears a painting only where nothing stood before it when it was painted.
export function dress(faces: readonly Face[], line: Line, ask: Ask): readonly Worn[] {
	const wishes = Array.map(faces, face => {
		const wear = wearOf(face)
		const wish =
			face.piece === PIECE.hoist || face.piece === PIECE.yard || wear !== face.wear
				? Option.none<Wish>()
				: Option.orElse(roadWish(line, face), () =>
						Array.findFirst(WALLS, (wall, index) => {
							const way: Vec3 = [Math.sin(wall.yaw), 0, Math.cos(wall.yaw)]
							const off = onWall(wall, face.middle)
							return Math.abs(dot(face.normal, way)) > 0.7 &&
								off.behind > -0.02 &&
								off.behind < wall.reach &&
								Math.abs(off.right) < wall.wide / 2 &&
								off.up > 0 &&
								off.up < wall.high
								? Option.some<Wish>({far: off.behind, paint: ROADS.length + index, way})
								: Option.none()
						})
					)
		return {face: {...face, wear}, wish}
	})
	const open = ask(
		'free',
		Float32Array.from(
			Array.flatMap(wishes, it =>
				Array.flatMap(Option.toArray(it.wish), one => [...it.face.middle, ...one.way, one.far])
			)
		)
	)
	const [, worn] = Array.mapAccum(wishes, 0, (asked, it) => {
		const paint = pipe(
			it.wish,
			Option.filter(one => open[asked] === 1 || (it.face.wear === WEAR.road && isRoad(one.paint))),
			Option.map(Struct.get('paint'))
		)
		return [
			asked + Option.toArray(it.wish).length,
			{...it.face, kind: Option.isSome(paint) ? KIND.painted : kindOf(it.face.wear), paint} satisfies Worn
		]
	})
	return worn
}

export function isBurning(face: Worn) {
	return face.piece === PIECE.wheel || (face.wear >= 10 && HashSet.has(BURNING, face.wear - 10))
}

// Which picture the page draws it with, in the row its kind says.
export function pictureOf(face: Worn, fires: readonly Vec3[]) {
	return Option.getOrElse(face.paint, () => {
		if (
			face.wear === WEAR.glow &&
			Array.some(fires, fire => Math.hypot(fire[0] - face.middle[0], fire[2] - face.middle[2]) < 3)
		) {
			return POUR_SHEET
		}
		if (face.wear === WEAR.road && face.piece === PIECE.yard) return YARD_SHEET
		return pipe(
			SHEETS,
			Array.findFirst(sheet => sheet[0] === face.wear),
			Option.match({onNone: () => face.wear - 10, onSome: sheet => sheet[1]})
		)
	})
}

// Always the same number between 0 and 1 for the same whole one.
export function chance(index: number) {
	// oxlint-disable-next-line eslint/no-bitwise -- It mixes 32-bit integers.
	const first = Math.imul(index ^ 0x9e_37_79_b9, 0x85_eb_ca_6b)
	// oxlint-disable-next-line eslint/no-bitwise -- It mixes 32-bit integers.
	const second = Math.imul(first ^ (first >>> 13), 0xc2_b2_ae_35)
	// oxlint-disable-next-line eslint/no-bitwise -- It mixes 32-bit integers.
	return ((second ^ (second >>> 16)) >>> 0) / 4_294_967_296
}
