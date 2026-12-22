import {NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {Array, ConfigProvider, DateTime, Effect, FileSystem, Layer, MutableRef, Option, Struct, pipe} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {TestClock} from 'effect/testing'

import {requireAdmin} from '@deslop/runtime/server/auth'
import {Origins} from '@deslop/runtime/server/origins'
import {layerDataStore} from '@deslop/runtime/server/store'
import {AuthError, User, UserId} from '@deslop/runtime/shared/auth'
import {AdmitParams} from '@deslop/runtime/shared/identity'

import {People} from './server.ts'

import {Sessions} from '#sessions/server.ts'
import {TailnetUserId} from '#tailnet/contract.ts'

// Each test gets its own scratch database; `forgotten` hears whose sessions were deleted.
function layer(forgotten = MutableRef.make(Array.empty<UserId>())) {
	return People.layer.pipe(
		Layer.provideMerge(
			Layer.unwrap(
				Effect.gen(function* () {
					return layerDataStore(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped())
				})
			)
		),
		Layer.provide(
			Layer.mock(Sessions, {
				forgetPerson: id => Effect.sync(() => MutableRef.update(forgotten, Array.append(id))),
				live: Effect.succeed([])
			})
		),
		Layer.provide(NodeServices.layer),
		Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({GITHUB_ADMINS: '1'}))),
		Layer.provide(
			Layer.succeed(
				Origins,
				Origins.of({
					app: new URL('https://gateway.example.test'),
					domain: Option.some({
						gateway: new URL('https://gateway.example.test'),
						traces: new URL('https://scope.example.test')
					})
				})
			)
		)
	)
}

// An answer to the request the person has open now.
const answerTo = Effect.fnUntraced(function* (id: UserId, options: {readonly allow: boolean}) {
	const person = yield* Effect.flatMap(People, people => people.find(id))
	return AdmitParams.make({allow: options.allow, id, requestedAt: Option.flatMap(person, Struct.get('requestedAt'))})
})

it.layer(layer())(test =>
	test.effect(
		'browser accounts wait; admission persists across sign-in; admins are let in without a stored answer; a declined browser account goes',
		Effect.fnUntraced(function* () {
			const people = yield* People
			const user = {id: UserId.make('github:2'), name: 'person'}
			const admin = yield* requireAdmin(
				User.make({admin: true, id: UserId.make('github:1'), name: 'admin'}),
				'Admin required'
			)
			assert.deepStrictEqual((yield* people.register(user, Option.none(), false)).status, Option.some('Waiting'))
			assert.equal((yield* people.admit(yield* answerTo(user.id, {allow: true}), admin)).role, 'Member')
			assert.deepStrictEqual(
				(yield* people.register({...user, name: 'renamed'}, Option.none(), false)).status,
				Option.some('Allowed')
			)
			const signedIn = yield* people.register(admin, Option.none(), false)
			assert.deepStrictEqual([signedIn.status, signedIn.requestedAt], [Option.none(), Option.none()])
			const declined = {id: UserId.make('github:4'), name: 'declined'}
			yield* people.register(declined, Option.none(), false)
			yield* people.admit(yield* answerTo(declined.id, {allow: false}), admin)
			assert.isTrue(Option.isNone(yield* people.find(declined.id)))
		})
	)
)

it.layer(layer())(test =>
	test.effect(
		'the first answer to a request stands: a second tap or another admin’s later one is refused and changes nothing',
		Effect.fnUntraced(function* () {
			const people = yield* People
			const user = {id: UserId.make('github:7'), name: 'asks'}
			const first = yield* requireAdmin(User.make({admin: true, id: UserId.make('github:1'), name: 'admin'}), 'Admin')
			const second = yield* requireAdmin(User.make({admin: true, id: UserId.make('github:8'), name: 'other'}), 'Admin')
			yield* people.register(user, Option.none(), false)
			yield* people.admit(yield* answerTo(user.id, {allow: true}), first)
			yield* Effect.flip(people.admit(yield* answerTo(user.id, {allow: true}), first))
			yield* Effect.flip(people.admit(yield* answerTo(user.id, {allow: false}), second))
			assert.deepStrictEqual(Option.flatMap(yield* people.find(user.id), Struct.get('status')), Option.some('Allowed'))
		})
	)
)

