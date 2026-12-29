// Short drawings at 24 pictures per second. A parry follows the two actual
// weapons; the torn edge on the glass belongs only to the player struck.
import {Array, Function, Number, Option, Predicate, String, pipe} from 'effect'

import type {Blade} from './blade.ts'
import {Contact} from './contact.ts'
import type {Picture} from './effects.ts'
import {DYE, MARK, grain, ink} from './pen.ts'
import type {Pen} from './pen.ts'
import {bone} from './trail.ts'

import type {WireEvent} from '#rules/frame.ts'
import {NAMES} from '#rules/many.ts'
import {clamp, forRange, larger, smaller} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'
import {FRIENDS} from '#rules/wire.ts'

const SHOTS = ['hit', 'deep', 'parry', 'block', 'die', 'fallcut', 'wall']
const LENGTH = [0.95, 1.35, 2.3]
const WIDTH = [0.05, 0.075, 0.125]
const THIN = [1, 0.86, 0.55, 0.3, 0.18, 0.1]
const GROW = [0.86, 1, 1.04, 1.06, 1.07, 1.07]
const SPRAY = [1.15, 1.4, 1.9]
const SPREAD = [0.3, 0.36, 0.42]
const TORN = [0.3, 0.24, 0.15, 0.07]
const PARRY = [1, 0.85, 0.58, 0.36]
const FOE = [1.7, 2, 2.1, 2.1, 2.1]
const HERO = [2.7, 3.2, 3.3, 3.3, 3.3]
const BLOCK = [1, 0.7, 0.3]
const LAST = [2.3, 2.7, 2.8, 2.8, 2.8, 2.8]
const FADE = [0.14, 0.12, 0.08, 0.05, 0.03, 0.015]
const PLUNGE = [0.5, 1.1, 1.5, 1.5, 1.2, 0.8]
const DISTANCE = [0.04, 0.3, 0.62]
const STREAK = [0.55, 0.5, 0.26]
const SIZE = [0.0095, 0.007, 0.0045]
const THIRD_RE = /3|fallcut|slam/u

export function weightOf(move: string, source: number) {
	if (String.includes(move, 'heavy')) return 2
	return source >= FRIENDS || THIRD_RE.test(move) ? 1 : 0
}

class Impact {
	private readonly pen: Pen
	private readonly at = new Vec()
	private readonly way = new Vec()
	private readonly dir = new Vec()
	private readonly side = new Vec()
	private readonly spot = new Vec()
	private readonly trail = new Contact()
	private traced = false
	private start = 0
	private life = 0
	private seed = 0
	private angle = 0
	private mine = 0
	private his = 0
	private k = 0
	private scale = 0
	private weight = 0
	private colour = -1
	private event: Option.Option<WireEvent> = Option.none()
	constructor(pen: Pen) {
		this.pen = pen
	}

