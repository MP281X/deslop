import {assert, it} from '@effect/vitest'

import {Deferred, Effect, Fiber, MutableHashMap, Option, Schema} from 'effect'

import {deviceSnapshots} from './snapshot.ts'
import type {SnapshotEntry, SnapshotStorage} from './snapshot.ts'

import {UserId} from '#shared/auth.ts'

const OWNER = {admin: true, id: UserId.make('github:1'), name: 'Owner', signOut: true}

it.effect(
	'a copy from another origin or without its local session is erased',
	Effect.fnUntraced(function* () {
		const files = MutableHashMap.empty<SnapshotEntry, string>()
		const storage = {
			read: entry => Effect.sync(() => MutableHashMap.get(files, entry)),
			remove: entry =>
				Effect.sync(() => {
					MutableHashMap.remove(files, entry)
				}),
			write: (entry, text) =>
				Effect.sync(() => {
					MutableHashMap.set(files, entry, text)
				})
		} satisfies SnapshotStorage
		const from = deviceSnapshots({app: 'trips', origin: 'https://one.example', storage}).snapshot(Schema.String)
		yield* from.save(OWNER, 'Board from one')
		assert.isTrue(Option.isSome(yield* from.load))
		assert.deepStrictEqual(
			yield* deviceSnapshots({app: 'trips', origin: 'https://two.example', storage}).snapshot(Schema.String).load,
			Option.none()
		)
		assert.deepStrictEqual(yield* from.load, Option.none())
		yield* from.save(OWNER, 'Board while signed in')
		const signedOut = deviceSnapshots({
			app: 'trips',
			hasSession: Effect.succeed(false),
			origin: 'https://one.example',
			storage
		}).snapshot(Schema.String)
		assert.deepStrictEqual(yield* signedOut.load, Option.none())
		assert.deepStrictEqual(yield* storage.read('copy'), Option.none())
		yield* from.save({...OWNER, signOut: false}, 'Board from the tailnet')
		assert.isTrue(Option.isSome(yield* signedOut.load))
	})
)

it.effect(
	'revoking the epoch drops a copy that was already being read',
	Effect.fnUntraced(function* () {
		const read = yield* Deferred.make<void>()
		const release = yield* Deferred.make<void>()
		const files = MutableHashMap.empty<SnapshotEntry, string>()
		const storage = {
			read: Effect.fnUntraced(function* (entry: SnapshotEntry) {
				const old = MutableHashMap.get(files, entry)
				if (entry === 'copy') {
					yield* Deferred.succeed(read, undefined)
					yield* Deferred.await(release)
				}
				return old
			}),
			remove: entry =>
				Effect.sync(() => {
					MutableHashMap.remove(files, entry)
				}),
			write: (entry, text) =>
				Effect.sync(() => {
					MutableHashMap.set(files, entry, text)
				})
		} satisfies SnapshotStorage
		const device = deviceSnapshots({app: 'trips', origin: 'https://one.example', storage})
		const copy = device.snapshot(Schema.String)
		yield* copy.save(OWNER, 'Last flight')
		const reading = yield* Effect.forkChild(copy.load, {startImmediately: true})
		yield* Deferred.await(read)
		assert.isTrue(yield* device.clear)
		yield* Deferred.succeed(release, undefined)
		assert.deepStrictEqual(yield* Fiber.join(reading), Option.none())
	})
)
