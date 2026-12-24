import {assert, it} from '@effect/vitest'

import {Array, Context, DateTime, Effect, Layer, MutableHashMap, Option, Ref} from 'effect'

import {HttpClient} from 'effect/http'
import {AtomRegistry} from 'effect/reactivity'
import {RpcClient, RpcSerialization} from 'effect/rpc'

import {Shell, layerShell} from '@deslop/runtime/client/shell'
import {SignOutOutcome} from '@deslop/runtime/client/sign-out'
import {SnapshotError} from '@deslop/runtime/client/snapshot'
import type {SnapshotEntry} from '@deslop/runtime/client/snapshot'
import {UserId} from '@deslop/runtime/shared/auth'
import {layerRpcStreamClient} from '@deslop/runtime/shared/rpc'
import {Account} from '@deslop/runtime/shared/schema'

import {chapterSnapshot} from './screen.ts'

import {ChapterIdentity, ChapterNumber, Position, ProgressPoint} from '#chapters/contract.ts'

it.effect(
	'a copy the phone could not write is written with the next answer, even an equal one',
	Effect.fnUntraced(function* () {
		const disk = MutableHashMap.empty<SnapshotEntry, string>()
		const writes = yield* Ref.make<readonly boolean[]>([])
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
						endSession: Effect.succeed(SignOutOutcome.make({local: 'ended', remote: 'confirmed'})),
						hasSession: Option.none(),
						leavesForSignIn: false,
						read: Effect.succeed(Account.make({id: UserId.make('github:1'), name: 'Owner', signOut: true})),
						recordFirstValue: () => Effect.void,
						snapshot: Option.some({
							app: 'opm',
							hasSession: Option.none(),
							origin: 'https://one.example',
							storage: {
								read: entry => Effect.sync(() => MutableHashMap.get(disk, entry)),
								remove: entry => Effect.sync(() => MutableHashMap.remove(disk, entry)),
								write: Effect.fnUntraced(function* (entry: SnapshotEntry, text: string) {
									if (entry === 'copy') {
										const isFirst = Array.isReadonlyArrayEmpty(yield* Ref.get(writes))
										yield* Ref.update(writes, Array.append(!isFirst))
										if (isFirst) return yield* SnapshotError.make({cause: 'locked'})
									}
									MutableHashMap.set(disk, entry, text)
								})
							}
						})
					},
					'manual'
				),
				Layer.succeed(
					HttpClient.HttpClient,
					HttpClient.make(() => Effect.die('No HTTP expected'))
				)
			)
		)
		const snapshot = yield* Effect.provideContext(chapterSnapshot, services)
		const registry = Context.get(services, AtomRegistry.AtomRegistry)
		yield* AtomRegistry.getResult(registry, Context.get(services, Shell).account)
		const progress = [
			ProgressPoint.make({
				key: ChapterIdentity.make({number: ChapterNumber.make(22), series: 'manga'}),
				readAt: DateTime.makeUnsafe(1),
				reading: Position.make({done: false, page: 3})
			})
		]
		yield* snapshot.remember(0, {progress})
		yield* snapshot.remember(0, {progress})
		// Once on disk, an equal answer writes nothing more.
		yield* snapshot.remember(0, {progress})
		assert.deepStrictEqual(yield* Ref.get(writes), [false, true])
	})
)
