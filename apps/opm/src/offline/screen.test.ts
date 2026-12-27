import {assert, it} from '@effect/vitest'

import {Context, Effect, Function, Layer, MutableHashMap, Option} from 'effect'

import {HttpClient} from 'effect/http'
import {AsyncResult, AtomRegistry} from 'effect/reactivity'
import {RpcClient, RpcSerialization} from 'effect/rpc'

import {layerShell} from '@deslop/runtime/client/shell'
import type {SnapshotEntry} from '@deslop/runtime/client/snapshot'
import {UserId} from '@deslop/runtime/shared/auth'
import {layerRpcStreamClient} from '@deslop/runtime/shared/rpc'
import {Account} from '@deslop/runtime/shared/schema'

import {progressOutbox} from './screen.ts'

import {sent} from '#progress/shared.ts'

it.effect.each([false, true])(
	'migrates pending turns once, even through catalogue eviction (separate outbox: %s)',
	Effect.fnUntraced(function* (separate) {
		const disk = MutableHashMap.empty<SnapshotEntry, string>()

		const services = yield* Layer.build(
			Layer.provide(
				layerShell(
					Layer.mergeAll(
						Layer.mock(RpcClient.Protocol, {
							codecFor: () => assert.fail('No call expected'),
							supportsAck: false,
							supportsTransferables: false
						}),
						RpcSerialization.layerSchemaBinary(),
						layerRpcStreamClient
					),
					{
						acceptSignIn: Effect.succeedNone,
						endSession: Effect.void,
						leavesForSignIn: false,
						read: Effect.succeed(Account.make({id: UserId.make('github:1'), name: 'Owner', signOut: true})),
						recordFirstValue: () => Effect.void,
						snapshot: {
							app: 'opm',

							origin: 'https://one.example',
							storage: {
								read: entry => Effect.sync(() => MutableHashMap.get(disk, entry)),
								remove: entry => Effect.sync(() => MutableHashMap.remove(disk, entry)),
								write: (entry, text) => Effect.sync(() => MutableHashMap.set(disk, entry, text))
							}
						}
					}
				),
				Layer.succeed(
					HttpClient.HttpClient,
					HttpClient.make(() => Effect.die('No HTTP expected'))
				)
			)
		)
		const registry = Context.get(services, AtomRegistry.AtomRegistry)
		const pending = '[{"key":"manga:22","over":[0],"readAt":1,"reading":{"done":false,"page":3}}]'
		const copy = `{"value":{"progress":[{"key":"manga:23","readAt":5,"reading":{"done":true,"page":8}}],"unsent":${pending}}}`
		const open = Effect.gen(function* () {
			const ledger = yield* Effect.provideContext(progressOutbox, services)
			yield* ledger.change(0, Function.identity)
			return {...ledger, read: () => registry.get(ledger.ledgerAtom)}
		})

		MutableHashMap.set(disk, 'copy', copy)
		if (separate) MutableHashMap.set(disk, 'outbox', pending)
		yield* open
		MutableHashMap.remove(disk, 'copy')
		const second = yield* open
		const places = Option.getOrThrow(AsyncResult.value(second.read()))
		assert.strictEqual(places.places.length, 2)
		assert.strictEqual(places.pending.length, 1)
		const point = Option.getOrThrow(Option.fromUndefinedOr(places.places[1]))
		assert.strictEqual(point.reading.page, 3)
		yield* second.change(0, ledger => sent(ledger, point))
		MutableHashMap.set(disk, 'copy', copy)
		assert.isEmpty(Option.getOrThrow(AsyncResult.value((yield* open).read())).pending)
		MutableHashMap.set(disk, 'outbox', 'broken')
		assert.isTrue(AsyncResult.isFailure((yield* open).read()))
		assert.deepStrictEqual(MutableHashMap.get(disk, 'outbox'), Option.some('broken'))
	})
)
