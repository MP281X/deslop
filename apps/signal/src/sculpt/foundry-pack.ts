// The foundry as one small file: a header that says where each list starts, then the lists.
import {Array, Function, HashSet, Number, Order, Record, Tuple, pipe} from 'effect'
import type {Schema} from 'effect'

import type {Air} from './foundry-air.ts'
import {WEAR} from './foundry-clay.ts'
import {endsOf, nearest} from './foundry-faces.ts'
import type {Line} from './foundry-line.ts'
import {PIECE} from './foundry-mass.ts'
import type {Skin} from './foundry-skin.ts'
import {KIND} from './foundry-wear.ts'
import type {Worn} from './foundry-wear.ts'
import {Numbers, toJson} from './numbers.ts'
import {distance} from './vectors.ts'

import {clamp} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// The farthest a corner lies from the middle, and where that is.
const SCALE = 160
const SHIFT = -50
const NOWHERE = {high: -9e9, low: 9e9}

type Packed = Float32Array | Int8Array | Int16Array | Int32Array | Uint8Array | Uint16Array | Uint32Array

function toPlace(value: number, axis: number) {
	return clamp(nearest(((axis === 2 ? value - SHIFT : value) / SCALE) * 32_767), -32_767, 32_767)
}

// Neighbours are alike: the step from one to the next packs far smaller.
function stepped<T extends Packed>(list: T, width: number) {
	list.forEach((_value, back) => {
		const index = Number.decrement(list.length) - back
		// oxlint-disable-next-line eslint/no-param-reassign -- In place: these lists hold millions of numbers.
		if (index >= width) list[index] = (list[index] ?? 0) - (list[index - width] ?? 0)
	})
	return list
}

// Three numbers of each corner, with a fourth that says nothing: the graphics chip wants four.
function padded(list: Numbers, toWhole: (value: number, axis: number) => number) {
	const plain = list.plain()
	return Array.makeBy((plain.length / 3) * 4, index => {
		const axis = index % 4
		return axis === 3 ? 0 : toWhole(plain[Math.floor(index / 4) * 3 + axis] ?? 0, axis)
	})
}

type Part = readonly [number, number, number, number, number, number]

// Pieces the page leaves out while they are behind the camera.
class Parts {
	readonly index = new Numbers()
	parts: readonly Part[] = []
	private readonly skin: Skin

	constructor(skin: Skin) {
		this.skin = skin
		const [still, wheel, hoist] = skin.triangles
		this.split(still, Array.range(0, Number.decrement(still.length / 3)), 0)
		for (const list of [wheel, hoist]) this.add(list, Array.range(0, Number.decrement(list.length / 3)))
	}

	// The place of each corner of a triangle along one axis.
	private spots(corners: Float64Array, triangle: number, axis: number) {
		const places = this.skin.places.plain()
		return Array.makeBy(3, index => places[(corners[triangle * 3 + index] ?? 0) * 3 + axis] ?? 0)
	}

	// Both ends of these triangles along one axis.
	private spread(corners: Float64Array, triangles: readonly number[], axis: number) {
		return Array.reduce(triangles, NOWHERE, (ends, triangle) => {
			const spots = this.spots(corners, triangle, axis)
			return {
				high: Number.max(ends.high, Array.max(spots, Order.Number)),
				low: Number.min(ends.low, Array.min(spots, Order.Number))
			}
		})
	}

	// How far apart their middles lie along one axis, and where on average.
	private middles(corners: Float64Array, triangles: readonly number[], axis: number) {
		const middles = Array.map(triangles, triangle => Number.sumAll(this.spots(corners, triangle, axis)) / 3)
		const ends = Array.reduce(middles, NOWHERE, (sofar, middle) => ({
			high: Number.max(sofar.high, middle),
			low: Number.min(sofar.low, middle)
		}))
		return {long: ends.high - ends.low, mean: Number.sumAll(middles) / middles.length, middles}
	}

	private add(list: Numbers, triangles: readonly number[]) {
		const corners = list.plain()
		const first = this.index.length
		for (const triangle of triangles) this.index.add(...corners.subarray(triangle * 3, triangle * 3 + 3))
		const x = this.spread(corners, triangles, 0)
		const y = this.spread(corners, triangles, 1)
		const z = this.spread(corners, triangles, 2)
		const part: Part = [
			first,
			this.index.length - first,
			(x.low + x.high) / 2,
			(y.low + y.high) / 2,
			(z.low + z.high) / 2,
			Math.hypot(x.high - x.low, y.high - y.low, z.high - z.low) / 2
		]
		this.parts = [...this.parts, part]
	}

