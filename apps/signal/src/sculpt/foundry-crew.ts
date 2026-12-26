// Every core of the machine works out light at once, while the script that asked waits.
import {availableParallelism} from 'node:os'
import {Worker} from 'node:worker_threads'

import {Schema} from 'effect'

import type {Scene} from './foundry-light.ts'

import {forRange} from '#rules/math.ts'

// How many numbers each question takes, and how many its answer has.
const JOBS = {
	free: {asks: 7, tells: 1},
	gap: {asks: 3, tells: 1},
	net: {asks: 7, tells: 5},
	seen: {asks: 9, tells: 1},
	spot: {asks: 6, tells: 5}
} as const satisfies Record<typeof Job.Type, {readonly asks: number; readonly tells: number}>

export const Job = Schema.Literals(['free', 'gap', 'net', 'seen', 'spot'])

export type Shift = {
	readonly answers: Float32Array
	readonly asked: Float32Array
	readonly count: number
	readonly job: typeof Job.Type
	readonly scene: Scene
	readonly tells: number
	// The next question nobody took, and how many are answered.
	readonly turn: Int32Array
}

export type Ask = (job: typeof Job.Type, questions: Float32Array) => Float32Array

export function askAll(scene: Scene): Ask {
	return (job, questions) => {
		const found = JOBS[job]
		const count = questions.length / found.asks
		const asked = new Float32Array(new SharedArrayBuffer(questions.byteLength))
		asked.set(questions)
		const answers = new Float32Array(new SharedArrayBuffer(count * found.tells * 4))
		const turn = new Int32Array(new SharedArrayBuffer(8))
		const shift = {answers, asked, count, job, scene, tells: found.tells, turn} satisfies Shift
		forRange(0, availableParallelism(), () => {
			// oxlint-disable-next-line unicorn/relative-url-style -- The search for unused files knows a worker only by its './'.
			new Worker(new URL('./foundry-worker.ts', import.meta.url), {workerData: shift}).unref()
		})
		while (Atomics.load(turn, 1) < count) Atomics.wait(turn, 1, Atomics.load(turn, 1))
		return answers
	}
}
