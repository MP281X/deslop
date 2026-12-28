// Everything left behind after a blow, a dash or a fall.
import {Array, Number, Option, Predicate} from 'effect'

import type {Blade} from './blade.ts'
import type {Picture} from './effects.ts'
import {Ground, STAIN} from './ground.ts'
import type {Place, Stamp} from './ground.ts'
import {weightOf} from './impact.ts'
import {Scratch} from './scratch.ts'

import type {Standing} from '#hands/marks.ts'
import type {Engine} from '#render/engine.ts'
import {hourOf} from '#render/hour.ts'
import type {WireEvent} from '#rules/frame.ts'
import {NAMES} from '#rules/many.ts'
import {atNum, clamp, lerp, smooth} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'
import {FRIENDS} from '#rules/wire.ts'

const DISTANCE = [0.55, 0.8, 1.15]
const LENGTH = [0.3, 0.46, 0.85]
const WIDTH = [0.13, 0.21, 0.38]
const BASE = {bend: 0, strength: 0.92, wait: 0}
const DOWN = new Vec(0, -1, 0)
const ALONG = new Vec(1, 0, 0)
function tile(value: number) {
	return ((value % 256) + 256) % 256
}

function grain(noise: Uint8Array, x: number, z: number, channel: number) {
	const a = Math.floor(x - 0.5)
	const b = Math.floor(z - 0.5)
	function row(j: number) {
		const index = tile(j) * 1024 + channel
		return lerp(atNum(noise, index + tile(a) * 4), atNum(noise, index + tile(Number.increment(a)) * 4), x - 0.5 - a)
	}
	return lerp(row(b), row(Number.increment(b)), z - 0.5 - b) / 255
}

export class Stains {
	readonly ground: Ground
	private readonly noise: Uint8Array
	private readonly from = new Vec()
	private readonly way = new Vec()
	private readonly pools = Array.empty<Place>()
	private readonly scrape = new Scratch()
	constructor(engine: Engine) {
		this.ground = new Ground(engine)
		this.noise = engine.noise
	}

	private under(at: Vec, way: Vec, stamp: Stamp) {
		if (!this.ground.surface.ray(at, DOWN, 3)) return Option.none<Place>()
		return this.ground.lay(way, stamp)
	}

	private thrown(event: WireEvent, frame: Picture, move: string) {
		const weight = event.n === 'hit' ? weightOf(move, event.source) : 2
		this.way.put(event.dx, 0, event.dz)
		if (this.way.length() < 0.3 && event.n === 'hit') {
			const by = Option.getOrUndefined(Array.findFirst(frame.standing, one => one.body.slot === event.source))
			const on = Option.getOrUndefined(Array.findFirst(frame.standing, one => one.body.slot === event.target))
			if (Predicate.isNotUndefined(by) && Predicate.isNotUndefined(on)) {
				this.way.put(on.at.x - by.at.x, 0, on.at.z - by.at.z)
			}
		}
		this.way.unit()
		const far = atNum(DISTANCE, weight)
		const stamp = {...BASE, kind: STAIN.splat, life: 1.9, long: atNum(LENGTH, weight), wide: atNum(WIDTH, weight)}
		if (this.ground.surface.ray(this.from, this.way, far + 0.5)) {
			this.way.y = event.n === 'die' ? -0.35 : event.dy - 0.35
			this.ground.lay(this.way, {...stamp, wait: 0.06})
		} else {
			this.under(this.from.add(this.way, far + stamp.long * 0.6), this.way, {...stamp, wait: 0.125})
		}
	}

	private wet(x: number, z: number, clock: number) {
		return (
			hourOf(clock).rain > 0.4 ||
			grain(this.noise, x * 1.5 + 31, z * 1.5 + 31, 0) * 0.92 +
				grain(this.noise, x * 5 + 7, z * 5 + 7, 1) * 0.08 +
				(1 - smooth(Math.hypot(x - 1.7, z - 1.1), 0.2, 2.4)) * 0.2 >
				0.56
		)
	}

