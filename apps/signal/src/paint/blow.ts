// The drawings of one blow, by what became of it. A parry follows the two actual weapons; the torn edge on the glass
// belongs only to the player struck.
import {Number, Option, pipe} from 'effect'

import {bone} from './bone.ts'
import {Cut} from './cut.ts'
import {sideOf, standingAt} from './effect.ts'
import type {Picture} from './effect.ts'
import {MARK, Point, grain, ink} from './pen.ts'
import type {Pen} from './pen.ts'
import {DYE, VALUES, within} from './values.ts'

import type {EventName} from '#rules/events.ts'
import type {WireEvent} from '#rules/frame.ts'
import {clamp, forRange, larger} from '#rules/math.ts'
import type {Weight} from '#rules/motion.ts'
import {Vec} from '#rules/vector.ts'

const WALL = VALUES.impact.wall
const SLASH = VALUES.impact.slash
const SPLASH = VALUES.impact.splash
const SPARKS = VALUES.impact.sparks
const HIT = VALUES.impact.hit
const TORN = VALUES.impact.torn
const PARRY = VALUES.impact.parry
const BLOCK = VALUES.impact.block
const DIE = VALUES.impact.die
const FALLCUT = VALUES.impact.fallcut

// Of the trunk.
const HIPS = new Vec(0, 1.4, 0)

export class Blow {
	readonly at = new Vec()
	readonly way = new Vec()
	readonly track = new Cut()
	n: EventName = 'hit'
	colour = -1
	power = 0
	seed = 0
	source = -1
	start = -Infinity
	target = -1
	weight: Weight = 'light'
	// Of a parry: how the two weapons lie on the glass.
	mine = 0
	his = 0
	// In this picture: its way on the glass, which of its drawings, and its size, which shrinks less than its distance.
	angle = 0
	drawings = 0
	k = 0
	scale = 0

	begin(event: WireEvent, seed: number, start: number) {
		this.n = event.n
		this.power = event.power
		this.seed = seed
		this.source = event.source
		this.start = start
		this.target = event.target
		this.at.put(event.x, event.y, event.z)
		this.way.put(event.dx, event.n === 'die' || event.n === 'block' || event.n === 'parry' ? 0 : event.dy, event.dz)
		if (event.n === 'parry') this.way.scale(-1)
	}
}

type Slash = {
	readonly bend: number
	readonly core: number
	readonly length: number
	readonly seed: number
	readonly wear: number
	readonly width: number
}
type Splash = {
	readonly length: number
	readonly paint: number
	readonly seed: number
	readonly share: number
	readonly wide: number
}

export class BlowPen {
	private readonly pen: Pen
	private readonly dir = new Vec()
	private readonly side = new Vec()
	private readonly spot = new Point()
	private readonly by: Partial<Record<EventName, (blow: Blow, frame: Picture) => void>> = {
		block: blow => {
			this.block(blow)
		},
		die: blow => {
			this.last(blow)
		},
		fallcut: (blow, frame) => {
			this.plunge(blow, frame)
		},
		hit: (blow, frame) => {
			this.hit(blow, frame)
		},
		parry: blow => {
			this.parry(blow)
		},
		wall: blow => {
			this.sparks(blow, blow.angle, {
				count: WALL.sparks,
				opens: WALL.opens,
				scale: clamp(blow.power, WALL.power.from, WALL.power.to)
			})
		}
	}
	constructor(pen: Pen) {
		this.pen = pen
	}
	draw(blow: Blow, frame: Picture) {
		this.by[blow.n]?.(blow, frame)
	}

