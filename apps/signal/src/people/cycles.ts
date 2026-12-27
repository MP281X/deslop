// The rounds of the workers, posed once before the first picture and only read afterwards.
import {Number} from 'effect'

import {poseWorker} from './gait.ts'
import type {Gait} from './gait.ts'
import {ROW} from './skeleton.ts'
import {fraction} from './vectors.ts'

import {forRange, lerp} from '#rules/math.ts'

// Poses per round.
const SIZES: Readonly<Record<Gait, number>> = {braced: 48, flee: 54, idle: 48, push: 48, smith: 89, startled: 48}

export class Cycle {
	private readonly size: number
	private readonly values: Float32Array

	constructor(gait: Gait, options: {readonly isTending: boolean}) {
		this.size = SIZES[gait]
		this.values = new Float32Array(Number.increment(this.size) * ROW)
		forRange(0, this.size, index => {
			this.values.set(poseWorker(gait, index / this.size, options).rows, index * ROW)
		})
		this.values.copyWithin(this.size * ROW, 0, ROW)
	}

	// Writes the pose at a share of the round into `rows`.
	read(share: number, rows: Float32Array) {
		const into = rows
		const at = fraction(share) * this.size
		const index = Number.min(Math.floor(at), Number.decrement(this.size))
		const from = index * ROW
		forRange(0, ROW, i => {
			into[i] = lerp(this.values[from + i] ?? 0, this.values[from + ROW + i] ?? 0, at - index)
		})
	}
}