	private round(kind: number, radius: number, life: number, strength = 0.92, bend = 0) {
		this.under(this.from, ALONG, {bend, kind, life, long: radius, strength, wait: 0, wide: radius})
	}
	private land(event: WireEvent, frame: Picture, move: string, foot: number) {
		this.from.y += 0.4
		if (event.n === 'jump') this.round(STAIN.ring, 0.38, 0.17, 0.8)
		if (event.n === 'step' && event.power > 0.5 && this.wet(event.x, event.z, frame.clock)) {
			this.round(STAIN.ring, 0.24 * clamp(event.power, 0.6, 1.25), 0.21, 0.7)
		}
		if (event.n === 'land' && move !== 'fallcut') {
			this.round(STAIN.ring, 0.55, 0.21, 0.9)
			this.from.y = foot + 0.5
			if (event.power > 1.5) this.round(STAIN.crack, 0.6, 2.4)
		}
		if (event.n === 'slam') {
			this.from.y = event.y + 0.5
			const scale = move === 'fallcut' || event.source >= FRIENDS ? 1.35 : 0.9
			const size = move === 'heavy' ? 1 : scale
			this.round(STAIN.crack, 0.52 * size, 2.4)
			this.round(STAIN.ring, 0.95 * size, 0.25)
		}
	}

	private skid(event: WireEvent, foot: number) {
		const hero = event.source < FRIENDS
		this.from.y = foot + 0.5
		this.way.put(event.dx, 0, event.dz)
		if (event.n === 'dash') {
			this.under(this.from.add(this.way, 0.1), this.way, {
				...BASE,
				kind: STAIN.skid,
				life: 1.3,
				long: hero ? 0.42 : 0.3,
				wide: 0.13
			})
		} else {
			this.under(this.from.add(this.way, -0.2), this.way, {
				...BASE,
				kind: STAIN.skid,
				life: 1.6,
				long: hero ? 0.55 : 0.35,
				wide: 0.15
			})
		}
	}

	hear(event: WireEvent, frame: Picture, blade: Blade) {
		const move = NAMES[event.move] ?? ''
		if (event.n === 'wall' || event.n === 'scrape') {
			if (move === 'body' || !this.scrape.mark(this.ground, event, blade.sweep) || event.soft) {
				return Option.none<WireEvent>()
			}

			return Option.some({
				...event,
				dx: this.scrape.out.x,
				dy: this.scrape.out.y,
				dz: this.scrape.out.z,
				x: this.scrape.spark.x,
				y: this.scrape.spark.y,
				z: this.scrape.spark.z
			})
		}
		this.from.put(event.x, event.y, event.z)
		if (event.n === 'hit' || event.n === 'die' || event.n === 'deep') this.thrown(event, frame, move)
		else this.feet(event, frame, move)
		return Option.some(event)
	}

	private feet(event: WireEvent, frame: Picture, move: string) {
		const slot = event.n === 'stagger' ? event.target : event.source
		for (const one of frame.standing) {
			if (slot === one.body.slot) {
				const foot = one.at.y + one.body.ground.ride
				if (event.n === 'broken' || (event.n === 'stagger' && frame.calm)) {
					this.from.put(one.at.x, Number.increment(foot), one.at.z)
					this.round(STAIN.crack, 1.75, 1.5, 1, 1)
				} else if (event.n === 'dash' || event.n === 'dashend') {
					this.skid(event, foot)
				} else {
					this.land(event, frame, move, foot)
				}
			}
		}
	}
	private pool(one: Standing) {
		const old = this.pools[one.body.slot]
		if (one.body.ink <= 0) {
			if (Predicate.isNotUndefined(old) && old.pool >= 0) {
				old.close()
				old.sink(-1)
			}
			return
		}
		const grow = smooth(one.body.ink, 0.05, 0.75)
		if (Predicate.isNotUndefined(old) && old.pool >= 0 && old.count > 0) {
			old.sink(grow)
			return
		}
		this.from.difference(one.body.rig.pelvis.at, one.body.place)
		this.from.put(one.at.x + this.from.x, one.at.y + this.from.y + 0.3, one.at.z + this.from.z)
		Option.map(
			this.under(this.from, ALONG, {...BASE, kind: STAIN.pool, life: 60, long: 1.05, strength: 0.95, wide: 1.05}),
			pool => {
				this.pools[one.body.slot] = pool
				pool.sink(grow)
			}
		)
	}
	step(frame: Picture) {
		for (const one of frame.standing) if (one.body.kind.foe) this.pool(one)
		this.ground.step(frame.seconds)
	}
}