	private slash(blow: Blow, angle: number, how: Slash) {
		this.pen.direction(angle, this.dir)
		this.pen.direction(angle + Math.PI / 2, this.side)
		this.pen.choose(ink(MARK.slash, how.core, DYE.ink), how.seed, SLASH.lift)
		this.pen.fade(how.wear)
		this.pen.strip(13, (point, t) => {
			point
				.sum(blow.at, this.dir, (t - SLASH.middle) * how.length)
				.add(this.side, (1 - Number.decrement(2 * t) ** 2) * how.bend * how.length)
			point.setTip(how.width * Math.sin(Math.PI * t ** 1.25) ** 0.75 + 0.002)
		})
	}
	private splash(blow: Blow, angle: number, how: Splash) {
		if (!this.pen.room(4, 6)) return
		this.pen.choose(how.paint, how.seed, SPLASH.lift, how.wide / how.length)
		this.pen.fade(how.share)
		this.pen.direction(angle, this.dir)
		this.pen.direction(angle + Math.PI / 2, this.side)
		const first = this.pen.count
		forRange(0, 4, i => {
			const u = Math.floor(i / 2)
			const v = i % 2 === 0 ? -1 : 1
			this.spot.sum(blow.at, this.dir, u * how.length).add(this.side, how.wide * v)
			this.spot.y -= u * SPLASH.falls * how.share * how.share * how.length
			this.pen.corner(this.spot, u, v, 0)
		})
		this.pen.join(first + 2)
	}
	private sparks(
		blow: Blow,
		angle: number,
		how: {readonly count: number; readonly opens: number; readonly scale: number}
	) {
		const k: number = blow.k
		const seed: number = blow.seed
		if (k >= SPARKS.far.length) return
		forRange(0, how.count, i => {
			this.pen.direction(
				angle + ((i + 0.5) / how.count - 0.5) * how.opens + (grain(seed, i) - 0.5) * SPARKS.scatter,
				this.dir
			)
			this.spot.sum(blow.at, this.dir, (SPARKS.far[k] ?? 0) * how.scale * within(SPARKS.spread, grain(seed, i + 5)))
			this.spot.y -= SPARKS.falls * k * k * grain(seed, i + 3)
			this.dir.scale((SPARKS.long[k] ?? 0) * how.scale * within(SPARKS.uneven, grain(seed, i + 9)))
			const wide = (SPARKS.width[k] ?? 0) * larger(1, how.scale * 0.8)
			this.pen.choose(ink(MARK.line, DYE.ink), seed + i * 0.17, SPARKS.lift)
			this.pen.dart(this.spot, this.dir, wide * SPARKS.rim, SPARKS.tip)
			this.pen.choose(ink(MARK.line, i % 3 === 0 ? DYE.paper : DYE.amber), seed + i * 0.17, SPARKS.lift + 0.03)
			this.pen.dart(this.spot, this.dir, wide, SPARKS.tip)
		})
	}

	private hit(blow: Blow, frame: Picture) {
		if (blow.weight === 'heavy') this.crush(blow, frame)
		else this.score(blow, blow.weight, frame)
	}
	private crush(blow: Blow, frame: Picture) {
		this.pen.choose(ink(MARK.blade, HIT.heavy.core, HIT.heavy.lip), blow.seed, HIT.heavy.lift)
		this.pen.fade(HIT.dry[blow.k] ?? 1)
		blow.track.draw(this.pen, frame.calm ? HIT.heavy.calm : HIT.heavy.width * blow.scale)
	}
	private score(blow: Blow, weight: Exclude<Weight, 'heavy'>, frame: Picture) {
		this.spill(blow, weight)
		const dyes = HIT[sideOf(blow.source)]
		this.pen.choose(ink(MARK.blade, blow.k === 0 ? dyes.wet : dyes.dry, DYE.ink), blow.seed, HIT.lift)
		this.pen.fade(HIT.dry[blow.k] ?? 1)
		blow.track.draw(this.pen, HIT.width[weight] * (HIT.thin[blow.k] ?? 0) * blow.scale)
		if (blow.target === frame.slot) this.torn(blow, frame.calm ? TORN.calm : 1)
	}
	private spill(blow: Blow, weight: Exclude<Weight, 'heavy'>) {
		const side = sideOf(blow.source)
		const length = HIT.splash.length[weight] * blow.scale
		const wide = HIT.splash.wide[weight] * blow.scale
		const paint = ink(MARK.splash, DYE.ink, side === 'hero' ? DYE.wine : DYE.red)
		this.splash(blow, blow.angle, {length, paint, seed: blow.seed, share: (blow.k + 0.5) / blow.drawings, wide})
		if (side === 'foe') return
		this.splash(blow, blow.angle + HIT.splash2.turn, {
			length: length * HIT.splash2.length,
			paint: ink(MARK.splash, DYE.red, DYE.wine),
			seed: (blow.seed + 0.37) % 1,
			share: Number.increment(blow.k) / blow.drawings,
			wide: wide * HIT.splash2.wide
		})
	}
	private torn(blow: Blow, share: number) {
		if (blow.k >= TORN.width.length || !this.pen.room(34, 96)) return
		// On the glass: one rough wet stroke, deeper here than there.
		this.pen.choose(ink(MARK.brush, DYE.ink), blow.seed, -9)
		this.pen.fade(TORN.wear[blow.k] ?? 0)
		const deep = (TORN.width[blow.k] ?? 0) * share
		forRange(0, 17, i => {
			const t = (i - 8) / 8
			const angle = blow.angle + Math.PI + t * 0.8
			const x = Math.cos(angle)
			const y = Math.sin(angle)
			const m = 1 / larger(Math.abs(x), Math.abs(y))
			// A hand presses unevenly along its stroke.
			const h =
				deep *
				(0.85 + 0.3 * Math.sin(t * 5.3 + blow.seed * 40) + 0.16 * Math.sin(t * 11.7 + blow.seed * 90)) *
				(1 - (t * 0.87) ** 2)
			this.spot.put(x * m * 1.02, y * m * 1.02, 0)
			const j = this.pen.corner(this.spot, i * 0.15, -0.6, 0)
			this.spot.put(x * (m - h), y * (m - h * 0.7), 0)
			this.pen.corner(this.spot, i * 0.15, 1, 0)
			if (i > 0) this.pen.join(j)
		})
	}

