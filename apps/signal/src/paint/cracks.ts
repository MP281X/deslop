// What the Doorman's door does to the ground when it lands flat: cracks that run out from its rim, stones that fly and
// lie, and dust along the ground. The broken paving itself is a drawn body.
import {Array, Number} from 'effect'

import type {Picture} from './effects.ts'
import {DYE, MARK, grain, ink} from './pen.ts'
import type {Pen} from './pen.ts'

import type {WireEvent} from '#rules/frame.ts'
import type {Land} from '#rules/land.ts'
import {clamp, forRange, isFiniteNumber, larger, lerp, smaller} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

// Half the broken ground, along the door and across it, in metres.
const HALF = {long: 1.4, wide: 1} as const
const STONE = [0.35, 0.8, 0.7, 0.3] as const
const DUST = [DYE.paper, DYE.ink, DYE.paper, DYE.wine] as const

type Break = {
	readonly at: Vec
	readonly seed: number
	till: number
	readonly wall: number
	readonly x: number
	readonly z: number
}

// Once round the rim: where, and which way is out.
function rim(share: number) {
	const c = Math.cos(share * 2 * Math.PI)
	const s = Math.sin(share * 2 * Math.PI)
	const far = 1 / larger(Math.abs(c), Math.abs(s))
	const long = Math.hypot(c / HALF.long, s / HALF.wide)
	return {
		ahead: c * far * HALF.long,
		aside: s * far * HALF.wide,
		outAhead: c / HALF.long / long,
		outAside: s / HALF.wide / long
	}
}

export class Cracks {
	private breaks: readonly Break[] = []
	private readonly land: Land
	private readonly pen: Pen
	private readonly spot = new Vec()

	constructor(pen: Pen, land: Land) {
		this.pen = pen
		this.land = land
	}

	hear(event: WireEvent, frame: Picture) {
		if (event.n !== 'crack') return
		const far = Math.hypot(event.dx, event.dz)
		// The ground breaks in one place at a time.
		for (const one of this.breaks) one.till = smaller(one.till, frame.wall - one.wall + 0.5)
		this.breaks = Array.append(this.breaks, {
			at: new Vec(event.x, event.y, event.z),
			seed: event.tick % 89,
			till: 9.7,
			wall: frame.wall,
			x: event.dx / far,
			z: event.dz / far
		})
	}

	draw(frame: Picture) {
		if (Array.isReadonlyArrayEmpty(this.breaks)) return
		this.breaks = Array.filter(this.breaks, one => frame.wall - one.wall < one.till)
		for (const one of this.breaks) {
			const t = frame.wall - one.wall
			const old = clamp(Number.increment(t - one.till))
			forRange(0, 13, i => {
				this.crack(one, i, {branch: false, old, t})
				if (i % 2 === 0) this.crack(one, i, {branch: true, old, t})
			})
			forRange(0, 16, i => this.stone(one, i, {old, t}))
			if (t < 0.6 && !frame.calm) forRange(0, 44, i => this.dust(one, i, t))
		}
	}

	// Metres along the door, beside it and over the ground.
	private lay(one: Break, ahead: number, aside: number, up = 0) {
		const x = one.at.x + one.x * ahead + one.z * aside
		const z = one.at.z + one.z * ahead - one.x * aside
		const ground = this.land.floor(x, z, one.at.y)
		return this.spot.put(x, (isFiniteNumber(ground) ? ground : one.at.y) + up, z)
	}

	// Out in a tenth of a second, with two or three knees, and every other one with a branch.
	private crack(one: Break, i: number, now: {readonly branch: boolean; readonly old: number; readonly t: number}) {
		const from = rim((i + 0.7 * grain(one.seed, i)) / 13)
		const all = 0.45 + 0.95 * grain(Number.increment(one.seed), i)
		const go = smaller(1, now.t / 0.1)
		const turns = grain(one.seed + 9, i) < 0.5 ? -0.8 : 0.8
		const lean = now.branch ? turns : 0
		this.pen.choose(ink(MARK.line, DYE.ink), grain(one.seed + (now.branch ? 1 : 0), i), 1, 0.03)
		this.pen.strip(7, {flat: true}, now.old, (point, share, nth) => {
			const u = share * go
			const far = -0.3 + (0.2 + all) * (now.branch ? 0.45 + 0.4 * u : u)
			const off = (nth === 0 ? 0 : (grain(one.seed + 2, i * 7 + nth) - 0.5) * 0.16) + lean * all * 0.4 * u
			point.set(
				this.lay(
					one,
					from.ahead + from.outAhead * far - from.outAside * off,
					from.aside + from.outAside * far + from.outAhead * off,
					0.02
				)
			)
			const wide = (now.branch ? 0.012 : 0.021) * (1 - 0.9 * share) * (nth === 0 ? 0.3 : 1)
			point.setTip(larger(wide, this.pen.wide(0.7, point)))
		})
	}

	// Up, over, down, and there it lies.
	private stone(one: Break, i: number, now: {readonly old: number; readonly t: number}) {
		const from = rim((i + grain(one.seed + 3, i)) / 16)
		const up = 1.6 + 2.6 * grain(one.seed + 5, i)
		const t = smaller(now.t, up / 4.9)
		const far = (0.8 + 2 * grain(one.seed + 4, i)) * t
		const at = this.lay(one, from.ahead + from.outAhead * far, from.aside + from.outAside * far)
		const ground = at.y + 0.015
		const y = at.y + 0.03 + larger(0, up * t - 4.9 * t * t)
		const long = 0.03 + 0.07 * grain(one.seed + 6, i)
		const turns = t * (7 + 9 * grain(one.seed + 7, i)) + i
		this.pen.choose(ink(MARK.piece, i % 4 === 0 ? DYE.ink : DYE.paper, DYE.ink), grain(one.seed + 8, i), 1.2, 0.05)
		this.pen.strip(4, {flat: false}, now.old, (point, share, nth) => {
			const by = long * Number.decrement(2 * share)
			point.put(
				at.x + Math.cos(turns) * by * Math.cos(i),
				larger(ground, y + Math.sin(turns) * by),
				at.z + Math.cos(turns) * by * Math.sin(i)
			)
			point.setTip(long * (STONE[nth] ?? 0))
		})
	}

	// Short dry pulls low over the ground, away from the door.
	private dust(one: Break, i: number, t: number) {
		const go = 1 - (1 - smaller(1, t / 0.35)) ** 2
		const gone = clamp((t - 0.08) / 0.5)
		const from = rim((i + grain(one.seed + 10, i)) / 44)
		const far = 0.15 + (0.5 + 0.9 * grain(one.seed + 11, i)) * go
		const near = far * lerp(0.2, 0.8, gone)
		const rise = (0.05 + 0.32 * grain(one.seed + 12, i)) * go
		this.pen.choose(ink(MARK.brush, DUST[i % 4] ?? DYE.ink), grain(one.seed + 13, i), 1, 0.1)
		this.pen.strip(6, {flat: false}, 0.15 + 0.75 * gone, (point, u) => {
			const out = lerp(near, far, u)
			point.set(this.lay(one, from.ahead + from.outAhead * out, from.aside + from.outAside * out, 0.04 + rise * u * u))
			point.setTip(0.03 * Math.sin(Math.PI * lerp(0.1, 1, u)) * (1 - 0.5 * gone) + 0.002, 0.15 * u)
		})
	}
}
