// What the plants and the water feel of who plays here: his soles and the point of his sword.
import {Option} from 'effect'

import type {Edges} from './edges.ts'
import type {FightEffect, Kit, Picture} from './effect.ts'
import {VALUES} from './values.ts'

import {soles} from '#render/cast.ts'
import {clamp, forRange} from '#rules/math.ts'
import type {Vec} from '#rules/vector.ts'

const BRUSH = VALUES.brush

const EMPTY = new Float32Array(48)

// The current pose and three earlier ones. Sample by elapsed time, not FPS.
// Each contact gives way to the next, then rebounds once behind the player.
export class Brush implements FightEffect {
	readonly words = new Float32Array(48)
	private readonly edges: Edges
	private readonly times = new Float64Array(4)
	private last = -Infinity
	private striking = false
	constructor(kit: Pick<Kit, 'edges'>) {
		this.edges = kit.edges
	}

	step(frame: Picture) {
		if (frame.environment.reset) this.clear()
		for (const one of frame.standing) {
			if (one.nth === 0) {
				Option.map(frame.pose(one.nth), pose => {
					if (frame.calm || one.body.hook.towed) this.clear()
					else this.touch(frame.wall, pose.pieces, this.edges.of(one.body).tip, one.body.fast)
				})
			}
		}
	}
	state() {
		return {brush: this.words}
	}

	clear() {
		this.words.set(EMPTY)
		this.last = -Infinity
		this.striking = false
	}

	touch(now: number, pieces: Float32Array, tip: Vec, fast: number) {
		// Keep the last active tip even if a short stroke fell between samples.
		if (now - this.last >= BRUSH.each || (this.striking && fast <= 0)) {
			this.words.copyWithin(12, 0, 36)
			this.times.copyWithin(1, 0, 3)
			this.last = now
		}
		this.striking = fast > 0
		this.words[11] = 0
		this.times[0] = now
		forRange(1, 4, i => {
			const age = now - (this.times[i] ?? -Infinity)
			const weight = clamp(1 - age / BRUSH.lasts) * Math.cos(BRUSH.swings * age)
			for (const offset of [3, 7, 11]) {
				const at = i * 12 + offset
				if (this.words[at] !== 0) this.words[at] = weight
			}
		})
		this.words.set(soles(pieces))
		if (this.striking) this.words.set([tip.x, tip.y, tip.z, 1], 8)
	}
}