	private parry(blow: Blow) {
		const k: number = blow.k
		if (k >= PARRY.thin.length) return
		const share = PARRY.thin[k] ?? 0
		this.slash(blow, blow.his, {
			bend: PARRY.foe.bend,
			core: DYE.red,
			length: PARRY.foe.long[k] ?? 0,
			seed: blow.seed + 0.4,
			wear: PARRY.foe.wear[k] ?? 0,
			width: PARRY.foe.width * share
		})
		this.slash(blow, blow.mine, {
			bend: PARRY.hero.bend,
			core: DYE.white,
			length: PARRY.hero.long[k] ?? 0,
			seed: blow.seed,
			wear: PARRY.hero.wear[k] ?? 0,
			width: PARRY.hero.width * share
		})
		// They are gone one drawing earlier.
		if (k === Number.decrement(PARRY.thin.length)) return
		const size = share * blow.scale
		for (const flick of PARRY.flicks) {
			this.pen.direction(blow.angle + flick.angle, this.dir)
			this.spot.sum(blow.at, this.dir, PARRY.flick.out + PARRY.flick.step * k)
			this.pen.choose(
				ink(MARK.piece, DYE.paper, DYE.ink),
				blow.seed + flick.angle,
				PARRY.flick.lift,
				PARRY.flick.outline
			)
			this.pen.dart(this.spot, this.dir.scale(flick.length * size), flick.width * size, PARRY.flick.tip)
		}
	}
	private block(blow: Blow) {
		if (blow.k >= BLOCK.thin.length) return
		this.slash(blow, blow.angle + Math.PI / 2, {
			bend: VALUES.impact.slash.bend,
			core: DYE.shade,
			length: BLOCK.length * blow.scale,
			seed: blow.seed,
			wear: BLOCK.wear[blow.k] ?? 0,
			width: BLOCK.width * blow.scale * (BLOCK.thin[blow.k] ?? 0)
		})
		this.sparks(blow, blow.angle + Math.PI, {count: BLOCK.sparks, opens: BLOCK.opens, scale: BLOCK.scale * blow.scale})
	}
	private last(blow: Blow) {
		this.slash(blow, blow.angle, {
			bend: VALUES.impact.slash.bend,
			core: blow.k === 0 ? DYE.paper : DYE.red,
			length: DIE.long[blow.k] ?? 0,
			seed: blow.seed,
			wear: DIE.wear[blow.k] ?? 0,
			width: DIE.width[blow.k] ?? 0
		})
		this.splash(blow, blow.angle, {
			length: DIE.splash.length,
			paint: ink(MARK.splash, DYE.ink, DYE.wine),
			seed: blow.seed + 0.2,
			share: (blow.k + 0.5) / blow.drawings,
			wide: DIE.splash.wide
		})
	}
	// Straight up from who plunges.
	private plunge(blow: Blow, frame: Picture) {
		pipe(
			standingAt(frame, blow.source),
			Option.flatMap(one => frame.pose(one.nth)),
			Option.map(pose => {
				bone(pose.pieces, 2, HIPS, this.spot)
				this.spot.y += FALLCUT.up
				forRange(0, 3, i => {
					const aside = Number.decrement(i) * FALLCUT.apart + (grain(blow.seed, i) - 0.5) * 0.08
					this.side.sum(this.spot, this.pen.right, aside)
					this.dir.put(0, (FALLCUT.long[blow.k] ?? 0) * within(FALLCUT.scatter, grain(blow.seed, i + 4)), 0)
					this.pen.choose(ink(MARK.line, DYE.paper), blow.seed + i * 0.2, FALLCUT.lift)
					this.pen.fade(FALLCUT.wear[blow.k] ?? 0)
					this.pen.dart(this.side, this.dir, FALLCUT.width, FALLCUT.tip)
				})
			})
		)
	}
}
