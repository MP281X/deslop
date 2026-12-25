// The land under everybody: one or more shapes, each laid over the ones before it. Pure numbers, the same on every phone.
import {Array, Number, Option, Predicate, pipe} from 'effect'

import type {Variant} from '#game/variant.ts'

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

export class Ground {
	public shapes: readonly Shape[]

	public constructor(shapes: readonly Shape[]) {
		this.shapes = shapes
	}

	// Which shapes these are, for whoever has to notice a change.
	public name() {
		return pipe(
			this.shapes,
			Array.map(shape => shape.id),
			Array.join(' ')
		)
	}

	// Asked a hundred times a frame, so it goes from shape to shape without leaving anything to clean up.
	private over(n: number, x: number, s: number, under: number): number {
		const shape = this.shapes[n]
		return Predicate.isUndefined(shape) ? under : this.over(Number.increment(n), x, s, shape.height(x, s, under))
	}

	public height(x: number, s: number) {
		return this.over(0, x, s, 0)
	}

	// How steep it is along the way, and across it.
	public slope(x: number, s: number) {
		return (this.height(x, s + 0.4) - this.height(x, s - 0.4)) / 0.8
	}

	public lean(x: number, s: number) {
		return (this.height(x + 0.4, s) - this.height(x - 0.4, s)) / 0.8
	}

	// Shapes laid over the one that places the giants lift their feet.
	public stand(n: number) {
		const none: Stand = {s: 330 + n * 330, y: 0}
		return Array.reduce(this.shapes, none, (stand, shape) =>
			Option.match(shape.stand, {
				onNone: () => ({s: stand.s, y: shape.height(0, stand.s, stand.y)}),
				onSome: place => place(n)
			})
		)
	}
}
