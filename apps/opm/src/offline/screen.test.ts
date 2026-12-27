import {assert, it} from '@effect/vitest'

import {DateTime, Effect, HashMap, Layer, MutableHashMap, Option, Schema} from 'effect'

import {HttpClient} from 'effect/http'
import {RpcClient, RpcSerialization} from 'effect/rpc'

import {layerShell} from '@deslop/runtime/client/shell'
import type {SnapshotEntry} from '@deslop/runtime/client/snapshot'
import {UserId} from '@deslop/runtime/shared/auth'
import {layerRpcStreamClient} from '@deslop/runtime/shared/rpc'
import {Account} from '@deslop/runtime/shared/schema'

import {progressOutbox} from './screen.ts'

import {ChapterIdentity, ChapterNumber, Position, ReadingSave, NEVER} from '#chapters/contract.ts'

it.effect(
	'pending turns survive the move out of the catalogue and its later eviction',
	Effect.fnUntraced(function* () {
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
							hasSession: Effect.succeed(true),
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
		const save = ReadingSave.make({
			key: ChapterIdentity.make({number: ChapterNumber.make(22), series: 'manga'}),
			over: [NEVER],
			readAt: DateTime.makeUnsafe(1),
			reading: Position.make({done: false, page: 3})
		})
		MutableHashMap.set(
			disk,
			'copy',
			yield* Schema.encodeEffect(
				Schema.fromJsonString(Schema.Struct({value: Schema.Struct({unsent: Schema.Array(ReadingSave)})}))
			)({value: {unsent: [save]}})
		)
		const open = Effect.provideContext(progressOutbox, services)
		const first = yield* open
		MutableHashMap.remove(disk, 'copy')
		const second = yield* open
		for (const found of [first, second]) assert.deepStrictEqual(HashMap.get(found.initial, save.key), Option.some(save))
		yield* second.save(0, HashMap.empty())
		assert.isTrue(HashMap.isEmpty((yield* open).initial))
	})
)
