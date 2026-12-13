import {assert, it} from '@effect/vitest'

import {Array, DateTime, Effect, Function, HashMap, Option, Stream, pipe} from 'effect'

import {AppHistoryFrame} from './contract.ts'
import type {ProcessTracks} from './contract.ts'
import {appHistoryFrames, historyFrames, processTrackUsage, roundedPercent} from './shared.ts'

import {Process, ProcessId, ProcessLabel} from '#inventory/contract.ts'
import {DeployError} from '#machine/contract.ts'

it('counts flat role totals from the original rows, not their subtrees', () => {
	const tracks = processTrackUsage([
		Process.make({
			cpu: Option.some(3),
			label: ProcessLabel.make({detail: '', name: 'A'}),
			memory: 3,
			name: 'A',
			parent: ProcessId.make(0),
			pid: ProcessId.make(1)
		}),
		Process.make({
			cpu: Option.some(2),
			label: ProcessLabel.make({detail: '', name: 'B'}),
			memory: 2,
			name: 'B',
			parent: ProcessId.make(1),
			pid: ProcessId.make(2)
		}),
		Process.make({
			cpu: Option.none(),
			label: ProcessLabel.make({detail: '', name: 'A'}),
			memory: 1,
			name: 'A',
			parent: ProcessId.make(2),
			pid: ProcessId.make(3)
		})
	])
	assert.deepStrictEqual(
		Array.map(tracks, track => [track.label.name, track.memory, track.cpu]),
		[
			['A', 4, Option.none()],
			['B', 2, Option.some(2)]
		]
	)
	assert.strictEqual(roundedPercent(0.014), 0.014)
})

it.effect(
	'keeps independent subscribers consecutive and rejects a missed delta before rebuilding',
	Effect.fnUntraced(function* () {
		const status = {
			processError: Option.none(),
			restartError: Option.none(),
			restartPending: false,
			restarts: [],
			time: DateTime.makeUnsafe(0)
		}
		const snapshot = {rows: HashMap.empty<number, ProcessTracks>(), status}
		assert.deepStrictEqual(
			yield* Stream.runCollect(historyFrames(Stream.make(snapshot, snapshot), Function.constTrue)),
			[{remove: [], revision: 0, status, upsert: []}]
		)
		const gap = yield* pipe(
			Stream.succeed(AppHistoryFrame.make({remove: [], revision: 2, status, upsert: []})),
			appHistoryFrames,
			Stream.runHead,
			Effect.flip
		)
		assert.instanceOf(gap, DeployError)
	})
)
