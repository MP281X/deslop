// The sheet that drops: its shadow is exactly the ground that is hit. It stands from the leap on and fills with ink until
// he lies; then the air goes out from under the hem. And the slip of paper a blade cuts beside him when he stands edge on.
import {Array, Number, Option, pipe} from 'effect'

import type {Picture} from './effects.ts'
import type {Embers} from './embers.ts'
import {DYE, MARK, grain, ink} from './pen.ts'
import type {Pen} from './pen.ts'

import type {Standing} from '#hands/subject.ts'
import type {WireEvent} from '#rules/frame.ts'
import type {Land} from '#rules/land.ts'
import {clamp, forRange, isFiniteNumber, larger, lerp, smaller} from '#rules/math.ts'
import {FLAT} from '#rules/swing.ts'
import {Vec} from '#rules/vector.ts'

// How wide a slip of paper is along its length.
const SLIP = [0.12, 0.5, 0.42, 0.06] as const
const LONG = Math.hypot(FLAT.before - FLAT.behind, FLAT.wide - FLAT.narrow)
const SLANT = (FLAT.wide - FLAT.narrow) / LONG
const SQUARE = (FLAT.before - FLAT.behind) / LONG
// Its four hems: from where to where, ahead of its middle and beside it, and which way is out.
const HEMS = [
	{from: [FLAT.before, -FLAT.narrow], out: [1, 0], to: [FLAT.before, FLAT.narrow]},
	{from: [FLAT.before, FLAT.narrow], out: [SLANT, SQUARE], to: [FLAT.behind, FLAT.wide]},
	{from: [FLAT.behind, FLAT.wide], out: [-1, 0], to: [FLAT.behind, -FLAT.wide]},
	{from: [FLAT.behind, -FLAT.wide], out: [SLANT, -SQUARE], to: [FLAT.before, -FLAT.narrow]}
] as const
const PUFFS = [DYE.ink, DYE.ink, DYE.paper, DYE.ink, DYE.wine] as const

type Lies = {readonly x: number; readonly y: number; readonly yaw: number; readonly z: number}
type Mark = Lies & {readonly at: Vec; readonly n: string; readonly seed: number; readonly wall: number}

function hemAt(nth: number, along: number) {
	const hem = HEMS[nth % 4] ?? HEMS[0]
	return {ahead: lerp(hem.from[0], hem.to[0], along), aside: lerp(hem.from[1], hem.to[1], along), out: hem.out}
}

export class Flop {
	private readonly embers: Embers
	private readonly land: Land
	private marks: readonly Mark[] = []
	private readonly pen: Pen
	private readonly spot = new Vec()
	private readonly way = new Vec()

	constructor(pen: Pen, land: Land, embers: Embers) {
		this.pen = pen
		this.land = land
		this.embers = embers
	}

	hear(event: WireEvent, frame: Picture) {
		if (event.n !== 'flop' && event.n !== 'through') return
		const slot = event.n === 'flop' ? event.source : event.target
		pipe(
			frame.standing,
			Array.findFirst(one => one.body.slot === slot),
			Option.map(one => {
				const mark: Mark = {
					at: new Vec(event.x, event.y, event.z),
					n: event.n,
					seed: event.tick % 89,
					wall: frame.wall,
					x: event.n === 'flop' ? event.x : one.at.x,
					y: one.at.y,
					yaw: event.n === 'flop' ? one.body.tear.lies : one.body.yaw,
					z: event.n === 'flop' ? event.z : one.at.z
				}
				this.marks = Array.append(this.marks, mark)
				if (event.n === 'flop' && !frame.calm) this.sparks(mark)
			})
		)
	}

	draw(frame: Picture) {
		for (const one of frame.standing) if (one.body.kind.glides && !one.body.dead) this.shadow(one)
		if (Array.isReadonlyArrayEmpty(this.marks)) return
		this.marks = Array.filter(this.marks, mark => frame.wall - mark.wall < 0.7)
		for (const mark of this.marks) {
			const t = frame.wall - mark.wall
			if (mark.n === 'through') this.slip(mark, t)
			else if (t < 0.5) this.burst(mark, t)
		}
	}

	// Metres ahead of its middle, beside it and over the ground.
	private lay(q: Lies, ahead: number, aside: number, up: number) {
		const x = q.x + Math.sin(q.yaw) * ahead + Math.cos(q.yaw) * aside
		const z = q.z + Math.cos(q.yaw) * ahead - Math.sin(q.yaw) * aside
		const ground = this.land.floor(x, z, q.y)
		return this.spot.put(x, (isFiniteNumber(ground) ? ground : q.y) + up, z)
	}