it.layer(layer())(test =>
	test.effect(
		'an answer that comes late never lands on a newer request from the same person',
		Effect.fnUntraced(function* () {
			const people = yield* People
			const user = {id: UserId.make('github:7'), name: 'asks'}
			const admin = yield* requireAdmin(User.make({admin: true, id: UserId.make('github:1'), name: 'admin'}), 'Admin')
			yield* people.register(user, Option.none(), false)
			const late = yield* answerTo(user.id, {allow: true})
			yield* people.admit(yield* answerTo(user.id, {allow: false}), admin)
			yield* TestClock.adjust('1 minute')
			yield* people.register(user, Option.none(), false)
			yield* Effect.flip(people.admit(late, admin))
			assert.deepStrictEqual(Option.flatMap(yield* people.find(user.id), Struct.get('status')), Option.some('Waiting'))
			assert.strictEqual((yield* people.admit(yield* answerTo(user.id, {allow: true}), admin)).role, 'Member')
		})
	)
)

const forgotten = MutableRef.make(Array.empty<UserId>())

it.layer(layer(forgotten))(test =>
	test.effect(
		'a tailnet sighting is a member there but asks nothing for the browser, and leaves its answer alone',
		Effect.fnUntraced(function* () {
			const people = yield* People
			const admin = yield* requireAdmin(
				User.make({admin: true, id: UserId.make('github:1'), name: 'admin'}),
				'Admin required'
			)
			const user = {id: UserId.make('github:3'), name: 'tailnet'}
			yield* TestClock.setTime(0)
			const seen = yield* people.register(user, Option.none(), true)
			assert.deepStrictEqual([seen.status, seen.tailnet], [Option.none(), true])
			assert.isTrue(Option.isNone(seen.requestedAt))
			assert.deepStrictEqual(
				Array.map(yield* people.list(admin), person => [person.name, person.role]),
				[
					['GitHub 1', 'Admin'],
					['tailnet', 'Member']
				]
			)
			// Signing in from a browser asks; seeing them on the tailnet again neither answers nor withdraws the request.
			yield* TestClock.adjust('1 day')
			const requestedAt = Option.some(yield* DateTime.now)
			const waiting = yield* people.register(user, Option.none(), false)
			assert.deepStrictEqual(
				[waiting.status, waiting.requestedAt, waiting.since],
				[Option.some('Waiting'), requestedAt, seen.since]
			)
			const listed = yield* pipe(
				yield* people.list(admin),
				Array.findFirst(person => person.id === user.id),
				Effect.fromOption
			)
			assert.deepStrictEqual(listed.requestedAt, requestedAt)
			yield* TestClock.adjust('1 day')
			const sightedAgain = yield* people.register({...user, name: 'renamed'}, Option.none(), true)
			assert.deepStrictEqual([sightedAgain.status, sightedAgain.requestedAt], [Option.some('Waiting'), requestedAt])
			const answer = yield* people.admit(yield* answerTo(user.id, {allow: false}), admin)
			assert.deepStrictEqual([answer.role, answer.requestedAt, answer.since], ['Member', Option.none(), seen.since])
			assert.deepStrictEqual(MutableRef.get(forgotten), [user.id])
			const declined = yield* Effect.fromOption(yield* people.find(user.id))
			assert.deepStrictEqual([declined.status, declined.tailnet], [Option.none(), true])
			assert.deepStrictEqual((yield* people.register(user, Option.none(), true)).status, Option.none())
			assert.deepStrictEqual((yield* people.register(admin, Option.none(), true)).status, Option.none())
			assert.deepStrictEqual(
				(yield* people.register(user, Option.none(), false)).requestedAt,
				Option.some(yield* DateTime.now)
			)
		})
	)
)

it.layer(layer())(test =>
	test.effect(
		'waiting order follows the request rather than the tailnet sighting, with stable ties',
		Effect.fnUntraced(function* () {
			const people = yield* People
			const admin = yield* requireAdmin(
				User.make({admin: true, id: UserId.make('github:1'), name: 'admin'}),
				'Admin required'
			)
			const older = {id: UserId.make('github:2'), name: 'older-sighting'}
			const first = {id: UserId.make('github:3'), name: 'first-request'}
			const tied = {id: UserId.make('github:4'), name: 'same-request-time'}
			yield* people.register(older, Option.none(), true)
			yield* TestClock.adjust('1 hour')
			yield* people.register(first, Option.none(), false)
			yield* TestClock.adjust('1 hour')
			yield* people.register(older, Option.none(), false)
			yield* people.register(tied, Option.none(), false)
			assert.deepStrictEqual(
				pipe(
					yield* people.list(admin),
					Array.filter(person => person.role === 'Waiting'),
					Array.map(Struct.get('id'))
				),
				[tied.id, older.id, first.id]
			)
		})
	)
)

