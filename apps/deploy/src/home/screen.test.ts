import {assert, it} from '@effect/vitest'

import {DateTime, Option} from 'effect'

import {boundary, processPeaks} from './screen.ts'

import {ProcessLabel} from '#inventory/contract.ts'
import {boardOf} from '#machine/screen.ts'
import {ProcessHistory, ProcessUsage} from '#metrics/contract.ts'

function sample(ms: number, cpu: number) {
	return ProcessUsage.make({cpu: Option.some(cpu), memory: 100 - cpu, time: DateTime.makeUnsafe(ms)})
}

it('retains a transient peak and gaps, clipping both ends to the board', () => {
	const time = DateTime.makeUnsafe(3_600_000 + 30_000)
	const board = boardOf(
		{disks: [], error: Option.none(), latestCpu: Option.none(), load: [], samples: [], stale: false, time},
		'hour'
	)
	const points = processPeaks(
		board,
		ProcessHistory.make({
			key: 'worker',
			label: ProcessLabel.make({detail: '', name: 'worker'}),
			samples: [sample(30_000, 98), sample(35_000, 12), sample(60_000, 86), sample(3_630_000, 6), sample(3_630_001, 80)]
		})
	)
	assert.deepEqual(points.cpu[0], Option.some(86))
	assert.deepEqual(points.memory[0], Option.some(88))
	assert.deepEqual(points.cpu[1], Option.none())
	assert.deepEqual(points.cpu[59], Option.some(6))
})

it('never stacks a workload beyond a measured machine total or across a missing reading', () => {
	assert.deepEqual(boundary([Option.some(10), Option.none()], [Option.some(8)], [Option.some(9), Option.some(5)]), [
		Option.some(10),
		Option.none()
	])
})
