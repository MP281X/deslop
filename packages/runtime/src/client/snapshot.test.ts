import {assert, it} from '@effect/vitest'

import {
	Number,
	Context,
	Effect,
	Layer,
	MutableHashMap,
	Option,
	Queue,
	Schema,
	String,
	Ref,
	DateTime,
	Function,
	Stream
} from 'effect'

import {HttpClient} from 'effect/http'
import {AsyncResult, Atom, AtomRegistry} from 'effect/reactivity'
import {RpcClient, RpcSerialization} from 'effect/rpc'
import {TestClock} from 'effect/testing'
// oxlint-disable-next-line @deslop/lint/test-boundaries -- the address shown is an input of this logic, and nothing is drawn
import {Router, Query} from 'effect/ui'

import {Tile} from '@deslop/components/wall'

import {Shell, layerShell} from './shell.ts'
import {deviceSnapshots, deviceView, savedRead, isSavedRead, SnapshotError} from './snapshot.ts'
import type {SnapshotEntry, SnapshotStorage} from './snapshot.ts'

import {Account, UserId} from '#shared/auth.ts'
import {layerRpcStreamClient} from '#shared/rpc.ts'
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
class Figures extends Query.StreamService<Figures>()('Test/Figures', {
	args: {tile: Schema.String},
	error: Schema.String,
	success: Schema.String
}) {}
class Source extends Context.Service<Source, string>()('@deslop/runtime/client/snapshot.test/Source') {
	static readonly runtime = Atom.runtime(Layer.succeed(this, 'test'))
}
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
					endSession: Effect.void,
					leavesForSignIn: false,
					read: Effect.succeed(OWNER),
					recordFirstValue: Function.constant(Effect.void),
					snapshot: {app: 'stash', origin: 'https://one.example', storage}
				},
				Effect.succeedNone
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
	const query = yield* shell.stream(Source, Figures, (_call, args) =>
		Stream.fromEffect(
			Effect.gen(function* () {
				yield* Queue.offer(asked, args.tile)
				if (String.startsWith(args.tile, 'broken')) return yield* Effect.fail(args.tile)
				return yield* Ref.get(figure)
			})
		)
	)
	const tileAtoms = Atom.family((tile: string) => query({tile}))
	yield* Effect.provideContext(
		deviceView(shell, {routes: WallRoute, schema: Schema.String}, (read, route) =>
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

it.effect(
	'an oversized or unreadable cache does not retire pending writes or files',
	Effect.fnUntraced(function* () {
		const storage = snapshotFixture()
		const cleared = yield* Ref.make(0)
		const host = {
			app: 'trips',
			clearFiles: [Ref.update(cleared, Number.increment)],
			origin: 'https://one.example',
			storage
		}
		const device = deviceSnapshots(host)
		const board = device.snapshot(Schema.String)
		yield* board.save({signOut: true}, 'B12')
		yield* storage.write('outbox', 'page 2')
		assert.isTrue(yield* Effect.isFailure(board.save({signOut: true}, String.repeat('x', 1_500_001))))
		assert.strictEqual(Option.getOrThrow(yield* board.load).value, 'B12')
		// One that can say what goes first is kept in part.
		const page = device.snapshot(Schema.String, {smaller: (value, excess) => String.slice(value, excess)})
		yield* page.save({signOut: true}, `${String.repeat('x', 1_500_000)}B14`)
		assert.isTrue(String.endsWith(Option.getOrThrow(yield* page.load).value, 'B14'))
		assert.isTrue(Option.isNone(yield* device.snapshot(Schema.Finite).load))
		assert.isTrue(
			Option.isNone(yield* deviceSnapshots({...host, origin: 'https://two.example'}).snapshot(Schema.String).load)
		)
		assert.deepStrictEqual(yield* storage.read('outbox'), Option.some('page 2'))
		assert.strictEqual(yield* Ref.get(cleared), 0)
		assert.isTrue(yield* device.clear)
		assert.strictEqual(yield* Ref.get(cleared), 1)
		assert.deepStrictEqual(yield* storage.read('outbox'), Option.none())
	})
)

it.effect(
	'a partially completed wipe finishes before the next read',
	Effect.fnUntraced(function* () {
		const storage = snapshotFixture()
		const host = {app: 'trips', origin: 'https://one.example', storage}
		const first = deviceSnapshots({
			...host,
			storage: {
				...storage,
				remove: entry => (entry === 'copy' ? SnapshotError.make({cause: 'locked'}) : storage.remove(entry))
			}
		})
		yield* first.snapshot(Schema.String).save({signOut: true}, 'B12')
		assert.isFalse(yield* first.clear)
		assert.isTrue(Option.isSome(yield* storage.read('copy')))
		const next = deviceSnapshots(host)
		assert.isTrue(Option.isNone(yield* next.snapshot(Schema.String).load))
		assert.isTrue(Option.isNone(yield* storage.read('wipe')))
	})
)
