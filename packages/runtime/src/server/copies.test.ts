import {assert, it} from '@effect/vitest'

import {
	Array,
	Context,
	Effect,
	Fiber,
	FileSystem,
	Function,
	HashSet,
	Layer,
	MutableHashMap,
	MutableRef,
	Option,
	Path,
	Predicate,
	PubSub,
	String,
	pipe
} from 'effect'

import {Headers, HttpServerResponse} from 'effect/http'
import {TestClock} from 'effect/testing'

import {Callers, NOBODY} from './callers.ts'
import {hearing} from './changes.ts'
import {folderOf, openCopies} from './copies.ts'
import type {Owner} from './owner.ts'

import {Account, AuthError, Caller, UserId} from '#shared/auth.ts'
import type {Kind} from '#shared/auth.ts'

const LENA = UserId.make('github:7')
const OMAR = UserId.make('github:8')

function named(id: string, kind: Kind) {
	return Caller.make({
		account: Option.some(Account.make({id: UserId.make(id), name: 'someone', signOut: true})),
		guest: Option.none(),
		kind,
		owner: kind === 'admin'
	})
}

// An app of which each copy answers its owner's id, the admin's `first`, and a request to wait on never ends by itself.
const appWith = Effect.fnUntraced(function* (options: {
	readonly approved: readonly UserId[]
	readonly broken?: UserId
}) {
	const path = Context.get(yield* Layer.build(Path.layer), Path.Path)
	const folders = MutableRef.make(HashSet.empty<string>())
	const files = FileSystem.makeNoop({
		makeDirectory: () => Effect.void,
		readDirectory: () => Effect.sync(() => Array.fromIterable(MutableRef.get(folders)))
	})
	const approved = MutableRef.make(HashSet.fromIterable(options.approved))
	const broken = MutableRef.make(Option.fromUndefinedOr(options.broken))
	const ended = yield* PubSub.sliding<void>(1)
	const opened = MutableRef.make(Array.empty<string>())
	const running = MutableHashMap.empty<string, true>()
	// What an app remembers of a caller for a while, which Gateway may have changed since.
	const remembered: Readonly<Record<string, Caller>> = {
		admin: named('github:1', 'admin'),
		crafted: named('github:../7', 'user'),
		guest: NOBODY,
		lena: named(LENA, 'user'),
		omar: named(OMAR, 'user'),
		waiting: named('github:9', 'waiting')
	}
	const outage = AuthError.make({message: 'Gateway is down', reason: 'Unavailable'})
	function identify(headers: Headers.Headers) {
		const caller = remembered[headers['x-caller'] ?? '']
		return Predicate.isUndefined(caller) ? Effect.fail(outage) : Effect.succeed(caller)
	}
	const callers = Callers.of({
		approved(people) {
			return Effect.sync(() => Array.filter(people, id => HashSet.has(MutableRef.get(approved), id)))
		},
		glimpse: Function.constant(Effect.succeed(NOBODY)),
		hearEnded: hearing(ended),
		identify,
		invite: Effect.fail(outage),
		refresh: Effect.fnUntraced(function* (headers) {
			const caller = yield* identify(headers)
			const known = Option.getOrUndefined(caller.account)
			if (Predicate.isUndefined(known) || caller.kind !== 'user') return caller
			return HashSet.has(MutableRef.get(approved), known.id) ? caller : NOBODY
		})
	})
	const answer = yield* openCopies({
		directory: '/data',
		first: Effect.succeed(HttpServerResponse.text('first')),
		open: Effect.fnUntraced(function* (owner: Owner['Service']) {
			const id = Option.getOrThrow(owner.person)
			MutableRef.update(opened, Array.append(owner.directory))
			yield* Effect.sleep('1 second')
			if (Option.contains(MutableRef.get(broken), id)) {
				return yield* AuthError.make({message: 'Broken', reason: 'Invalid'})
			}
			MutableRef.update(folders, HashSet.add(String.replace(owner.directory, '/data/people/', '')))
			MutableHashMap.set(running, id, true)
			const stop = Effect.sync(() => MutableHashMap.remove(running, id))
			yield* Effect.addFinalizer(() => stop)
			// oxlint-disable-next-line effecttsgo/return-effect-in-gen -- a copy is what answers each request, itself an effect.
			return MutableHashMap.has(running, `slow ${id}`) ? Effect.never : Effect.succeed(HttpServerResponse.text(id))
		})
	}).pipe(
		Effect.provideService(Callers, callers),
		Effect.provideService(FileSystem.FileSystem, files),
		Effect.provideService(Path.Path, path)
	)
	const request = Effect.fnUntraced(function* (headers: Headers.Input) {
		const response = HttpServerResponse.toWeb(yield* answer(Headers.fromInput(headers)))
		return yield* response.status === 200 ? Effect.promise(() => response.text()) : Effect.succeed(response.status)
	})
	return {
		approve: (people: readonly UserId[]) =>
			pipe(
				Effect.sync(() => MutableRef.set(approved, HashSet.fromIterable(people))),
				Effect.andThen(PubSub.publish(ended, undefined)),
				Effect.andThen(TestClock.adjust('1 milli'))
			),
		// Asks, and answers once a copy had the time to open.
		ask: Effect.fnUntraced(function* (...people: readonly string[]) {
			const asking = yield* pipe(
				people,
				Effect.forEach(caller => request({'x-caller': caller}), {concurrency: 'unbounded'}),
				Effect.forkChild({startImmediately: true})
			)
			yield* TestClock.adjust('1 second')
			return yield* Fiber.join(asking)
		}),
		connect: (caller: string) => request({upgrade: 'websocket', 'x-caller': caller}),
		folders: Effect.sync(() => Array.fromIterable(MutableRef.get(folders))),
		mend: Effect.sync(() => MutableRef.set(broken, Option.none())),
		opened: Effect.sync(() => MutableRef.get(opened)),
		running: Effect.sync(() => Array.fromIterable(MutableHashMap.keys(running))),
		slow: (id: UserId) => Effect.sync(() => MutableHashMap.set(running, `slow ${id}`, true))
	}
})

