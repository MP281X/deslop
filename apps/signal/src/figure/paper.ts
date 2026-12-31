// Paper bends, it does not flow: the upper rows go with the chest, the lower ones with the hips, each held a little more
// loosely, and all of them more loosely when he has no balance left. The wind draws it out.
import {Number} from 'effect'

import {Sheet} from './sheet.ts'
import type {Air, Cut} from './sheet.ts'

import type {Body} from '#rules/body.ts'
import {f32, forRange, larger, lerp, smooth} from '#rules/math.ts'
import type {Motion} from '#rules/motion.ts'
import type {Rig} from '#rules/skeleton.ts'
import {FLAT} from '#rules/swing.ts'
import {Vec} from '#rules/vector.ts'

// How firmly each row is held, and how much wider than long the wind draws it.
const TAUT = [0, 60, 60, 26, 11, 6, 3.6] as const
const WIDER = [1.25, 0.7, 0.4, 0.3, 0.2, 0.1, 0] as const

// Nothing is under any point yet.
function bottomless(count: number) {
	return Float32Array.from({length: count}, () => -Infinity)
}

export class Paper extends Sheet {
	private readonly body: Body
	// The ground under every point as it lies, a quarter of them asked anew each time.
	private lows: Float32Array
	private readonly place = new Vec()
	private quarter = 0
	private settled = false
	private spread = 1
	private readonly farFlat: Float32Array
	private readonly lengthsFlat: Float32Array
	private readonly rowOf: Uint8Array
	private readonly alongOf: Float32Array
	private readonly asideOf: Float32Array
	private readonly waveOf: Float32Array
	private readonly linkRow: Uint8Array
	private readonly linkSameRow: Uint8Array
	private readonly rowPull = new Float32Array(TAUT.length)

	constructor(cut: Cut, body: Body) {
		super(cut)
		this.body = body
		this.lows = bottomless(this.count)
		this.farFlat = Float32Array.from(this.maxFar)
		this.lengthsFlat = this.lengths
		this.lengths = Float32Array.from(this.lengthsFlat)
		this.rowOf = new Uint8Array(this.count)
		this.alongOf = new Float32Array(this.count)
		this.asideOf = new Float32Array(this.count)
		this.waveOf = new Float32Array(this.count)
		const lastRow = Number.decrement(cut.rows)
		const lastCol = Number.decrement(cut.cols)
		forRange(0, this.count, i => {
			const row = Math.floor(i / cut.cols)
			const col = i % cut.cols
			this.rowOf[i] = row
			const back = row / lastRow
			this.alongOf[i] = lerp(FLAT.before, FLAT.behind, back)
			this.asideOf[i] = Number.decrement((2 * col) / lastCol) * lerp(FLAT.narrow, FLAT.wide, back)
			this.waveOf[i] = 0.045 + 0.02 * Math.sin(col * 2.4 + row * 0.4)
		})
		this.linkRow = new Uint8Array(this.lengths.length)
		this.linkSameRow = new Uint8Array(this.lengths.length)
		forRange(0, this.lengths.length, l => {
			const row = Math.floor((this.from[l] ?? 0) / 3 / cut.cols)
			this.linkRow[l] = row
			this.linkSameRow[l] = row === Math.floor((this.to[l] ?? 0) / 3 / cut.cols) ? 1 : 0
		})
		// The lower rows hang from the hips.
		const down = body.rig.build.waist + body.rig.build.chest
		forRange(3 * cut.cols, this.count, i => {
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
		const upperUp = Number.decrement(spread) * 0.28
		forRange(0, this.count, i => {
			const row = this.rowOf[i] ?? 0
			const j = i * 3
			;(row > 2 ? rig.pelvis : rig.chest).point(
				this.place,
				f32(this.rest, j) * this.width(row),
				f32(this.rest, Number.increment(j)) * spread + (row > 2 ? 0 : upperUp),
				f32(this.rest, j + 2)
			)
			this.goal[j] = this.place.x
			this.goal[Number.increment(j)] = this.place.y
			this.goal[j + 2] = this.place.z
		})
	}

	// Every link as long as the wind has it.
	private draw(spread: number) {
		this.spread = spread
		forRange(0, this.count, i => {
			this.maxFar[i] = f32(this.farFlat, i) * spread
		})
		forRange(0, this.lengths.length, l => {
			const wide = this.linkSameRow[l] === 1 ? this.width(this.linkRow[l] ?? 0) : spread
			this.lengths[l] = f32(this.lengthsFlat, l) * wide * wide
		})
	}

	protected override drift(air: Air) {
		super.drift(air)
		if (air.slack > 0) return
		const limp = 1 - 0.7 * this.body.tired
		forRange(0, TAUT.length, row => {
			this.rowPull[row] = 1 - Math.exp(-(TAUT[row] ?? 0) * (row < 3 ? 1 : limp) * air.dt)
		})
		forRange(this.cut.cols * 3, this.points.length, j => {
			const by = (f32(this.goal, j) - f32(this.points, j)) * f32(this.rowPull, this.rowOf[Math.floor(j / 3)] ?? 0)
			this.points[j] = f32(this.points, j) + by
			this.old[j] = f32(this.old, j) + by * 0.6
		})
	}

	override step(...[rig, capsules, air]: Parameters<Sheet['step']>) {
		super.step(rig, capsules, air)
		const falls = this.body.act.def.soars.over < Infinity
		if (falls) this.flatten(rig)
		if (falls || this.body.dead) this.settle(rig)
		else if (this.settled) this.lows = bottomless(this.count)
		this.settled = falls || this.body.dead
	}

	// The wind draws the hem taut as it hits: it lies where the blow is, which knows nothing of cloth.
	private flatten(rig: Rig) {
		const soars: Motion['soars'] = this.body.act.def.soars
		const share =
			smooth(this.body.act.t, soars.over, soars.lands) * (1 - smooth(this.body.act.t, soars.up, soars.up + 0.18))
		if (share === 0) return
		const s = Math.sin(this.body.tear.lies)
		const c = Math.cos(this.body.tear.lies)
		forRange(0, this.count, i => {
			const along = f32(this.alongOf, i)
			const aside = f32(this.asideOf, i)
			this.place.put(this.body.tear.fall.x + aside * c + along * s, 0, this.body.tear.fall.z + along * c - aside * s)
			const low = rig.low(this.place) + f32(this.waveOf, i)
			const j = i * 3
			this.haul(
				j,
				share * (this.place.x - f32(this.points, j)),
				share * (low - f32(this.points, Number.increment(j))),
				share * (this.place.z - f32(this.points, j + 2))
			)
		})
	}

	// Lying, each of its points is on what is under it, steps too. What it has come to lie on it stays on.
	private settle(rig: Rig) {
		const falls = !this.body.dead && this.body.act.t < this.body.act.def.soars.lands
		this.quarter = Number.increment(this.quarter) % 4
		const margin = 0.02 / rig.normal.y
		forRange(0, this.count, i => {
			const j = i * 3
			const x = f32(this.points, j)
			const z = f32(this.points, j + 2)
			if (this.body.dead || i % 4 === this.quarter) {
				const low = larger(this.under(x, z, margin), rig.low(this.place.put(x, 0, z)) + margin)
				this.lows[i] = falls ? low : larger(f32(this.lows, i), low)
			}
			this.points[Number.increment(j)] = larger(f32(this.points, Number.increment(j)), f32(this.lows, i))
		})
	}

	private under(x: number, z: number, margin: number) {
		const floor = this.body.ground.beneath(x, z)
		return Math.abs(floor - this.body.place.y) < 3 ? floor + margin : -Infinity
	}
}