	// In two across its longer side, until few enough are left.
	private split(list: Numbers, triangles: readonly number[], deep: number) {
		if (triangles.length <= 6000 || deep === 6) {
			this.add(list, triangles)
			return
		}
		const corners = list.plain()
		const across = this.middles(corners, triangles, 0)
		const along = this.middles(corners, triangles, 2)
		const longer = across.long > along.long ? across : along
		const placed = Array.zip(triangles, longer.middles)
		for (const isFar of [false, true]) {
			const half = Array.filter(placed, one => one[1] < longer.mean !== isFar)
			this.split(list, Array.map(half, Tuple.get(0)), Number.increment(deep))
		}
	}
}

// What the camera must not pass: larger faces by the road.
function wallsOf(faces: readonly Worn[], line: Line) {
	const places = new Numbers()
	const triangles = new Numbers()
	const walls = Array.filter(faces, face => {
		const [x, y, z] = face.middle
		const [a, b, c] = endsOf(face.places)
		return (
			face.piece !== PIECE.wheel &&
			face.piece !== PIECE.hoist &&
			face.wear !== WEAR.glow &&
			face.wear !== WEAR.cinder &&
			line.near(x, z, 9).away < 13 &&
			y < 14 &&
			y > -4 &&
			Number.max(distance(a, b), distance(a, c)) > 0.5
		)
	})
	for (const wall of walls) {
		const first = places.length / 3
		places.add(...Array.flatten(wall.places))
		triangles.add(first, Number.increment(first), first + 2)
		if (wall.places.length === 4) triangles.add(first, first + 2, first + 3)
	}
	return {places, triangles}
}

export type Foundry = {
	readonly air: Air
	readonly airLight: ReturnType<Air['light']>
	readonly faces: readonly Worn[]
	readonly header: Record<string, Schema.Json>
	readonly line: Line
	readonly map: Uint8Array
	readonly sheet: Uint8Array
	readonly skin: Skin
}

export function packed(foundry: Foundry) {
	const how = foundry.skin.how.plain()
	const found = new Parts(foundry.skin)
	const walls = wallsOf(foundry.faces, foundry.line)
	const [size, placed] = Array.mapAccum(
		[
			['pos', stepped(Int16Array.from(padded(foundry.skin.places, toPlace)), 4)],
			['nor', stepped(Int8Array.from(padded(foundry.skin.normals, value => nearest(value * 127))), 4)],
			[
				'uv',
				stepped(
					Int32Array.from(foundry.skin.spots.plain(), value => nearest(value * 8192)),
					2
				)
			],
			['how', Uint8Array.from(foundry.skin.how.plain())],
			[
				'rim',
				stepped(
					Uint16Array.from(foundry.skin.rims.plain(), value => Number.min(65_535, nearest((value / SCALE) * 65_535))),
					4
				)
			],
			[
				'luv',
				stepped(
					Uint16Array.from(foundry.skin.lights.plain(), value => (value < 0 ? 0 : nearest((value / 2048) * 65_535))),
					2
				)
			],
			['net', foundry.sheet],
			['probe', foundry.map],
			['airP', new Float32Array(foundry.air.places.plain())],
			['airO', new Float32Array(foundry.air.offsets.plain())],
			['airU', new Float32Array(foundry.air.spots.plain())],
			['airK', foundry.airLight.kinds],
			['airL', foundry.airLight.lights],
			['airI', new Uint16Array(foundry.air.triangles.plain())],
			['index', stepped(new Uint32Array(found.index.plain()), 1)],
			[
				'solidP',
				stepped(
					Int16Array.from(walls.places.plain(), (value, place) => toPlace(value, place % 3)),
					3
				)
			],
			['solidI', stepped(new Uint32Array(walls.triangles.plain()), 1)]
		] as const satisfies readonly (readonly [string, Packed])[],
		0,
		(start, one) => [start + Math.ceil(one[1].byteLength / 4) * 4, {list: one[1], name: one[0], start}]
	)
	const header = new TextEncoder().encode(
		toJson({
			...foundry.header,
			lists: Record.fromIterableWith(placed, one => [
				one.name,
				[one.list.constructor.name, one.start, one.list.length]
			]),
			parts: found.parts,
			plates: pipe(
				how.filter((_picture, index) => index % 4 === 0 && how[Number.increment(index)] === KIND.plate),
				HashSet.fromIterable,
				Array.fromIterable,
				Array.sort(Order.Number)
			),
			scale: SCALE,
			shift: [0, 0, SHIFT] satisfies Vec3
		})
	)
	// The lists start on a multiple of four bytes, so spaces fill the header up.
	const start = Math.ceil((4 + header.length) / 4) * 4
	const file = new Uint8Array(start + size)
	file.subarray(0, start).set(new Uint8Array(start).map(Function.constant(32)))
	new DataView(file.buffer).setUint32(0, start - 4, true)
	file.set(header, 4)
	for (const one of placed) {
		file.set(new Uint8Array(one.list.buffer, one.list.byteOffset, one.list.byteLength), start + one.start)
	}
	return file
}