it.effect(
	'makes a copy at somebody’s first use, once for any number of requests, and none for anyone but an approved person',
	Effect.fnUntraced(function* () {
		const app = yield* appWith({approved: [LENA, UserId.make('github:9')]})
		assert.deepStrictEqual(yield* app.ask('admin', 'guest', 'waiting', 'crafted', 'nobody Gateway knows'), [
			'first',
			'first',
			'first',
			'first',
			'first'
		])
		// Approved a moment ago, and removed since.
		assert.deepStrictEqual(yield* app.ask('omar'), ['first'])
		assert.deepStrictEqual([yield* app.opened, yield* app.folders], [[], []])
		assert.deepStrictEqual(yield* app.ask('lena', 'lena', 'lena'), [LENA, LENA, LENA])
		assert.deepStrictEqual([yield* app.opened, yield* app.folders], [['/data/people/7'], ['7']])
	}, Effect.scoped)
)

it.effect(
	'removing somebody ends their work and what they wait for at once, and approving them again opens the same folder',
	Effect.fnUntraced(function* () {
		const app = yield* appWith({approved: [LENA, OMAR]})
		yield* app.slow(LENA)
		assert.deepStrictEqual(yield* app.ask('omar'), [OMAR])
		const waiting = yield* Effect.forkChild(app.ask('lena'), {startImmediately: true})
		yield* TestClock.adjust('2 seconds')
		assert.isTrue(Array.contains(yield* app.running, LENA))
		yield* app.approve([OMAR])
		assert.isFalse(Array.contains(yield* app.running, LENA))
		assert.isTrue(Array.contains(yield* app.running, OMAR))
		assert.isDefined(waiting.pollUnsafe())
		assert.deepStrictEqual(yield* app.ask('lena', 'omar'), ['first', OMAR])
		assert.deepStrictEqual(yield* app.folders, ['7', '8'])
		// Opens again by itself, as its work goes on also while they do not look.
		yield* app.approve([LENA, OMAR])
		yield* TestClock.adjust('2 seconds')
		assert.isTrue(Array.contains(yield* app.running, LENA))
		assert.deepStrictEqual(yield* app.opened, ['/data/people/8', '/data/people/7', '/data/people/7'])
	}, Effect.scoped)
)

it.effect(
	'a copy that cannot be opened stops nobody else’s, and is tried again half a minute later',
	Effect.fnUntraced(function* () {
		const app = yield* appWith({approved: [LENA, OMAR], broken: LENA})
		assert.deepStrictEqual(yield* app.ask('lena', 'omar', 'admin'), ['first', OMAR, 'first'])
		assert.deepStrictEqual(yield* app.ask('lena'), ['first'])
		assert.lengthOf(yield* app.opened, 2)
		yield* app.mend
		yield* TestClock.adjust('30 seconds')
		assert.deepStrictEqual(yield* app.ask('lena'), [LENA])
	}, Effect.scoped)
)

it.effect(
	'a socket opens in no copy while Gateway does not say whose it is, as it stays where it opened',
	Effect.fnUntraced(function* () {
		const app = yield* appWith({approved: [LENA]})
		assert.deepStrictEqual(yield* app.ask('lena', 'nobody Gateway knows'), [LENA, 'first'])
		assert.strictEqual(yield* app.connect('nobody Gateway knows'), 503)
		assert.strictEqual(yield* app.connect('admin'), 'first')
		assert.strictEqual(yield* app.connect('lena'), LENA)
	}, Effect.scoped)
)

it('names a folder only by the number of a GitHub account', () => {
	assert.deepStrictEqual(folderOf(LENA), Option.some('7'))
	for (const id of ['github:0', 'github:07', 'github:7/..', 'github:', 'gitlab:7', 'github:7\n', 'github:٧']) {
		assert.isTrue(Option.isNone(folderOf(UserId.make(id))), id)
	}
})