	private shadow(one: Standing) {
		const lands: number = one.body.act.def.soars.lands
		const t: number = one.body.act.t
		if (lands === Infinity || t >= lands || t < 0.05) return
		const fall: Vec = one.body.tear.fall
		const q = {x: fall.x, y: one.body.place.y, yaw: one.body.tear.lies, z: fall.z}
		const share = clamp((t - 0.1) / (lands - 0.1))
		// First a few blots, then the whole shade; the street stays visible in it, and he comes down over it.
		if (t < lands - 0.06) {
			this.pen.choose(ink(MARK.shade, DYE.ink), 0.37, 1, 0.03)
			this.pen.sheet(8, 0.78 * (1 - share) ** 1.2, (u, v) => {
				const ahead = lerp(FLAT.behind, FLAT.before, Number.increment(u) / 2)
				return this.lay(q, ahead, v * lerp(FLAT.wide, FLAT.narrow, Number.increment(u) / 2), 0.02)
			})
		}
		Array.forEach(HEMS, (hem, nth) => {
			this.pen.choose(ink(MARK.line, DYE.red), 0.4 + nth * 0.17, 1, 0.03)
			this.pen.strip(26, {flat: true}, 0.46 - 0.16 * share, (point, u, i) => {
				const inside = 0.016 + (i % 25 === 0 ? 0 : 0.1 * grain(nth + 3, i) ** 2)
				point.set(
					this.lay(
						q,
						lerp(hem.from[0], hem.to[0], u) - hem.out[0] * inside,
						lerp(hem.from[1], hem.to[1], u) - hem.out[1] * inside,
						0.035
					)
				)
				point.setTip(larger(0.016, smaller(0.04, this.pen.wide(1.1, point))))
			})
		})
	}

	private sparks(q: Mark) {
		forRange(0, 18, i => {
			const hem = hemAt(i, grain(q.seed, i))
			const speed = 0.7 + 1.3 * grain(Number.increment(q.seed), i)
			this.way.put(
				(Math.sin(q.yaw) * hem.out[0] + Math.cos(q.yaw) * hem.out[1]) * speed,
				0.9 + 1.2 * grain(q.seed + 2, i),
				(Math.cos(q.yaw) * hem.out[0] - Math.sin(q.yaw) * hem.out[1]) * speed
			)
			this.embers.fly(this.lay(q, hem.ahead, hem.aside, 0.08), this.way, q.wall, 0.5 + 0.5 * grain(q.seed + 3, i))
		})
	}

	private burst(q: Mark, t: number) {
		const go = 1 - (1 - smaller(1, t / 0.28)) ** 2
		const old = clamp((t - 0.1) / 0.4)
		forRange(0, 48, i => {
			const hem = hemAt(i, grain(q.seed, i))
			const far = 0.1 + (0.55 + 0.8 * grain(q.seed + 5, i)) * go
			const near = far * lerp(0.15, 0.75, old)
			const lifted = i % 3 === 0
			this.pen.choose(ink(lifted ? MARK.line : MARK.brush, PUFFS[i % 5] ?? DYE.ink), grain(q.seed, i), 1, 0.14)
			this.pen.strip(6, {flat: !lifted}, 0.1 + 0.75 * old, (point, u) => {
				const d = lerp(near, far, u)
				point.set(
					this.lay(q, hem.ahead + hem.out[0] * d, hem.aside + hem.out[1] * d, 0.03 + (lifted ? 0.12 * u * go : 0))
				)
				point.setTip((lifted ? 0.009 : 0.02) * Math.sin(Math.PI * lerp(0.1, 1, u)) * (1 - 0.6 * old) + 0.002, 0.1 * u)
			})
		})
	}

	private slip(q: Mark, t: number) {
		if (t < 0.12) {
			this.pen.choose(ink(MARK.line, DYE.white), 0.3, 1, 0.5)
			this.pen.strip(8, {flat: false}, 0, (point, u) => {
				point.put(lerp(q.x, q.at.x, 0.3), q.y + lerp(0.1, 2.35, u), lerp(q.z, q.at.z, 0.3))
				point.setTip((t < 0.05 ? 0.035 : 0.014) * Math.sin(Math.PI * lerp(0.06, 0.94, u)) + 0.001)
			})
		}
		forRange(0, 9, i => {
			const angle = 2 * Math.PI * grain(q.seed, i)
			const out = (0.5 + 1.3 * grain(Number.increment(q.seed), i)) * t * (1 - 0.5 * t)
			const long = 0.045 + 0.06 * grain(q.seed + 3, i)
			const turns = t * (9 + 8 * grain(q.seed + 4, i)) + angle
			const c = Math.cos(angle)
			const s = Math.sin(angle)
			const y = larger(q.y + 0.03, q.at.y + (0.4 + 1.2 * grain(q.seed + 2, i)) * t - 3.2 * t * t)
			this.pen.choose(ink(MARK.piece, DYE.paper, i % 3 === 0 ? DYE.wine : DYE.paper), grain(q.seed + 5, i), 0.9, 0.1)
			this.pen.strip(4, {flat: false}, clamp((t - 0.45) / 0.25) * 0.9, (point, u, nth) => {
				const by = long * 2 * (u - 0.5)
				point.put(
					q.at.x + c * (out + by * Math.cos(turns)),
					larger(q.y + 0.02, y + by * Math.sin(turns)),
					q.at.z + s * (out + by * Math.cos(turns))
				)
				point.setTip(long * (SLIP[nth] ?? 0))
			})
		})
	}
}
