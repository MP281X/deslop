// The land under everybody: one or more shapes, each laid over the ones before it. Pure numbers, the same on every phone.
import {Array, Number, Option, Predicate, pipe} from 'effect'

import type {Variant} from '#game/variant.ts'
import {mix, smooth} from '#rig/space.ts'

export type Stand = {readonly s: number; readonly y: number}

// With `hasTall` there is no ramp before a giant too tall for one.
export type Lie = {readonly hasTall: boolean}

// A shape of land. Everything that repeats should repeat every 256 metres, because that is where the drawing starts counting again.
export type Shape = Variant & {
	// The same height for the graphics chip: the body of `float height(vec2 p, float under)`, with p.x across and p.y along. `profile(u)` reads this shape's own profile, u metres along.
	readonly glsl: string
	// How high it is x across and s along, on top of `under`, the height of the shapes before it.
	readonly height: (x: number, s: number, under: number, lie: Lie) => number
	// Numbers along the way that are too much for the graphics chip to work out; laid down half a metre apart.
	readonly profile: (s: number, lie: Lie) => number
	// Where giant n stands and how high its feet are. The last shape that says so decides.
	readonly stand: Option.Option<(n: number) => Stand>
}

// From so many metres on, these shapes. The land before flows into them over the first metres.
export type Stretch = Lie & {readonly from: number; readonly shapes: readonly Shape[]}
export const SEAM = 64

export class Ground {
	stretches: readonly [Stretch, ...Stretch[]]

	constructor(shapes: readonly Shape[]) {
		this.stretches = [{from: 0, hasTall: false, shapes}]
	}

	// Which shapes these are, for whoever has to notice a change.
	name() {
		return pipe(
			this.stretches,
			Array.flatMap(stretch => [`${stretch.from} ${stretch.hasTall}`, ...Array.map(stretch.shapes, shape => shape.id)]),
			Array.join(' ')
		)
	}

	// Asked a hundred times a frame, so it goes from shape to shape without leaving anything to clean up.
	private over(stretch: Stretch, n: number, x: number, s: number, under: number): number {
		const shape = stretch.shapes[n]
		return Predicate.isUndefined(shape)
			? under
			: this.over(stretch, Number.increment(n), x, s, shape.height(x, s, under, stretch))
	}

	private along(n: number, x: number, s: number, before: number): number {
		const next = this.stretches[n]
		if (Predicate.isUndefined(next) || s <= next.from) return before
		const share = smooth(next.from, next.from + SEAM, s)
		return this.along(Number.increment(n), x, s, mix(before, this.over(next, 0, x, s, 0), share))
	}

	height(x: number, s: number) {
		return this.along(1, x, s, this.over(this.stretches[0], 0, x, s, 0))
	}

	// Where the ramps are and where not, for whoever has to notice a change.
	lie() {
		return pipe(
			this.stretches,
			Array.dedupeAdjacentWith((one, next) => one.hasTall === next.hasTall),
			Array.map((stretch, n) => `${n === 0 ? '' : stretch.from} ${stretch.hasTall}`),
			Array.join(' ')
		)
	}

	// A shape's own profile as this way has it, so many numbers half a metre apart.
	profile(shape: Shape, s: number, count: number) {
		const stretches = Array.filter(this.stretches, stretch => Array.contains(stretch.shapes, shape))
		return Array.makeBy(count, n => this.bend(shape, stretches, s + n / 2))
	}

	private bend(shape: Shape, stretches: readonly Stretch[], s: number) {
		return Array.reduce(stretches, shape.profile(s, this.stretches[0]), (before, stretch, n) => {
			const own = shape.profile(s, stretch)
			return n === 0 ? own : mix(before, own, smooth(stretch.from, stretch.from + SEAM, s))
		})
	}

	// How steep it is along the way, and across it.
	slope(x: number, s: number) {
		return (this.height(x, s + 0.4) - this.height(x, s - 0.4)) / 0.8
	}

	lean(x: number, s: number) {
		return (this.height(x + 0.4, s) - this.height(x - 0.4, s)) / 0.8
	}
}

// Where giant n of this land stands. Shapes laid over the one that places the giants lift their feet.
export function standOn(stretch: Stretch, n: number) {
	return Array.reduce(stretch.shapes, {s: 330 + n * 330, y: 0}, (stand: Stand, shape) =>
		Option.match(shape.stand, {
			onNone: () => ({s: stand.s, y: shape.height(0, stand.s, stand.y, stretch)}),
			onSome: place => place(n)
		})
	)
}
