// The land under everybody: one or more shapes, each laid over the ones before it. Pure numbers, the same on every phone.
import {Array, Number, Option, Predicate, pipe} from 'effect'

import type {Variant} from '#game/variant.ts'
import {mix, smooth} from '#rig/space.ts'

export type Stand = {readonly s: number; readonly y: number}

// A shape of land. Everything that repeats should repeat every 256 metres, because that is where the drawing starts counting again.
export type Shape = Variant & {
	// The same height for the graphics chip: the body of `float height(vec2 p, float under)`, with p.x across and p.y along. `profile(u)` reads this shape's own profile, u metres along.
	readonly glsl: string
	// How high it is x across and s along, on top of `under`, the height of the shapes before it.
	readonly height: (x: number, s: number, under: number) => number
	// Numbers along the way that are too much for the graphics chip to work out; laid down half a metre apart.
	readonly profile: (s: number) => number
	// Where giant n stands and how high its feet are. The last shape that says so decides.
	readonly stand: Option.Option<(n: number) => Stand>
}

// From so many metres on, these shapes. The land before flows into them over the first metres.
export type Stretch = {readonly from: number; readonly shapes: readonly Shape[]}
export const SEAM = 64

export class Ground {
	stretches: readonly [Stretch, ...Stretch[]]

	constructor(shapes: readonly Shape[]) {
		this.stretches = [{from: 0, shapes}]
	}

	// Which shapes these are, for whoever has to notice a change.
	name() {
		return pipe(
			this.stretches,
			Array.flatMap(stretch => [`${stretch.from}`, ...Array.map(stretch.shapes, shape => shape.id)]),
			Array.join(' ')
		)
	}

	// Asked a hundred times a frame, so it goes from shape to shape without leaving anything to clean up.
	private over(shapes: readonly Shape[], n: number, x: number, s: number, under: number): number {
		const shape = shapes[n]
		return Predicate.isUndefined(shape)
			? under
			: this.over(shapes, Number.increment(n), x, s, shape.height(x, s, under))
	}

	private along(n: number, x: number, s: number, before: number): number {
		const next = this.stretches[n]
		if (Predicate.isUndefined(next) || s <= next.from) return before
		const share = smooth(next.from, next.from + SEAM, s)
		return this.along(Number.increment(n), x, s, mix(before, this.over(next.shapes, 0, x, s, 0), share))
	}

	height(x: number, s: number) {
		return this.along(1, x, s, this.over(this.stretches[0].shapes, 0, x, s, 0))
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
export function standOn(shapes: readonly Shape[], n: number) {
	return Array.reduce(shapes, {s: 330 + n * 330, y: 0}, (stand: Stand, shape) =>
		Option.match(shape.stand, {
			onNone: () => ({s: stand.s, y: shape.height(0, stand.s, stand.y)}),
			onSome: place => place(n)
		})
	)
}
