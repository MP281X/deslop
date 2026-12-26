// What the garden is planted in: every face of it, what of it is solid, and where nobody can walk.
import {Array, Number, Tuple, HashSet} from 'effect'

import {Numbers} from './numbers.ts'
import {TAU, Dice, OUT, RIGHT, frame, scaled} from './vectors.ts'

import {UP, add, cross, unit} from '#hero/frames.ts'
import {forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// How bright the four long sides of a plank are.
const SIDES = [0.78, 0.59, 1.16, 0.85]

// What a face is painted with. The shader in `#garden/orchard.ts` knows them by these numbers.
export const KIND = {
	arcade: 28,
	beam: 22,
	bleed: 6,
	canopy: 16,
	clay: 8,
	cobbles: 36,
	core: 27,
	cypress: 19,
	door: 2,
	fall: 11,
	floor: 20,
	glass: 5,
	ivy: 14,
	lemon: 12,
	lily: 15,
	moss: 1,
	pale: 0,
	petal: 26,
	plain: 21,
	plaster: 31,
	rose: 18,
	roseGlass: 4,
	shade: 23,
	shutters: 29,
	spray: 24,
	step: 3,
	sun: 32,
	swallow: 25,
	timber: 9,
	vine: 17,
	water: 10,
	windows: 30
} as const
export const COLD: Vec3 = [0.35, 0.42, 0.55]
export const CREAM: Vec3 = [1.11, 1.08, 1.02]
export const DUSK: Vec3 = [0.21, 0.28, 0.435]
export const WHITE: Vec3 = [1, 1, 1]
// Light, water and whatever flies are drawn after everything else, and see-through.
const AIRY = HashSet.make<readonly number[]>(KIND.fall, KIND.beam, KIND.shade, KIND.spray, KIND.petal)

export type Corner = readonly [number, number]
export type Size = readonly [number, number, number]
export type Slab = readonly [number, number, number, number, number, number, number, number, string]
export type FaceOptions = {
	// A camera passes light and leaves, unless told otherwise.
	readonly isSolid?: boolean
	readonly kind?: number
	readonly panel?: readonly Corner[]
	readonly pigment?: Vec3
}
export type BoxOptions = {
	readonly angle?: number
	readonly kind?: number
	readonly pigment?: Vec3
	readonly top?: number
}
export type LeavesOptions = {
	readonly angle?: number
	readonly bend?: number
	readonly isRound?: boolean
	readonly kind?: number
	readonly pigment?: Vec3
}
export type PlankOptions = {
	readonly height: number
	readonly kind?: number
	readonly pigment?: Vec3
	readonly width: number
}
export type DrumOptions = {
	readonly end: number
	readonly kind: number
	readonly pigment: Vec3
	readonly radius: number
	readonly sides?: number
}

// A colour as it is written in a style sheet.
export function hex(code: number) {
	return [Math.floor(code / 65_536) / 255, (Math.floor(code / 256) % 256) / 255, (code % 256) / 255] satisfies Vec3
}

// The part of its sheet a face shows, from its first corner to its third.
export function panel(u: number, v: number, right: number, low: number) {
	return [
		[u, v],
		[right, v],
		[right, low],
		[u, low]
	] satisfies readonly Corner[]
}

export class Bed {
	readonly air = new Numbers()
	readonly corners = new Numbers()
	readonly dice = new Dice(727)
	readonly drawn = new Numbers()
	slabs: readonly Slab[] = []
	readonly solid = new Numbers()

	// Three or four corners.
	face(points: readonly Vec3[], options: FaceOptions = {}) {
		const kind = options.kind ?? KIND.plain
		const pigment = options.pigment ?? WHITE
		const first = this.corners.length / 9
		for (const one of Array.zip(points, options.panel ?? panel(0, 0, 1, 1))) {
			this.corners.add(...one[0], ...one[1], ...pigment, kind)
		}
		const corners = Array.map(points.length > 3 ? [0, 1, 2, 0, 2, 3] : [0, 1, 2], corner => first + corner)
		if (HashSet.has(AIRY, kind)) this.air.add(...corners)
		else this.drawn.add(...corners)
		const isHard = kind <= KIND.water || kind === KIND.floor || kind === KIND.plain || kind >= KIND.arcade
		if (options.isSolid ?? isHard) this.solid.add(...corners)
	}

	slab(slab: Slab) {
		this.slabs = [...this.slabs, slab]
	}

	// Nobody walks through here, at any height.
	guard(x: number, z: number, width: number, depth: number, angle = 0) {
		this.slab([x, 21, z, width, depth, 35, angle, 0, 'wall'])
	}

	plank(from: Vec3, to: Vec3, plank: PlankOptions) {
		const kind = plank.kind ?? KIND.timber
		const pigment = plank.pigment ?? WHITE
		const along = unit(add(to, from, -1))
		const side = scaled(unit(cross(along, Math.abs(along[1]) > 0.98 ? RIGHT : UP)), plank.width / 2)
		const lift = scaled(unit(cross(along, side)), plank.height / 2)
		function end(point: Vec3) {
			return Tuple.make(
				add(add(point, side), lift),
				add(add(point, side, -1), lift),
				add(add(point, side, -1), lift, -1),
				add(add(point, side), lift, -1)
			)
		}
		const near = end(from)
		const far = end(to)
		Array.forEach(SIDES, (light, index) => {
			const next = Number.increment(index) % 4
			this.face([near[index] ?? from, far[index] ?? to, far[next] ?? to, near[next] ?? from], {
				kind,
				panel: panel(0.01, 0.025, 0.995, 0.21),
				pigment: scaled(pigment, light)
			})
		})
		this.face(near, {kind, pigment})
		this.face(far, {kind, pigment})
	}

	// Width, height and depth, around its middle.
	box(at: Vec3, size: Size, options: BoxOptions = {}) {
		const kind = options.kind ?? KIND.moss
		const pigment = options.pigment ?? WHITE
		const spot = frame(at, options.angle)
		const x = size[0] / 2
		const y = size[1] / 2
		const z = size[2] / 2
		const a = spot(-x, y, z)
		const b = spot(x, y, z)
		const c = spot(x, y, -z)
		const d = spot(-x, y, -z)
		const e = spot(-x, -y, z)
		const f = spot(x, -y, z)
		const g = spot(x, -y, -z)
		const h = spot(-x, -y, -z)
		this.face([a, b, f, e], {kind, pigment})
		this.face([b, c, g, f], {kind, pigment: scaled(pigment, 0.81)})
		this.face([c, d, h, g], {kind, pigment})
		this.face([d, a, e, h], {kind, pigment: scaled(pigment, 0.89)})
		this.face([d, c, b, a], {kind: options.top ?? kind, pigment: scaled(pigment, 1.11)})
		this.face([e, f, g, h], {kind, pigment: scaled(pigment, 0.55)})
	}

	drum(from: Vec3, to: Vec3, drum: DrumOptions) {
		const sides = drum.sides ?? 10
		const along = unit(add(to, from, -1))
		const across = unit(cross(along, Math.abs(along[1]) > 0.95 ? OUT : UP))
		const other = cross(across, along)
		function spot(point: Vec3, radius: number, angle: number) {
			return add(add(point, across, radius * Math.cos(angle)), other, radius * Math.sin(angle))
		}
		forRange(0, sides, index => {
			const a = (TAU * index) / sides
			const b = (TAU * Number.increment(index)) / sides
			const light = 0.69 + 0.39 * Math.sin(a - 0.55)
			const near = spot(to, drum.end, a)
			const next = spot(to, drum.end, b)
			this.face([near, next, spot(from, drum.radius, b), spot(from, drum.radius, a)], {
				kind: drum.kind,
				panel: panel(index / sides, 0.04, Number.increment(index) / sides, 0.94),
				pigment: scaled(drum.pigment, light)
			})
			this.face([near, next, to], {kind: drum.kind, pigment: drum.pigment})
		})
	}

	// A painted tuft: a bowed card, or with `isRound` a closed mass that looks the same from all sides.
	leaves(at: Vec3, width: number, height: number, options: LeavesOptions = {}) {
		const bend = options.bend ?? 0.24
		const isRound = options.isRound ?? false
		const spot = frame(at, options.angle)
		const columns = isRound ? 14 : 5
		function point(u: number, v: number) {
			const wide = 1 - 0.48 * (v - 0.5) ** 2 * 4
			const turn = (u - 0.5) * TAU
			return isRound
				? spot(width * 0.39 * wide * Math.sin(turn), height * (0.5 - v), width * 0.39 * wide * Math.cos(turn))
				: spot(
						width * (u - 0.5),
						height * (0.5 - v),
						width * bend * (1 - Number.decrement(2 * u) ** 2 - 0.48 * Number.decrement(2 * v) ** 2)
					)
		}
		function across(u: number) {
			return isRound ? 1 - Math.abs(Number.decrement(u * 2)) : u
		}
		forRange(0, columns, column => {
			forRange(0, 3, row => {
				const u = column / columns
				const v = row / 3
				const right = Number.increment(column) / columns
				const low = Number.increment(row) / 3
				this.face([point(u, v), point(right, v), point(right, low), point(u, low)], {
					kind: options.kind ?? KIND.canopy,
					panel: panel(across(u), v, across(right), low),
					pigment: scaled(options.pigment ?? WHITE, isRound ? 0.85 + 0.16 * Math.cos(u * TAU + Math.PI * 0.76) : 1)
				})
			})
		})
	}

	// Water that falls `height` metres over an edge, its spray and the wet place it lands on.
	runner(at: Vec3, width: number, height: number, angle = 0) {
		const spot = frame(at, angle)
		this.face([spot(-width / 2), spot(width / 2), spot(width / 2, -height, 0.073), spot(-width / 2, -height, 0.073)], {
			kind: KIND.fall
		})
		const haze = width * 0.77
		this.face(
			[
				spot(-haze, -height + 0.43, 0.192),
				spot(haze, -height + 0.43, 0.192),
				spot(haze, -height - 0.31, 0.192),
				spot(-haze, -height - 0.31, 0.192)
			],
			{kind: KIND.spray, pigment: [0.99, 0.99, 0.93]}
		)
		this.face(
			[
				spot(-width * 0.54, -height, 0.06),
				spot(width * 0.56, -height, 0.06),
				spot(width * 0.56, -height, 0.54),
				spot(-width * 0.54, -height, 0.54)
			],
			{kind: KIND.fall, panel: panel(0, 0.78, 1, 1)}
		)
	}
}
