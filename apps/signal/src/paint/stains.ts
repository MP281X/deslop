// Everything left behind after a blow, a dash or a fall.
import {Array, Number, Option, Predicate} from 'effect'

import type {Blade} from './blade.ts'
import type {Picture} from './effects.ts'
import {Ground, STAIN} from './ground.ts'
import type {Place, Stamp} from './ground.ts'
import {weightOf} from './impact.ts'
import {Run} from './run.ts'
import {Scratch} from './scratch.ts'

import {shiftOf} from '#hands/subject.ts'
import type {Standing} from '#hands/subject.ts'
import type {Engine} from '#render/engine.ts'
import {wet} from '#render/wet.ts'
import type {Fighter} from '#rules/fighter.ts'
import type {WireEvent} from '#rules/frame.ts'
import {NAMES} from '#rules/many.ts'
import {clamp, smooth} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'
import {FRIENDS} from '#rules/wire.ts'

const DISTANCE = [0.55, 0.8, 1.15]
const LENGTH = [0.3, 0.46, 0.85]
const WIDTH = [0.13, 0.21, 0.38]
const BASE = {bend: 0, strength: 0.92, wait: 0}
const DOWN = new Vec(0, -1, 0)
const ALONG = new Vec(1, 0, 0)
export class Stains {
	readonly ground: Ground
	private readonly noise: Uint8Array
	private readonly from = new Vec()
	private readonly way = new Vec()
	private readonly pools = Array.empty<Place>()
	private readonly runs = new WeakMap<Fighter, Run>()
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
		const far = DISTANCE[weight] ?? 0
		const stamp = {...BASE, kind: STAIN.splat, life: 1.9, long: LENGTH[weight] ?? 0, wide: WIDTH[weight] ?? 0}
		if (this.ground.surface.ray(this.from, this.way, far + 0.5)) {
			this.way.y = event.n === 'die' ? -0.35 : event.dy - 0.35
			this.ground.lay(this.way, {...stamp, wait: 0.06})
		} else {
			this.under(this.from.add(this.way, far + stamp.long * 0.6), this.way, {...stamp, wait: 0.125})
		}
	}

	private round(kind: number, radius: number, life: number, strength = 0.92) {
		this.under(this.from, ALONG, {bend: 0, kind, life, long: radius, strength, wait: 0, wide: radius})
	}
	private stepRing(event: WireEvent, frame: Picture, options: {readonly wading: boolean}) {
		if (!options.wading && !(event.power > 0.5 && wet(this.noise, event.x, event.z, frame.clock))) return
		const radius = (options.wading ? 0.34 : 0.24) * clamp(event.power, 0.6, 1.25)
		this.round(STAIN.ring, radius, options.wading ? 0.26 : 0.21, 0.7)
	}

	private slamMark(event: WireEvent, move: string) {
		this.from.y = event.y + 0.5
		const scale = move === 'fallcut' || event.source >= FRIENDS ? 1.35 : 0.9
		const size = move === 'heavy' ? 1 : scale
		this.round(STAIN.crack, 0.52 * size, 2.4)
		this.round(STAIN.ring, 0.95 * size, 0.25)
	}

	private land(event: WireEvent, frame: Picture, move: string, foot: number, options: {readonly wading: boolean}) {
		this.from.y += 0.4
		if (event.n === 'jump') {
			this.round(STAIN.ring, options.wading ? 0.52 : 0.38, options.wading ? 0.24 : 0.17, 0.8)
		} else if (event.n === 'step') {
			this.stepRing(event, frame, options)
		} else if (event.n === 'land' && move !== 'fallcut') {
			if (options.wading) {
				this.round(STAIN.ring, 0.75, 0.28, 0.9)
				return
			}
			this.round(STAIN.ring, 0.55, 0.21, 0.9)
			this.from.y = foot + 0.5
			if (event.power > 1.5) this.round(STAIN.crack, 0.6, 2.4)
		} else if (event.n === 'slam') {
			this.slamMark(event, move)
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
				if (event.n === 'broken' || (event.n === 'stagger' && frame.calm)) {
					this.from.put(one.at.x, Number.increment(one.at.y), one.at.z)
					this.way.put(Math.cos(frame.cam[3]), 0, -Math.sin(frame.cam[3]))
					this.under(this.from, this.way, {
						bend: 1,
						kind: STAIN.crack,
						life: 1.5,
						long: 0.82,
						strength: 1,
						wait: 0,
						wide: 0.24
					})
				} else if (event.n === 'dash' || event.n === 'dashend') {
					this.skid(event, one.at.y)
				} else {
					this.land(event, frame, move, one.at.y, {wading: one.body.waterDepth > 0.04})
				}
			}
		}
	}
	private pool(one: Standing) {
		const old = this.pools[one.body.slot]
		if (one.ink <= 0) {
			if (Predicate.isNotUndefined(old) && old.pool >= 0) {
				old.close()
				old.sink(-1)
			}
			return
		}
		const grow = smooth(one.ink, 0.05, 0.75)
		if (Predicate.isNotUndefined(old) && old.pool >= 0 && old.count > 0) {
			old.sink(grow)
			return
		}
		this.from.sum(one.body.rig.pelvis.at, shiftOf(one))
		this.from.y += 0.3
		Option.map(
			this.under(this.from, ALONG, {...BASE, kind: STAIN.pool, life: 60, long: 1.05, strength: 0.95, wide: 1.05}),
			pool => {
				this.pools[one.body.slot] = pool
				pool.sink(grow)
			}
		)
	}
	step(frame: Picture) {
		for (const one of frame.standing) {
			if (one.body.kind.foe) this.pool(one)
			if (one.body.kind.name === 'caged') {
				const run = this.runs.get(one.body) ?? new Run()
				this.runs.set(one.body, run)
				run.step(one, this.ground, frame.seconds, {calm: frame.calm})
			}
		}
		this.ground.step(frame.seconds)
	}
}
