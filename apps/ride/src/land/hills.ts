// Today's land: one long run of hills with banks at the sides.
import {Number, Option} from 'effect'

import type {Lie, Shape} from './ground.ts'

import {TALL_RAMP, isTall} from '#giants/tall.ts'
import {hash, mix, smooth} from '#rig/space.ts'
import {VariantId} from '#room/contract.ts'

// Even knots are valleys, odd ones peaks. Every eighth valley has a giant in it, and the two hills before it are its run-up: a tall one to dive from, a ramp to leave from.
const EVERY = 8
const FIRST = 4
// By a knot's role: 0 the giant's valley, 5 the tall hill, 6 the low valley, 7 the ramp.
const APART = [50, 40, 38, 38, 38, 46, 58, 44]
const HIGH = [1, 17, 2, 19, 3, 33, 0, 18]

// Everything that repeats, repeats every 256 metres.
const TURN = (2 * Math.PI) / 256

class Knots {
	private readonly places = [-70, 0]
	private readonly heights = [6, 33]
	private count = 2
	private last = 0
	private readonly hasTall: boolean

	constructor(lie: Lie) {
		this.hasTall = lie.hasTall
	}

	place(index: number) {
		while (this.count <= index) this.grow(this.count)
		return this.places[index] ?? 0
	}

	profile(s: number) {
		if (s <= this.place(0)) return this.heights[0] ?? 0
		while (this.place(Number.increment(this.last)) <= s) this.last += 1
		while (this.last > 0 && this.place(this.last) > s) this.last -= 1
		const from = this.place(this.last)
		const share = (s - from) / (this.place(Number.increment(this.last)) - from)
		return mix(
			this.heights[this.last] ?? 0,
			this.heights[Number.increment(this.last)] ?? 0,
			(1 - Math.cos(share * Math.PI)) / 2
		)
	}

	private grow(n: number) {
		const role = (((n - FIRST) % EVERY) + EVERY) % EVERY
		const odd = role > 0 && role < 5
		const further = role > 1 && odd ? (hash(1 + n * 3) - 0.5) * 14 : 0
		const range = n % 2 === 1 ? 8 : 4
		const higher = odd ? (hash(n * 7 + 2) - 0.5) * range : 0
		this.places[n] = (this.places[Number.decrement(n)] ?? 0) + (APART[role] ?? 0) + further
		const isLow = this.hasTall && role === 7 && isTall(Number.increment(n - FIRST) / EVERY)
		this.heights[n] = isLow ? TALL_RAMP : (HIGH[role] ?? 0) + higher
		this.count += 1
	}
}

const knots = new Knots({hasTall: false})
const flat = new Knots({hasTall: true})
function profile(s: number, lie: Lie) {
	return (lie.hasTall ? flat : knots).profile(s)
}

export const hills: Shape = {
	glsl: `
	float a=abs(p.x),b=5.*sin(p.x*.055+p.y*TURN*3.)-5.*sin(p.y*TURN*3.);
	return under+profile(p.y+b)*(1.-.35*smoothstep(20.,90.,a))
		+smoothstep(17.,74.,a)*(20.+9.*sin(p.y*TURN*2.+(p.x>0.?1.3:4.))+5.*sin(p.y*TURN*5.+p.x*.05))
		+.006*p.x*p.x*(1.-smoothstep(20.,60.,a));`,
	height(x, s, under, lie) {
		const away = Math.abs(x)
		const bend = 5 * Math.sin(x * 0.055 + s * TURN * 3) - 5 * Math.sin(s * TURN * 3)
		const bank =
			smooth(17, 74, away) *
			(20 + 9 * Math.sin(s * TURN * 2 + (x > 0 ? 1.3 : 4)) + 5 * Math.sin(s * TURN * 5 + x * 0.05))
		return (
			under +
			profile(s + bend, lie) * (1 - 0.35 * smooth(20, 90, away)) +
			bank +
			0.006 * x * x * (1 - smooth(20, 60, away))
		)
	},
	id: VariantId.make('hills'),
	name: 'Hills',
	profile,
	stand: Option.some(n => ({s: knots.place(FIRST + n * EVERY) - 4, y: 1}))
}
