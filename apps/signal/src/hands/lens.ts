// Where a place in the world is on the glass, in points, and what is there already.
import {Array, Number, Option, pipe} from 'effect'

import type {Edges} from './glass.ts'
import type {Dot} from './strokes.ts'

import {CORNER} from '#menu/plans.ts'
import {clamp, f32, larger} from '#rules/math.ts'

const SIGNED = {absolute: false}
export type Spot = {readonly x: number; readonly y: number; readonly z: number}

// Where on the glass, and how far ahead.
export type Seen = {readonly far: number; readonly x: number; readonly y: number}

export class Lens implements Edges {
	// Physical top inset, independent of the menu below the HUD.
	readonly corner: number
	readonly high: number
	readonly left: number
	readonly low: number
	readonly right: number
	readonly top: number
	readonly view: Float32Array<ArrayBuffer>
	readonly wide: number

	constructor(edges: Edges & {readonly corner: number}, view: Float32Array<ArrayBuffer>) {
		this.corner = edges.corner
		this.high = edges.high
		this.left = edges.left
		this.low = edges.low
		this.right = edges.right
		this.top = edges.top
		this.view = view
		this.wide = edges.wide
	}

	private row(nth: number, at: Spot) {
		return (
			f32(this.view, nth) * at.x +
			f32(this.view, nth + 4) * at.y +
			f32(this.view, nth + 8) * at.z +
			f32(this.view, nth + 12)
		)
	}

	// `far` is how far ahead it is, below 0 behind.
	project(at: Spot, options = SIGNED) {
		const far = this.row(3, at)
		const k = (far < 0 && !options.absolute ? -1 : 1) / larger(Math.abs(far), options.absolute ? 0.1 : 0.05)
		return {
			far,
			x: (this.row(0, at) * k * 0.5 + 0.5) * this.wide,
			y: (0.5 - this.row(1, at) * k * 0.5) * this.high
		} satisfies Seen
	}

	sees(at: Spot) {
		return Option.liftPredicate(this.project(at), spot => spot.far >= 0.1)
	}

	// It is in the picture.
	holds(at: Spot) {
		const spot = this.project(at)
		return spot.far > 0.3 && spot.x > 0 && spot.x < this.wide && spot.y > 0 && spot.y < this.high
	}

	// Points his own life is drawn along, in the upper left corner.
	get life() {
		return clamp(this.wide * 0.3, 64, Number.min(200, this.wide - this.left - this.right - CORNER - 30))
	}

	// Points of a metre standing that far off.
	metre(far: number) {
		return (f32(this.view, 5) * this.high * 0.5) / far
	}

	// Metres of a point, a metre away.
	get grain() {
		return 2 / (Math.hypot(f32(this.view, 1), f32(this.view, 5), f32(this.view, 9)) * this.high)
	}
}

// Where fighters stand: no thumb's mark covers their feet.
export class Feet {
	private readonly boxes: readonly {
		readonly x0: number
		readonly x1: number
		readonly y0: number
		readonly y1: number
	}[]
	private readonly lens: Lens

	constructor(lens: Lens, places: readonly Spot[]) {
		this.lens = lens
		this.boxes = pipe(
			places,
			Array.map(place => lens.project({x: place.x, y: place.y + 0.1, z: place.z})),
			Array.filter(spot => spot.far >= 0.3),
			Array.map(spot => ({
				x0: spot.x - lens.metre(spot.far) * 0.55,
				x1: spot.x + lens.metre(spot.far) * 0.55,
				y0: spot.y - lens.metre(spot.far) * 0.3,
				y1: spot.y + lens.metre(spot.far) * 0.22
			}))
		)
	}

	// Sideways off them, the shorter way that has room.
	clear(at: Dot, round: number) {
		return Array.reduce([...this.boxes, ...this.boxes], at.x, (x, box) => {
			if (x + round <= box.x0 || x - round >= box.x1 || at.y + round <= box.y0 || at.y - round >= box.y1) return x
			const gap = Number.increment(round)
			const near = box.x0 - gap
			const far = box.x1 + gap
			const hasFar = far < this.lens.wide - this.lens.right - round
			if (near > this.lens.left + round && (!hasFar || x - near < far - x)) return near
			return hasFar ? far : x
		})
	}
}
