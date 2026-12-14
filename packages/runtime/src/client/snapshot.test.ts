import {assert, it} from '@effect/vitest'

import {Number, Struct, Deferred, Effect, Fiber, MutableHashMap, Option, Schema, String, Ref, DateTime} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {deviceSnapshots, savedRead, isSavedRead, savedNotice, SnapshotError} from './snapshot.ts'
import type {SnapshotEntry, SnapshotStorage} from './snapshot.ts'

import {AuthError, AuthReason, UserId} from '#shared/auth.ts'
import {Account} from '#shared/schema.ts'

const OWNER = Account.make({admin: true, id: UserId.make('github:1'), name: 'Owner', signOut: true})

function snapshotFixture() {
	const files = MutableHashMap.empty<SnapshotEntry, string>()
	return {
		read: (entry: SnapshotEntry) => Effect.sync(() => MutableHashMap.get(files, entry)),
		remove: (entry: SnapshotEntry) =>
			Effect.sync(() => {
				MutableHashMap.remove(files, entry)
			}),
		write: (entry: SnapshotEntry, text: string) =>
			Effect.sync(() => {
				MutableHashMap.set(files, entry, text)
			})
	} satisfies SnapshotStorage
}

it.effect(
	'a copy from another origin or without its local session is erased',
	Effect.fnUntraced(function* () {
		const storage = snapshotFixture()
		const from = deviceSnapshots({
			app: 'trips',
			hasSession: Option.none(),
			origin: 'https://one.example',
			storage
		}).snapshot(Schema.String)
		yield* from.save(OWNER, 'Board from one')
		assert.isTrue(Option.isSome(yield* from.load))
		assert.deepStrictEqual(
			yield* deviceSnapshots({
				app: 'trips',
				hasSession: Option.none(),
				origin: 'https://two.example',
				storage
			}).snapshot(Schema.String).load,
			Option.none()
		)
		assert.deepStrictEqual(yield* from.load, Option.none())
		yield* from.save(OWNER, 'Board while signed in')
		const signedOut = deviceSnapshots({
			app: 'trips',
			hasSession: Option.some(Effect.succeed(false)),
			origin: 'https://one.example',
			storage
		}).snapshot(Schema.String)
		assert.deepStrictEqual(yield* signedOut.load, Option.none())
		assert.deepStrictEqual(yield* storage.read('copy'), Option.none())
		yield* from.save(Account.make(Struct.assign(OWNER, {signOut: false})), 'Board from the tailnet')
		assert.isTrue(Option.isSome(yield* signedOut.load))
	})
)

it.effect(
	'revoking the epoch drops a copy that was already being read',
	Effect.fnUntraced(function* () {
		const read = yield* Deferred.make<void>()
		const release = yield* Deferred.make<void>()
		const fixture = snapshotFixture()
		const storage = {
			...fixture,
			read: Effect.fnUntraced(function* (entry: SnapshotEntry) {
				const old = yield* fixture.read(entry)
				if (entry === 'copy') {
					yield* Deferred.succeed(read, undefined)
					yield* Deferred.await(release)
				}
				return old
			})
		} satisfies SnapshotStorage
		const device = deviceSnapshots({app: 'trips', hasSession: Option.none(), origin: 'https://one.example', storage})
		const copy = device.snapshot(Schema.String)
		yield* copy.save(OWNER, 'Last flight')
		const reading = yield* Effect.forkChild(copy.load, {startImmediately: true})
		yield* Deferred.await(read)
		assert.isTrue(yield* device.clear)
		yield* Deferred.succeed(release, undefined)
		assert.deepStrictEqual(yield* Fiber.join(reading), Option.none())
	})
)

it.effect(
	'a local sign-out marker hides a copy even if erasing the old bytes did not finish',
	Effect.fnUntraced(function* () {
		const device = deviceSnapshots({
			app: 'trips',
			hasSession: Option.none(),
			origin: 'https://one.example',
			storage: snapshotFixture()
		})
		const copy = device.snapshot(Schema.String)
		yield* copy.save(OWNER, 'Last flight')
		yield* device.signOut(Schema.Boolean).write(true)
		assert.deepStrictEqual(yield* copy.load, Option.none())
	})
)

it.effect(
	'a failed refresh or temporarily locked phone leaves the last whole copy and its files intact',
	Effect.fnUntraced(function* () {
		const storage = snapshotFixture()
		const cleared = yield* Ref.make(0)
		const host = {
			app: 'trips',
			clearFiles: Ref.update(cleared, Number.increment),
			hasSession: Option.some(Effect.succeed(true)),
			origin: 'https://one.example',
			storage
		}
		const device = deviceSnapshots(host)
		const board = device.snapshot(Schema.String)
		yield* board.save(OWNER, 'B12')
		const locked = AuthError.make({message: 'Locked', reason: AuthReason.cases.Unavailable.make({})})
		assert.isTrue(
			Option.isNone(
				yield* deviceSnapshots({...host, hasSession: Option.some(Effect.fail(locked))}).snapshot(Schema.String).load
			)
		)
		const unavailable = deviceSnapshots({
			...host,
			storage: {
				...storage,
				read: entry => (entry === 'signOut' ? Effect.fail(SnapshotError.make({cause: 'locked'})) : storage.read(entry))
			}
		}).snapshot(Schema.String)
		assert.isTrue(Option.isNone(yield* unavailable.load))
		assert.isTrue(yield* Effect.isFailure(unavailable.save(OWNER, 'C4')))
		assert.strictEqual(Option.getOrThrow(yield* board.load).value, 'B12')
		const large = String.repeat('x', 1_500_001)
		yield* device.snapshot(Schema.String, {compact: String.takeLeft(2)}).save(OWNER, `C4${large}`)
		assert.strictEqual(Option.getOrThrow(yield* board.load).value, 'C4')
		assert.isTrue(yield* Effect.isFailure(board.save(OWNER, large)))
		assert.isTrue(Option.isNone(yield* board.load))
		assert.strictEqual(yield* Ref.get(cleared), 0)
		assert.isTrue(yield* device.clear)
		assert.strictEqual(yield* Ref.get(cleared), 1)
	})
)

it.effect(
	'a saved read stays read-only and its notice waits for the refresh',
	Effect.fnUntraced(function* () {
		const now = yield* DateTime.now
		const read = savedRead('B12', now, {waiting: true})
		assert.isTrue(isSavedRead(read))
		assert.isFalse(AsyncResult.isSuccess(read))
		assert.deepStrictEqual(AsyncResult.value(read), Option.some('B12'))
		assert.isTrue(Option.isNone(savedNotice(read)))
		assert.deepStrictEqual(savedNotice(savedRead('B12', now, {waiting: false})), Option.some('Saved view'))
	})
)
