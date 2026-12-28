// Paper bends, it does not flow: the upper rows go with the chest, the lower ones with the hips, each held a little more
// loosely, and all of them more loosely when he has no balance left. The wind draws it out.
import {Array, Number} from 'effect'

import {Sheet} from './sheet.ts'
import type {Air, Cut} from './sheet.ts'

import type {Body} from '#rules/body.ts'
import {exactCos, exactExp, exactSin} from '#rules/exact.ts'
import {f32, forRange, larger, lerp, smooth} from '#rules/math.ts'
import type {Motion} from '#rules/motion.ts'
import type {Rig} from '#rules/skeleton.ts'
import {FLAT} from '#rules/swing.ts'
import {Vec} from '#rules/vector.ts'

// How firmly each row is held, and how much wider than long the wind draws it.
const TAUT = [0, 60, 60, 26, 11, 6, 3.6] as const
const WIDER = [1.25, 0.7, 0.4, 0.3, 0.2, 0.1, 0] as const

export class Paper extends Sheet {
	private readonly body: Body
	// The ground under every point as it lies, a quarter of them asked anew each time.
	private readonly lows: Float32Array
	private readonly place = new Vec()
	private quarter = 0
	private spread = 1
	private readonly farFlat: Float32Array
	private readonly lengthsFlat: Float32Array

	constructor(cut: Cut, body: Body) {
		super(cut)
		this.body = body
		this.lows = Float32Array.from(Array.replicate(-Infinity, cut.cols * cut.rows))
		this.farFlat = Float32Array.from(this.far)
		this.lengthsFlat = Float32Array.from(this.lengths)
		// The lower rows hang from the hips.
		const down = body.rig.build.waist + body.rig.build.chest
		forRange(3 * cut.cols, cut.cols * cut.rows, i => {
			this.rest[Number.increment(i * 3)] = f32(this.rest, Number.increment(i * 3)) + down
			this.rest[i * 3 + 2] = f32(this.rest, i * 3 + 2) - 0.012 * body.k
		})
	}

	private width(row: number) {
		return this.body.tear.spread + (WIDER[row] ?? 0) * (Number.decrement(this.body.tear.spread) / 0.6)
	}

	protected override aim(rig: Rig) {
		const spread: number = this.body.tear.spread
		if (spread !== this.spread) this.draw(spread)
		forRange(0, this.far.length, i => {
			const row = Math.floor(i / this.cut.cols)
			const bone = row > 2 ? rig.pelvis : rig.chest
			const up = row > 2 ? 0 : Number.decrement(spread) * 0.28
			bone.point(
				this.place,
				f32(this.rest, i * 3) * this.width(row),
				f32(this.rest, Number.increment(i * 3)) * spread + up,
				f32(this.rest, i * 3 + 2)
			)
			this.goal[i * 3] = this.place.x
			this.goal[Number.increment(i * 3)] = this.place.y
			this.goal[i * 3 + 2] = this.place.z
		})
	}

	// Every link as long as the wind has it.
	private draw(spread: number) {
		this.spread = spread
		forRange(0, this.far.length, i => {
			this.far[i] = f32(this.farFlat, i) * spread
		})
		forRange(0, this.lengths.length, l => {
			const row = Math.floor((this.from[l] ?? 0) / 3 / this.cut.cols)
			const wide = row === Math.floor((this.to[l] ?? 0) / 3 / this.cut.cols) ? this.width(row) : spread
			this.lengths[l] = f32(this.lengthsFlat, l) * wide * wide
		})
	}

	protected override drift(air: Air) {
		super.drift(air)
		if (air.slack > 0) return
		const limp = 1 - 0.7 * this.body.tired
		forRange(this.cut.cols * 3, this.points.length, j => {
			const row = Math.floor(j / 3 / this.cut.cols)
			const by =
				(f32(this.goal, j) - f32(this.points, j)) * (1 - exactExp(-(TAUT[row] ?? 0) * (row < 3 ? 1 : limp) * air.dt))
			this.points[j] = f32(this.points, j) + by
			this.old[j] = f32(this.old, j) + by * 0.6
		})
	}

	override step(...[rig, capsules, air]: Parameters<Sheet['step']>) {
		super.step(rig, capsules, air)
		const falls = this.body.act.def.soars.over < Infinity
		if (falls) this.flatten(rig)
		if (falls || this.body.dead) this.settle()
		else this.lows.set(Array.replicate(-Infinity, this.lows.length))
	}

	private haul(j: number, by: number) {
		this.points[j] = f32(this.points, j) + by
		this.old[j] = f32(this.old, j) + by
	}

	// The wind draws the hem taut as it hits: it lies where the blow is, which knows nothing of cloth.
	private flatten(rig: Rig) {
		const soars: Motion['soars'] = this.body.act.def.soars
		const share =
			smooth(this.body.act.t, soars.over, soars.lands) * (1 - smooth(this.body.act.t, soars.up, soars.up + 0.18))
		if (share === 0) return
		const s = exactSin(this.body.tear.lies)
		const c = exactCos(this.body.tear.lies)
		const fall = this.body.tear.fall
		forRange(0, this.far.length, i => {
			const row = Math.floor(i / this.cut.cols)
			const col = i % this.cut.cols
			const back = row / Number.decrement(this.cut.rows)
			const along = lerp(FLAT.before, FLAT.behind, back)
			const aside = Number.decrement((2 * col) / Number.decrement(this.cut.cols)) * lerp(FLAT.narrow, FLAT.wide, back)
			this.place.put(fall.x + aside * c + along * s, 0, fall.z + along * c - aside * s)
			const low = rig.low(this.place) + 0.045 + 0.02 * exactSin(col * 2.4 + row * 0.4)
			this.haul(i * 3, share * (this.place.x - f32(this.points, i * 3)))
			this.haul(Number.increment(i * 3), share * (low - f32(this.points, Number.increment(i * 3))))
			this.haul(i * 3 + 2, share * (this.place.z - f32(this.points, i * 3 + 2)))
		})
	}

	// Lying, each of its points is on what is under it, steps too. What it has come to lie on it stays on.
	private settle() {
		const falls = !this.body.dead && this.body.act.t < this.body.act.def.soars.lands
		this.quarter = Number.increment(this.quarter) % 4
		forRange(0, this.lows.length, i => {
			if (i % 4 === this.quarter) {
				const low = this.under(f32(this.points, i * 3), f32(this.points, i * 3 + 2))
				this.lows[i] = falls ? low : larger(f32(this.lows, i), low)
			}
			this.points[Number.increment(i * 3)] = larger(f32(this.points, Number.increment(i * 3)), f32(this.lows, i))
		})
	}

	private under(x: number, z: number) {
		const y: number = this.body.place.y
		const floor = this.body.ground.height(x, z, y + 0.8)
		return Math.abs(floor - y) < 1.6 ? floor + 0.02 : -Infinity
	}
}
