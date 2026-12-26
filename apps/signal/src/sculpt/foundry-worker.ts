// One of the crew: takes a handful of questions at a time until none is left.
import {workerData} from 'node:worker_threads'

import type {Shift} from './foundry-crew.ts'
import {Light} from './foundry-light.ts'

import {forRange} from '#rules/math.ts'

const HANDFUL = 64

function work() {
	// oxlint-disable-next-line typescript/no-unsafe-assignment -- Only the crew loads this file, and always with a shift.
	const shift: Shift = workerData
	const light = new Light(shift.scene)
	const own = {first: Atomics.add(shift.turn, 0, HANDFUL)}
	while (own.first < shift.count) {
		const end = own.first + HANDFUL > shift.count ? shift.count : own.first + HANDFUL
		forRange(own.first, end, index => {
			shift.answers.set(light[shift.job](shift.asked, index), index * shift.tells)
		})
		Atomics.add(shift.turn, 1, end - own.first)
		Atomics.notify(shift.turn, 1)
		own.first = Atomics.add(shift.turn, 0, HANDFUL)
	}
}

// oxlint-disable-next-line @deslop/lint/no-import-side-effects -- A worker starts by being loaded.
work()
