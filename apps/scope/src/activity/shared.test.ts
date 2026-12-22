import {assert, it} from '@effect/vitest'

import {Duration, Option} from 'effect'

import {AppName} from '@deslop/runtime/shared/activity'

import {HeatSlot, History} from './contract.ts'
import {heatOf} from './shared.ts'

const FIRST = 29_000_000

function appSlot(name: string, slot: {readonly failures?: number; readonly ms: number; readonly slow?: boolean}) {
	return {
		name: AppName.make(name),
		slots: [
			HeatSlot.make({
				at: FIRST + 8,
				durationMs: Duration.millis(slot.ms),
				failures: slot.failures ?? 0,
				runs: 2,
				slow: slot.slow ?? false
			})
		]
	}
}

it('shows only the chosen app and flags its slow slots', () => {
	const history = History.make({
		apps: [appSlot('stash', {ms: 2000, slow: true}), appSlot('trips', {ms: 3000})],
		first: FIRST,
		slot: 60_000
	})
	assert.deepStrictEqual(heatOf(history, Option.some(AppName.make('stash'))).bars, [
		{at: 8, height: 1, ms: 2000, tone: 'warning'}
	])
	assert.deepStrictEqual(heatOf(history, Option.some(AppName.make('quiet'))).bars, [])
})

it('lights a slot for one app’s fast failure while keeping the slower app’s p95', () => {
	const history = History.make({
		apps: [appSlot('stash', {ms: 700}), appSlot('trips', {failures: 1, ms: 20})],
		first: FIRST,
		slot: 60_000
	})
	const heat = heatOf(history)
	assert.deepStrictEqual(heat.bars, [{at: 8, height: 1, ms: 700, tone: 'error'}])
	assert.match(heat.label, /1\/4 failed$/u)
})
