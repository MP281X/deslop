import {assert, it} from '@effect/vitest'

import {Array, Cause, DateTime, Duration, Effect, Option, Schema, String, Struct} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {PaneRead, READY} from '@deslop/components/panes'
import {AuthError, AuthReason} from '@deslop/runtime/shared/auth'

import {SavedScope, keptNotice, paneRead} from './reads.ts'

import {Incident, Incidents} from '#activity/contract.ts'
import {MetricDetail, MetricLabel, MetricLabelValue, MetricList} from '#metrics/contract.ts'
import {AppName, OperationTrace, TraceId} from '#telemetry/contract.ts'

const app = AppName.make('stash')
const start = DateTime.makeUnsafe('2026-12-14T12:00:00Z')

// Even rows failed; each row starts a minute after the one before.
const traces = Array.makeBy(8, index =>
	OperationTrace.make({
		duration: Duration.millis(8 - index),
		failure: index % 2 === 0 ? Option.some({error: Option.some('token=secret'), span: 'SELECT'}) : Option.none(),
		id: TraceId.make(String.padStart(index.toString(16), 32, '0')),
		label: Option.some('note title'),
		start: DateTime.add(start, {minutes: index})
	})
)

const incident = Incident.make({
	app,
	end: start,
	error: Option.some('token=secret'),
	name: 'Notes.read',
	runtime: 'server',
	span: Option.some('SELECT'),
	start,
	trace: TraceId.make(String.padStart('f', 32, '0'))
})

const overview = {
	apps: [
		{
			name: app,
			operations: [
				{
					count: 8,
					failures: 8,
					name: 'ListNotes',
					p50Ms: Duration.zero,
					p95Ms: Duration.zero,
					runtime: 'server' as const,
					state: 'failing' as const,
					traces,
					usualMs: Option.none()
				}
			]
		}
	]
}

const metrics = MetricList.make({metrics: []})
const metric = MetricDetail.make({
	app,
	count: 0,
	first: 0,
	kind: 'counter',
	labels: Array.makeBy(12, key =>
		MetricLabel.make({
			key: `key${key}`,
			values: Array.makeBy(30, value =>
				MetricLabelValue.make({count: 1, failing: false, figure: Option.none(), value: `${value}`})
			)
		})
	),
	latest: Option.none(),
	max: Option.none(),
	min: Option.none(),
	monotonic: true,
	name: 'rpc.requests',
	p50: Option.none(),
	p95: Option.none(),
	points: [],
	slot: 60_000,
	total: Option.none(),
	unit: ''
})

it.effect(
	'keeps a few trace rows without messages or labels, bounded labels, and survives the trip to disk',
	Effect.fnUntraced(function* () {
		const saved = SavedScope.keep(
			{
				hour: Option.none(),
				incidents: Option.some(Incidents.make({incidents: [incident]})),
				metric: Option.some(metric),
				metrics: Option.some(metrics),
				overview,
				range: '1h'
			},
			Option.none()
		)
		const kept = saved.overview.apps[0]?.operations[0]?.traces ?? []
		// The failures, then the newest other row, in the order the server sent them.
		assert.deepStrictEqual(
			Array.map(kept, Struct.get('id')),
			Array.map([0, 2, 4, 6, 7], index => traces[index]?.id)
		)
		assert.deepStrictEqual(
			Array.map(kept, trace => [trace.label, Option.flatMap(trace.failure, Struct.get('error'))]),
			Array.makeBy(5, () => [Option.none(), Option.none()])
		)
		// An incident keeps its operation and span, not what the failure said.
		assert.deepStrictEqual(
			Array.map(Option.getOrThrow(saved.incidents).incidents, held => [held.span, held.error]),
			[[incident.span, Option.none()]]
		)
		const labels = Option.getOrThrow(saved.metric).labels
		assert.deepStrictEqual([labels.length, labels[0]?.values.length], [10, 20])
		const Text = Schema.fromJsonString(SavedScope)
		assert.deepStrictEqual(yield* Schema.decodeEffect(Text)(yield* Schema.encodeEffect(Text)(saved)), saved)
	})
)

it('holds the metrics of the same range only', () => {
	const previous = SavedScope.keep(
		{
			hour: Option.none(),
			incidents: Option.none(),
			metric: Option.some(metric),
			metrics: Option.some(metrics),
			overview,
			range: '1h'
		},
		Option.none()
	)
	const unread = {
		hour: Option.none(),
		incidents: Option.none(),
		metric: Option.none(),
		metrics: Option.none(),
		overview
	}
	const same = SavedScope.keep({...unread, range: '1h'}, Option.some(previous))
	assert.deepStrictEqual([same.metrics, same.metric], [previous.metrics, previous.metric])
	const other = SavedScope.keep({...unread, range: '24h'}, Option.some(previous))
	assert.deepStrictEqual([other.metrics, other.metric], [Option.none(), Option.none()])
})

function failed(reason: AuthReason) {
	return Cause.fail(AuthError.make({message: 'Account unavailable', reason}))
}

it('keeps a stale timeline through outages, but withholds it after a refusal', () => {
	const dropped = failed(AuthReason.cases.Unavailable.make({}))
	const previous = Option.some(AsyncResult.success(overview))
	const stale = AsyncResult.failureWithPrevious(dropped, {previous})
	assert.deepStrictEqual(paneRead(stale, 'operations'), READY)
	assert.strictEqual(keptNotice(stale, 'operations'), 'Reconnecting to operations…')
	assert.deepStrictEqual(
		paneRead(AsyncResult.failure(dropped), 'operations'),
		PaneRead.Failed({message: 'Reconnecting to operations…', retry: false})
	)
	const denied = AsyncResult.failureWithPrevious(failed(AuthReason.cases.Refused.make({})), {previous})
	assert.deepStrictEqual(
		paneRead(denied, 'operations'),
		PaneRead.Failed({message: 'Use an account with access to Scope', retry: false})
	)
})
