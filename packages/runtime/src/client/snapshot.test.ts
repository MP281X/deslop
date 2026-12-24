import {assert, it} from '@effect/vitest'

import {
	Number,
	Struct,
	Context,
	Deferred,
	Effect,
	Fiber,
	Layer,
	MutableHashMap,
	Option,
	Queue,
	Schema,
	String,
	Ref,
	DateTime,
	Function
} from 'effect'

import {HttpClient} from 'effect/http'
import {AsyncResult, Atom, AtomRegistry} from 'effect/reactivity'
import {RpcClient, RpcSerialization} from 'effect/rpc'
import {TestClock} from 'effect/testing'
// oxlint-disable-next-line @deslop/lint/test-boundaries -- the address shown is an input of this logic, and nothing is drawn
import {Router} from 'effect/ui'

import {Tile} from '@deslop/components/wall'

import {Shell, layerShell} from './shell.ts'
import {SignOutOutcome} from './sign-out.ts'
import {deviceSnapshots, deviceView, savedRead, isSavedRead, SnapshotError} from './snapshot.ts'
import type {SnapshotEntry, SnapshotStorage} from './snapshot.ts'

import {AuthError, AuthReason, UserId} from '#shared/auth.ts'
import {layerRpcStreamClient} from '#shared/rpc.ts'
import {Account} from '#shared/schema.ts'
import {WallRoute} from '#shared/wall.ts'

const OWNER = Account.make({id: UserId.make('github:1'), name: 'Owner', signOut: true})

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
	'a saved read stays read-only',
	Effect.fnUntraced(function* () {
		const now = yield* DateTime.now
		const read = savedRead('B12', now, {waiting: true})
		assert.isTrue(isSavedRead(read))
		assert.isFalse(AsyncResult.isSuccess(read))
		assert.deepStrictEqual(AsyncResult.value(read), Option.some('B12'))
	})
)

// A phone signed in, showing one tile per address: what it asked for, and where it goes next. A tile answers `figure`, whatever that is by then.
const phone = Effect.fnUntraced(function* (storage: SnapshotStorage) {
	const figure = yield* Ref.make('a figure')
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
					read: Effect.succeed(OWNER),
					recordFirstValue: Function.constant(Effect.void),
					snapshot: Option.some({app: 'stash', hasSession: Option.none(), origin: 'https://one.example', storage})
				},
				'manual'
			),
			Layer.succeed(
				HttpClient.HttpClient,
				HttpClient.make(() => Effect.die('No HTTP expected'))
			)
		)
	)
	const shell = Context.get(services, Shell)
	const router = yield* Layer.build(Router.memory({routes: WallRoute}))
	const asked = yield* Queue.unbounded<string>()
	const tileAtoms = Atom.family((tile: string) =>
		Atom.make(
			Effect.gen(function* () {
				yield* Queue.offer(asked, tile)
				if (String.startsWith(tile, 'broken')) return yield* Effect.fail(tile)
				return yield* Ref.get(figure)
			})
		)
	)
	yield* Effect.provideContext(
		deviceView(shell, Schema.String, WallRoute, (read, route) =>
			Option.flatMap(route.search.tile, tile => read(tileAtoms(tile)))
		),
		Context.merge(services, router)
	)
	return {
		asked,
		figure,
		refresh: (tile: string) =>
			Effect.sync(() => Context.get(services, AtomRegistry.AtomRegistry).refresh(tileAtoms(tile))),
		retry: Effect.sync(shell.retry),
		show: Effect.fnUntraced(function* (tile: string) {
			yield* Context.get(router, Router.Router).navigate(Tile.address(tile))
			return yield* Queue.take(asked)
		})
	}
})

it.effect(
	'a copy the phone could not write is written with the next live answer, even one equal to it or to the copy before it',
	Effect.fnUntraced(function* () {
		const fixture = snapshotFixture()
		const writes = yield* Queue.unbounded<string>()
		const locked = yield* Ref.make(true)
		const app = yield* phone({
			...fixture,
			write: Effect.fnUntraced(function* (entry: SnapshotEntry, text: string) {
				if (entry !== 'copy') return yield* fixture.write(entry, text)
				const isLocked = yield* Ref.getAndSet(locked, false)
				yield* Queue.offer(writes, isLocked ? 'locked' : text)
				if (isLocked) return yield* SnapshotError.make({cause: 'locked'})
				yield* fixture.write(entry, text)
			})
		})
		yield* app.show('one')
		assert.strictEqual(yield* Queue.take(writes), 'locked')
		yield* app.refresh('one')
		assert.include(yield* Queue.take(writes), '"a figure"')
		// A newer figure is refused by the disk, then the first one is back.
		yield* Ref.set(locked, true)
		yield* Ref.set(app.figure, 'another figure')
		yield* app.refresh('one')
		assert.strictEqual(yield* Queue.take(writes), 'locked')
		yield* Ref.set(app.figure, 'a figure')
		yield* app.show('two')
		assert.include(yield* Queue.take(writes), '"a figure"')
		// Once on disk, an equal answer writes nothing more.
		yield* app.show('three')
		yield* Ref.set(app.figure, 'another figure')
		yield* app.show('four')
		assert.include(yield* Queue.take(writes), '"another figure"')
	})
)

it.effect(
	'the first answer after a launch dates the copy anew, even one equal to it',
	Effect.fnUntraced(function* () {
		const fixture = snapshotFixture()
		const writes = yield* Queue.unbounded<string>()
		const storage = {
			...fixture,
			write: Effect.fnUntraced(function* (entry: SnapshotEntry, text: string) {
				yield* fixture.write(entry, text)
				if (entry === 'copy') yield* Queue.offer(writes, text)
			})
		}
		yield* (yield* phone(storage)).show('one')
		assert.include(yield* Queue.take(writes), '"a figure"')
		yield* TestClock.adjust('1 day')
		yield* (yield* phone(storage)).show('one')
		assert.include(yield* Queue.take(writes), '"savedAt":86400000')
	})
)

it.effect(
	'Retry asks again only for what is shown, not for everything opened since the start',
	Effect.fnUntraced(function* () {
		const app = yield* phone(snapshotFixture())
		yield* Effect.forEach(['broken-1', 'broken-2', 'broken-3'], app.show, {concurrency: 1, discard: true})
		yield* app.retry
		assert.strictEqual(yield* Queue.take(app.asked), 'broken-3')
		assert.deepStrictEqual(yield* Queue.clear(app.asked), [])
	})
)
