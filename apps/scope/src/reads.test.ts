import {assert, it} from '@effect/vitest'

import {Array, Cause, DateTime, Duration, Effect, Option, Schema, String} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {PaneRead, READY} from '@deslop/components/panes'
import {AppName} from '@deslop/runtime/shared/activity'
import {AuthError, AuthReason} from '@deslop/runtime/shared/auth'

import {SavedScope, keptNotice, paneRead} from './reads.ts'

import {Operation, OperationKey, Overview, RouteRuns, TellingRun, TraceId} from '#telemetry/contract.ts'

const app = AppName.make('stash')
const start = DateTime.makeUnsafe('2026-12-14T12:00:00Z')

const key = OperationKey.make({app, name: 'ListNotes', runtime: 'server'})
const overview = Overview.make({
	apps: [
		{
			name: app,
			operations: [
				Operation.make({
					count: 8,
					failures: 8,
					name: key.name,
					p50Ms: Duration.millis(10),
					p95Ms: Duration.zero,
					runtime: key.runtime,
					state: 'failing',
					telling: TellingRun.make({
						failure: Option.some({error: Option.some('token=secret'), span: 'SELECT'}),
						id: TraceId.make(String.padStart('6', 32, '0')),
						start
					}),
					usualMs: Option.none()
				})
			]
		}
	]
})
const route = Option.some({key, runs: RouteRuns.make({first: 0, slot: 60_000, slots: []})})

it.effect(
	'keeps no failure message and survives the trip to disk',
	Effect.fnUntraced(function* () {
		const saved = SavedScope.keep({history: Option.none(), overview, range: '1h', route}, Option.none())
		assert.deepStrictEqual(
			Array.map(saved.overview.apps[0]?.operations ?? [], operation => operation.telling.failure),
			[Option.some({error: Option.none(), span: 'SELECT'})]
		)
		const Text = Schema.fromJsonString(SavedScope)
		assert.deepStrictEqual(yield* Schema.decodeEffect(Text)(yield* Schema.encodeEffect(Text)(saved)), saved)
	})
)

it('holds the opened route of the same range only', () => {
	const previous = Option.some(SavedScope.keep({history: Option.none(), overview, range: '1h', route}, Option.none()))
	const unread = {history: Option.none(), overview, route: Option.none()}
	assert.deepStrictEqual(SavedScope.keep({...unread, range: '1h'}, previous).route, route)
	assert.deepStrictEqual(SavedScope.keep({...unread, range: '24h'}, previous).route, Option.none())
})

function failed(reason: AuthReason) {
	return Cause.fail(AuthError.make({message: 'Account unavailable', reason}))
}

it('keeps a stale timeline through outages, but withholds it after a refusal', () => {
	const dropped = failed(AuthReason.cases.Unavailable.make({}))
	const previous = Option.some(AsyncResult.success(overview))
	const stale = AsyncResult.failureWithPrevious(dropped, {previous})
	assert.deepStrictEqual(paneRead(stale, 'routes'), READY)
	assert.strictEqual(keptNotice(stale), 'Reconnecting…')
	assert.deepStrictEqual(
		paneRead(AsyncResult.failure(dropped), 'routes'),
		PaneRead.Failed({cause: 'Reconnecting…', noun: 'routes'})
	)
	const denied = AsyncResult.failureWithPrevious(failed(AuthReason.cases.Refused.make({})), {previous})
	assert.deepStrictEqual(
		paneRead(denied, 'routes'),
		PaneRead.Failed({cause: 'Use an account with access to Scope', noun: 'routes'})
	)
})