	fire(
		event: WireEvent,
		blade: Blade,
		defender: Option.Option<Blade>,
		how: {readonly colour: number; readonly seed: number; readonly wall: number}
	) {
		this.colour = how.colour
		this.event = Option.some(event)
		this.seed = how.seed
		this.start = how.wall
		this.at.put(event.x, event.y, event.z)
		this.way.put(event.dx, event.dy, event.dz)
		this.traced = false
		this.life = 0.25
		if (event.n === 'hit') this.strike(event, blade)
		if (event.n === 'deep') this.weight = 2
		if (event.n === 'die' || event.n === 'block') this.way.y = 0
		if (event.n === 'block' || event.n === 'wall') this.life = 0.17
		if (event.n === 'parry') {
			this.life = 0.21
			this.way.put(-event.dx, 0, -event.dz)
			this.mine = Option.match(defender, {onNone: Function.constant(0), onSome: b => this.edge(b)})
			this.his = this.edge(blade)
			if (Math.abs(Math.sin(this.mine - this.his)) < 0.5) this.his = this.mine + 1.25
			blade.disarm()
		}
	}
	private edge(blade: Blade) {
		this.dir.difference(blade.sweep.tip, blade.sweep.base)
		return this.pen.angle(this.dir.x, this.dir.y, this.dir.z)
	}
	private strike(event: WireEvent, blade: Blade) {
		const move = NAMES[event.move] ?? ''
		this.weight = weightOf(move, event.source)
		if (this.weight === 2 && event.source >= FRIENDS) return
		this.life = 0.21
		if (blade.red) return
		this.trail.capture(blade.sweep, this.at, this.way, this.weight)
		this.traced = true
		blade.stop()
	}
	draw(frame: Picture) {
		const age = frame.wall - this.start
		const event = Option.getOrUndefined(this.event)
		if (age >= this.life || Predicate.isUndefined(event)) return
		this.pen.dip(this.colour)
		this.k = smaller(Math.floor(age * 24 + 0.001), Number.decrement(Number.round(this.life * 24, 0)))
		this.angle = this.pen.angle(this.way.x, this.way.y, this.way.z)
		this.scale = clamp(this.pen.forward.dot(this.spot.difference(this.at, this.pen.eye)) / 4.4, 1, 2.2) ** 0.75
		if (event.n === 'hit' || event.n === 'deep') this.hit(event, frame)
		if (event.n === 'parry') this.parry()
		if (event.n === 'block') this.block()
		if (event.n === 'wall' && this.k < 3) this.sparks(this.angle, 5, 0.75, clamp(event.power, 0.8, 1.5))
		if (event.n === 'fallcut') this.plunge(frame, event.source)
		if (event.n === 'die') this.last()
	}
	private slash(
		angle: number,
		length: number,
		width: number,
		core: number,
		wear: number,
		brush: Option.Option<{readonly bend: number; readonly seed: number}> = Option.none()
	) {
		this.pen.direction(angle, this.dir)
		this.pen.direction(angle + Math.PI / 2, this.side)
		this.pen.choose(ink(MARK.slash, core, DYE.ink), Option.getOrUndefined(brush)?.seed ?? this.seed, 2, 0.55)
		this.pen.strip(13, {flat: false}, wear, (point, t) => {
			point
				.sum(this.at, this.dir, (t - 0.46) * length)
				.add(this.side, (1 - Number.decrement(2 * t) ** 2) * (Option.getOrUndefined(brush)?.bend ?? 0.05) * length)
			point.setTip(width * Math.sin(Math.PI * t ** 1.25) ** 0.75 + 0.002)
		})
	}
	private splash(angle: number, length: number, width: number, go: number, seed: number, paint: number) {
		if (!this.pen.room(4, 6)) return
		this.pen.choose(paint, seed, width / length, 0.5)
		this.pen.direction(angle, this.dir)
		this.pen.direction(angle + Math.PI / 2, this.side)
		const first = this.pen.count
		forRange(0, 4, i => {
			const u = Math.floor(i / 2)
			const t = i % 2 === 0 ? -1 : 1
			this.spot.sum(this.at, this.dir, u * length).add(this.side, width * t)
			this.spot.y -= u * 1.2 * go * go * length * 0.12
			this.pen.corner(this.spot, u, t, go, 0)
		})
		this.pen.join(first + 2)
	}
	private sparks(angle: number, count: number, open: number, scale: number) {
		const k: number = this.k
		const q: number = this.seed
		forRange(0, count, i => {
			const a = angle + ((i + 0.5) / count - 0.5) * open + (grain(q, i) - 0.5) * 0.18
			const r = (DISTANCE[k] ?? 0) * scale * (0.7 + 0.6 * grain(q, i + 5))
			const length = (STREAK[k] ?? 0) * scale * (0.45 + 0.8 * grain(q, i + 9))
			const width = (SIZE[k] ?? 0) * larger(1, scale * 0.8)
			this.pen.direction(a, this.dir)
			this.spot.sum(this.at, this.dir, r)
			this.spot.y -= 0.12 * k * k * grain(q, i + 3)
			this.pen.choose(ink(MARK.line, DYE.ink), q + i * 0.17, 1.5, 0.44)
			this.pen.dart(this.spot, this.dir, length, width * 1.9, 0.7)
			this.pen.choose(ink(MARK.line, i % 3 === 0 ? DYE.amber : DYE.white), q + i * 0.17, 1.5, 0.47)
			this.pen.dart(this.spot, this.dir, length, width, 0.7)
		})
	}
	private hit(event: WireEvent, frame: Picture) {
		const hero = event.source < FRIENDS
		const k: number = this.k
		if (this.traced && this.weight === 2) {
			this.trail.heavy(this.pen, this.scale, k, this.seed, frame)
			return
		}
		const frames = this.weight === 2 ? 6 : 5
		const width = (WIDTH[this.weight] ?? 0) * (THIN[k] ?? 0) * this.scale
		const length = (SPRAY[this.weight] ?? 0) * this.scale
		const wide = (SPREAD[this.weight] ?? 0) * this.scale
		this.splash(
			this.angle,
			length,
			wide,
			(k + 0.5) / frames,
			this.seed,
			ink(MARK.splash, DYE.ink, hero ? DYE.wine : DYE.red)
		)
		if (hero) {
			this.splash(
				this.angle + 0.24,
				length * 0.72,
				wide * 0.62,
				smaller(1, Number.increment(k) / frames),
				(this.seed + 0.37) % 1,
				ink(MARK.splash, DYE.red, DYE.wine)
			)
		}
		this.cut(width, k, frames, {hero})
		if (event.target === frame.slot && k < 4) this.torn((TORN[k] ?? 0) * (frame.calm ? 0.5 : 1))
	}
	private cut(width: number, k: number, frames: number, options: {readonly hero: boolean}) {
		const wet = options.hero ? DYE.paper : DYE.red
		const dry = options.hero ? DYE.own : DYE.wine
		const core = k === 0 ? wet : dry
		if (this.traced) {
			this.trail.draw(this.pen, width, k, frames, core, this.seed)
		} else {
			this.slash(
				this.angle,
				(LENGTH[this.weight] ?? 0) * (GROW[k] ?? 0),
				width,
				core,
				k < 2 ? 0 : 0.25 + (0.55 * Number.decrement(k)) / (frames - 2)
			)
		}
	}
	private torn(width: number) {
		if (!this.pen.room(18, 48)) return
		this.pen.choose(ink(MARK.brush, DYE.ink, DYE.wine), this.seed, 1, -9)
		forRange(0, 9, i => {
			const angle = this.angle + Math.PI + (i - 4) * 0.2
			const x = Math.cos(angle)
			const y = Math.sin(angle)
			const m = 1 / larger(Math.abs(x), Math.abs(y))
			const h = width * (1 - ((i - 4) / 4.6) ** 2)
			const wear = this.k > 1 ? 0.3 : 0
			const j = this.pen.corner(this.spot.put(x * m * 1.02, y * m * 1.02, 0), i * 0.3, -0.6, wear, 0)
			this.pen.corner(this.spot.put(x * (m - h), y * (m - h * 0.7), 0), i * 0.3, 1, wear, 0)
			if (i > 0) this.pen.join(j)
		})
	}
	private parry() {
		if (this.k < 4) {
			const g = PARRY[this.k] ?? 0
			this.slash(
				this.his,
				FOE[this.k] ?? 0,
				0.062 * g,
				DYE.red,
				this.k > 2 ? 0.4 : 0,
				Option.some({bend: 0.02, seed: this.seed + 0.4})
			)
			this.slash(
				this.mine,
				HERO[this.k] ?? 0,
				0.088 * g,
				DYE.white,
				this.k > 2 ? 0.35 : 0,
				Option.some({bend: 0.03, seed: this.seed})
			)
		}
		if (this.k < 3) {
			this.sparks(this.angle, 8, 1.1, 1.7 * this.scale)
			this.sparks(this.angle + Math.PI, 5, 0.85, 1.3 * this.scale)
		}
	}
	private block() {
		if (this.k >= 3) return
		this.slash(
			this.angle + Math.PI / 2,
			0.8 * this.scale,
			0.045 * this.scale * (BLOCK[this.k] ?? 0),
			DYE.shade,
			this.k > 1 ? 0.4 : 0
		)
		this.sparks(this.angle + Math.PI, 9, 1.5, 1.25 * this.scale)
	}
	private plunge(frame: Picture, slot: number) {
		for (const one of frame.standing) {
			if (one.body.slot === slot) {
				Option.map(frame.pose(one.nth), pose => {
					bone(pose.pieces, 2, 1.4, this.spot)
					this.dir.put(0, 1, 0)
					forRange(0, 3, i => {
						const offset = Number.decrement(i) * 0.22 + (grain(this.seed, i) - 0.5) * 0.08
						const length = (PLUNGE[this.k] ?? 0) * (0.6 + 0.6 * grain(this.seed, i + 4))
						this.pen.choose(ink(MARK.line, DYE.paper), this.seed + i * 0.2, 1.8, -0.2)
						this.side.sum(this.spot, this.pen.right, offset)
						this.side.y += 0.25
						this.pen.dart(this.side, this.dir, length, 0.012, 0.12, this.k > 3 ? 0.3 : 0)
					})
				})
			}
		}
	}
	private last() {
		this.slash(
			this.angle,
			LAST[this.k] ?? 0,
			FADE[this.k] ?? 0,
			this.k === 0 ? DYE.paper : DYE.red,
			this.k > 2 ? 0.2 * this.k - 0.2 : 0
		)
		this.splash(this.angle, 1.9, 0.6, (this.k + 0.5) / 6, this.seed + 0.2, ink(MARK.splash, DYE.ink, DYE.wine))
	}
}

export class Impacts {
	private readonly ring: Impact[]
	private count = 0
	constructor(pen: Pen) {
		this.ring = Array.makeBy(28, () => new Impact(pen))
	}
	hear(event: WireEvent, frame: Picture, blade: Blade, defender: Option.Option<Blade>) {
		const move = NAMES[event.move] ?? ''
		if (!Array.contains(SHOTS, event.n) || move === 'body') return
		// A kneeling hit also reports deep. Keep its one captured blade path.
		if (event.n === 'deep' && event.source < FRIENDS && weightOf(move, event.source) === 2) return

		const shot = this.ring[this.count % this.ring.length]
		this.count = Number.increment(this.count)
		shot?.fire(event, blade, defender, {
			colour: pipe(
				frame.standing,
				Array.findFirst(one => one.body.slot === event.source),
				Option.match({onNone: Function.constant(-1), onSome: one => one.colour})
			),
			seed: (this.count * 0.618) % 1,
			wall: frame.wall
		})
	}
	draw(frame: Picture) {
		for (const shot of this.ring) shot.draw(frame)
	}
}