it.layer(layer())(test =>
	test.effect(
		'an empty profile name is no change, so an unchanged person costs no write',
		Effect.fnUntraced(function* () {
			const people = yield* People
			const reactivity = yield* Reactivity.Reactivity
			const writes = MutableRef.make(0)
			reactivity.registerUnsafe(['people'], () => {
				MutableRef.increment(writes)
			})
			const user = {id: UserId.make('github:5'), name: 'person'}
			yield* people.register(user, Option.some(''), true)
			yield* people.register(user, Option.some(''), true)
			assert.isTrue(Option.isNone((yield* people.register(user, Option.some(''), true)).fullName))
			assert.equal(MutableRef.get(writes), 1)
		})
	)
)

it.layer(layer())(test =>
	test.effect(
		'a tailnet user keeps its first account, a removed person loses it, and declining keeps it',
		Effect.fnUntraced(function* () {
			const people = yield* People
			const admin = yield* requireAdmin(
				User.make({admin: true, id: UserId.make('github:1'), name: 'admin'}),
				'Admin required'
			)
			const tailnetId = TailnetUserId.make('9007199254740993')
			const user = {id: UserId.make('github:6'), name: 'person'}
			const other = {id: UserId.make('github:7'), name: 'other'}
			// Nobody is bound to someone who is not here.
			yield* people.bind(tailnetId, other.id)
			assert.isTrue(Option.isNone(yield* people.bound(tailnetId)))
			yield* people.register(user, Option.none(), true)
			yield* people.register(other, Option.none(), true)
			yield* people.bind(tailnetId, user.id)
			yield* people.bind(tailnetId, other.id)
			assert.deepStrictEqual(Option.map(yield* people.bound(tailnetId), Struct.get('id')), Option.some(user.id))
			yield* people.register(user, Option.none(), false)
			yield* people.admit(yield* answerTo(user.id, {allow: false}), admin)
			assert.deepStrictEqual(Option.map(yield* people.bound(tailnetId), Struct.get('id')), Option.some(user.id))
			// Asked about an earlier membership, a removal takes nobody out.
			const stale = yield* Effect.flip(people.remove({id: user.id, since: Option.some(DateTime.makeUnsafe(1))}, admin))
			assert.instanceOf(stale, AuthError)
			assert.isTrue(Option.isSome(yield* people.bound(tailnetId)))
			yield* people.remove({id: user.id, since: Option.none()}, admin)
			assert.isTrue(Option.isNone(yield* people.bound(tailnetId)))
			yield* people.bind(tailnetId, other.id)
			assert.deepStrictEqual(Option.map(yield* people.bound(tailnetId), Struct.get('id')), Option.some(other.id))
		})
	)
)

it.layer(layer())(test =>
	test.effect(
		'an approval given before someone became an admin is kept; an admin’s earlier request is withdrawn',
		Effect.fnUntraced(function* () {
			const people = yield* People
			const admin = yield* requireAdmin(
				User.make({admin: true, id: UserId.make('github:1'), name: 'admin'}),
				'Admin required'
			)
			const approved = {id: UserId.make('github:5'), name: 'approved'}
			yield* people.register(approved, Option.none(), false)
			yield* people.admit(yield* answerTo(approved.id, {allow: true}), admin)
			// The same person signing in again keeps the answer an admin gave, whatever GITHUB_ADMINS says.
			assert.deepStrictEqual((yield* people.register(approved, Option.none(), false)).status, Option.some('Allowed'))
			assert.deepStrictEqual((yield* people.register(approved, Option.none(), true)).status, Option.some('Allowed'))
			assert.deepStrictEqual((yield* people.register(admin, Option.none(), false)).status, Option.none())
		})
	)
)

it.layer(layer())(test =>
	test.effect(
		'a waiting person cannot be removed, only denied, and stays waiting',
		Effect.fnUntraced(function* () {
			const people = yield* People
			const admin = yield* requireAdmin(
				User.make({admin: true, id: UserId.make('github:1'), name: 'admin'}),
				'Admin required'
			)
			const waiting = {id: UserId.make('github:8'), name: 'waiting'}
			yield* people.register(waiting, Option.none(), false)
			const refused = yield* Effect.flip(people.remove({id: waiting.id, since: Option.none()}, admin))
			assert.equal(refused.reason._tag, 'Failed')
			assert.deepStrictEqual(
				Option.flatMap(yield* people.find(waiting.id), Struct.get('status')),
				Option.some('Waiting')
			)
		})
	)
)
