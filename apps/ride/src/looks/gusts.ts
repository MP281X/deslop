// The roads of wind in the air: strokes that run along them and round their middle.
import {Array, Number, Predicate, pipe} from 'effect'

import {Stroke} from '#game/strokes.ts'
import type {World} from '#game/world.ts'
import type {Wind} from '#land/land.ts'
import {hash, mix, smooth} from '#rig/space.ts'
import type {Vector} from '#rig/space.ts'

// Strokes in one road.
const ROAD = 80
const COLOURS: readonly Vector[] = [
	[1, 0.84, 0.5],
	[0.98, 0.98, 0.95],
	[0.98, 0.98, 0.95],
	[0.72, 0.87, 0.98],
	[0.72, 0.87, 0.98]
]
// Three roads at once are all one sees.
export const GUSTS = ROAD * 3

class Gust extends Stroke {
	readonly road: number
	private readonly n: number

	constructor(n: number) {
		super()
		// Every road has the same strokes, so none jumps when a road ends and the next one takes its place.
		this.n = n % ROAD
		this.road = Math.floor(n / ROAD)
		this.seed = hash(this.n * 2.2)
		this.colour = COLOURS[this.n % COLOURS.length] ?? this.colour
	}

	still() {
		this.life = 0
	}

	run(wind: Wind, now: number, eye: Vector, origin: number) {
		const long = wind.to - wind.from
		const share = hash(this.n * 3.3 + wind.from) + (now * 52 * mix(0.8, 1.2, hash(this.n))) / long
		this.life = 1
		this.age = share - Math.floor(share)
		this.s = wind.from + this.age * long
		const angle = hash(this.n * 7.1) * 6.283 + this.age * 2.2
		const out = Number.increment(7 * hash(this.n * 1.7) ** 1.4)
		this.x = wind.x(this.s) + Math.cos(angle) * out
		this.y = Number.increment(wind.y(this.s)) + Math.sin(angle) * out * 0.7
		// Where the wind goes there.
		this.vs = 60
		this.vx = (wind.x(Number.increment(this.s)) - wind.x(this.s)) * 60
		this.vy = (wind.y(Number.increment(this.s)) - wind.y(this.s)) * 60
		// Slim before the eye, or one stroke would fill the screen.
		const slim = smooth(5, 34, Math.hypot(this.x - eye[0], this.y - eye[1], origin - this.s - eye[2]))
		this.wide = mix(0.22, 0.52, hash(this.n * 5)) * mix(0.12, 1, slim)
		this.long = mix(6, 13, hash(this.n * 9)) * mix(0.4, 1, slim)
	}
}

export class Gusts {
	readonly all = Array.makeBy(GUSTS, n => new Gust(n))

	private isBlowing = false

	// Where they are now, seen from `eye` (x, y and -s from `origin`).
	blow(world: World, eye: Vector, origin: number) {
		const winds = pipe(
			world.land.sight(world.mine.rider.s),
			Array.flatMap(things => things.winds),
			Array.filter(wind => wind.to > world.mine.rider.s - 10 && wind.from < world.mine.rider.s + 420)
		)
		const isEmpty = Array.isReadonlyArrayEmpty(winds)
		if (isEmpty && !this.isBlowing) return
		this.isBlowing = !isEmpty
		for (const gust of this.all) {
			const wind = winds[gust.road]
			if (Predicate.isUndefined(wind)) gust.still()
			else gust.run(wind, world.time, eye, origin)
		}
	}
}
