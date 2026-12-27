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

it.effect.each(['broken', '[]', '{}'])(
	'keeps unsent turns across launches and never replaces an unreadable ledger: %s',
	Effect.fnUntraced(function* (invalid) {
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
		const open = Effect.gen(function* () {
			const ledger = yield* Effect.provideContext(progressOutbox, services)
			yield* ledger.change(0, Function.identity)
			return {...ledger, read: () => registry.get(ledger.ledgerAtom)}
		})

		MutableHashMap.set(
			disk,
			'outbox',
			'{"fetched":true,"pending":["manga:22"],"places":[{"key":"manga:22","readAt":1,"reading":{"done":false,"page":3}}]}'
		)
		const reopened = yield* open
		const places = Option.getOrThrow(AsyncResult.value(reopened.read()))
		assert.strictEqual(places.places.length, 1)
		assert.strictEqual(places.pending.length, 1)
		const point = Option.getOrThrow(Option.fromUndefinedOr(places.places[0]))
		assert.strictEqual(point.reading.page, 3)
		yield* reopened.change(0, ledger => sent(ledger, point))
		assert.isEmpty(Option.getOrThrow(AsyncResult.value((yield* open).read())).pending)
		MutableHashMap.set(disk, 'outbox', invalid)
		assert.isTrue(AsyncResult.isFailure((yield* open).read()))
		assert.deepStrictEqual(MutableHashMap.get(disk, 'outbox'), Option.some(invalid))
	})
)
